"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale } from "next-intl";
import { ApiError } from "@/lib/api/client";
import { localizedCopy } from "@/lib/preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import type { ProductTransport } from "@/lib/product-transport/types";
import type { RecurringPublication } from "@/lib/recurring-run-link";
import { RecurringTaskRunBubble } from "./RecurringTaskRunBubble";
import { useManagerChatRuns } from "./use-manager-chat-runs";
import "./recurring-tasks.css";
type RunThread = Awaited<ReturnType<NonNullable<ProductTransport["recurringTasks"]>["conversation"]>>;
export function LinkedRecurringRun({ target, managerName, focus }: {
  target: RecurringPublication; managerName: string; focus?: "reply" | "drafts";
}) {
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const api = useProductTransport().recurringTasks;
  const chatRuns = useManagerChatRuns();
  const [thread, setThread] = useState<RunThread>();
  const [error, setError] = useState<"missing" | "load">();
  const [attempt, setAttempt] = useState(0);
  const { taskId, runId } = target;

  if (useInputsChanged(api, taskId, runId, locale, attempt)) { setThread(undefined); setError(undefined); }
  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    void api.conversation({ taskId, runId, locale, create: false }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.run?.id === runId) setThread(result);
      else setError("load");
    }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof ApiError && cause.status === 404 ? "missing" : "load");
    });
    return () => controller.abort();
  }, [api, taskId, runId, locale, attempt]);

  return <section className="recurring-tasks-panel">
    <Link href="/manager?tab=tasks&kind=recurring">{l("Recurring tasks", "定期任务", "定期タスク")}</Link>
    {thread?.run ? <>
      <h2>{thread.taskTitle || l("Task run", "任务运行", "タスクの実行")}</h2>
      <RecurringTaskRunBubble taskId={taskId} run={thread.run} initialThread={thread} initiallyOpen focus={focus}
        managerName={managerName} chatRuns={chatRuns} timeZone={thread.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone} />
    </> : error || !api ? <p role="alert">
      {error === "missing" || !api ? l("This run is unavailable.", "此次运行不可用。", "この実行は利用できません。")
        : <>{l("Could not load this run.", "无法加载此次运行。", "この実行を読み込めませんでした。")} <button type="button" onClick={() => setAttempt(value => value + 1)}>{l("Retry", "重试", "再試行")}</button></>}
    </p> : <p role="status">{l("Loading run…", "正在加载运行记录…", "実行を読み込み中…")}</p>}
  </section>;
}
