"use client";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertCircle, ArrowUp, CheckCircle2, ChevronDown, Clock3, Mail, MinusCircle } from "lucide-react";
import { useLocale } from "next-intl";
import { localizedCopy, resolveLocale } from "@/lib/preferences";
import { ApiError } from "@/lib/api/client";
import { useProductTransport } from "@/lib/product-transport/context";
import type { RecurringTaskRun, RecurringTaskSource } from "@/lib/recurring-tasks";
import type { ChatMessage, PendingEmailDraft } from "@/lib/types";
import { createSubmissionIdentities } from "@/lib/submission-identity";
import { chatRunActive } from "@/lib/manager-chat-runs";
import { RecurringTaskMatches } from "./RecurringTaskMatches";
import { RecurringRunDraft } from "./RecurringRunDraft";
import type { useManagerChatRuns } from "./use-manager-chat-runs";
type RunThread = { conversationId: string; seedId: string; messages: ChatMessage[] };
export function RecurringTaskRunBubble({ run, taskId, managerName, timeZone, initiallyOpen, chatRuns, retryControl, source: taskSource, initialThread, focus }: {
  run: RecurringTaskRun; taskId: string; managerName: string; timeZone: string; initiallyOpen: boolean;
  chatRuns: ReturnType<typeof useManagerChatRuns>; retryControl?: ReactNode; source?: RecurringTaskSource;
  initialThread?: RunThread; focus?: "reply" | "drafts";
}) {
  const locale = useLocale();
  const source = run.source ?? taskSource ?? "web";
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const api = useProductTransport().recurringTasks;
  const [open, setOpen] = useState(initiallyOpen);
  const [thread, setThread] = useState<RunThread | undefined>(initialThread);
  const skipInitialLoad = useRef(Boolean(initialThread));
  const article = useRef<HTMLElement>(null);
  const replyInput = useRef<HTMLTextAreaElement>(null);
  const [revision, setRevision] = useState(0);
  const [question, setQuestion] = useState("");
  const [pendingMessage, setPendingMessage] = useState<{ turnId: string; chatRunId: string; text: string }>();
  const [newDrafts, setNewDrafts] = useState<PendingEmailDraft[]>([]);
  const [error, setError] = useState<"load" | "draft" | "reply" | "mailbox">();
  const [working, setWorking] = useState(false);
  const inFlight = useRef(false);
  const identities = useRef(createSubmissionIdentities());
  const bodyId = useId();
  const lastTurn = thread && chatRuns.runs.filter(r => r.conversationId === thread.conversationId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const active = lastTurn && chatRunActive(lastTurn);
  const settled = lastTurn && !active ? lastTurn.updatedAt : undefined;
  useEffect(() => {
    if (!open || !api) return;
    if (skipInitialLoad.current) {
      skipInitialLoad.current = false;
      return;
    }
    const controller = new AbortController();
    void api.conversation({ taskId, runId: run.id, locale, create: false }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setThread(result);
      setPendingMessage(current => current && result.messages.some(m => m.role === "user" &&
        (m.clientTurnId === current.turnId || m.chatRunId === current.chatRunId)) ? undefined : current);
      setError(current => current === "load" ? undefined : current);
    }).catch(() => { if (!controller.signal.aborted) setError("load"); });
    return () => controller.abort();
  }, [open, api, taskId, run.id, locale, revision, settled]);

  useEffect(() => {
    if (focus === "reply") replyInput.current?.focus();
    if (focus === "drafts") {
      const control = article.current?.querySelector<HTMLElement>(".recurring-run-draft button")
        ?? article.current?.querySelector<HTMLElement>("[data-run-draft], .recurring-run-proposals button");
      (control ?? replyInput.current)?.focus();
    }
  }, [focus]);

  async function reply(event: FormEvent) {
    event.preventDefault();
    const text = question.trim();
    if (!api || !text || active || inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setError(undefined);
    try {
      const context = await api.conversation({ taskId, runId: run.id, locale, create: true });
      const key = "om-chat-admission:" + context.conversationId;
      const clientTurnId = identities.current.identify(run.id, JSON.stringify([locale, text]), key);
      const accepted = await chatRuns.enqueue({ mode: "chat", conversationId: context.conversationId, replyToMessageId: context.seedId,
        userMessage: text, clientTurnId, locale: resolveLocale("auto", locale), clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      identities.current.settle(run.id, key);
      setThread(context);
      setPendingMessage({ turnId: clientTurnId, chatRunId: accepted.id, text });
      setQuestion("");
      setRevision(value => value + 1);
    } catch { setError("reply"); }
    finally { inFlight.current = false; setWorking(false); }
  }

  async function draft(matchUrl: string) {
    if (!api || inFlight.current) return;
    inFlight.current = true;
    setWorking(true);
    setError(undefined);
    try {
      const result = await api.draft({ taskId, runId: run.id, locale, matchUrl });
      setNewDrafts(previous => [...previous.filter(d => d.id !== result.draft.id), result.draft]);
      setRevision(value => value + 1);
    } catch (cause) {
      setError(cause instanceof ApiError && /primary sending account|connect.*mail account/i.test(cause.message) ? "mailbox" : "draft");
    }
    finally { inFlight.current = false; setWorking(false); }
  }

  const reportLabel = source === "email" ? l("Email report", "邮件报告", "メールレポート")
    : l("Task report", "任务报告", "タスクレポート");
  const labels = {
    baseline: l("Initial run", "首次运行", "初回の実行"), matched: source !== "web" ? reportLabel : l("New matches", "新匹配", "新しい一致"),
    empty: source === "email" ? reportLabel : source !== "web" ? l("No matching sources", "未找到匹配的信息", "一致する情報はありません") : l("No new matches", "没有新匹配", "新しい一致はありません"), running: l("Running…", "正在运行…", "実行中…"),
    failed: l("Run failed", "运行失败", "実行に失敗しました"), cancelled: l("Run canceled", "运行已取消", "実行はキャンセルされました"),
  };
  const completed = ["baseline", "matched", "empty"].includes(run.outcome);
  const Icon = completed ? CheckCircle2 : run.outcome === "failed" ? AlertCircle : run.outcome === "running" ? Clock3 : MinusCircle;
  const stamp = new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const draftIds = new Set((thread?.messages ?? []).flatMap(message => message.emailDraftId ? [message.emailDraftId] : []));
  for (const item of newDrafts) draftIds.add(item.id);
  const placeholder = l(`Reply to ${managerName} about this run…`, `与${managerName}讨论此次运行…`, `この実行について${managerName}に返信…`);
  const failedTurn = lastTurn && ["failed", "interrupted"].includes(lastTurn.status);

  return <article ref={article} className="recurring-run-bubble" data-outcome={run.outcome}>
    <button type="button" className="recurring-run-toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(v => !v)}>
      <Icon size={18} aria-hidden /><strong>{labels[run.outcome]}</strong>
      <time dateTime={run.created_at}>{stamp.format(new Date(run.created_at))}</time>
      {completed && <span className="recurring-run-badge">{l("Completed", "已完成", "完了")}</span>}
      <ChevronDown className="recurring-chevron" size={16} aria-hidden />
    </button>
    {run.outcome === "failed" && <div className="recurring-run-failure">
      <p className="recurring-tasks-meta">{l("This run didn’t finish. No further details are available.", "此次运行未能完成，暂无更多详情。", "実行は完了しませんでした。詳しい理由は確認できません。")}</p>
      {retryControl}
    </div>}
    <div id={bodyId} hidden={!open} className="recurring-run-content">
      {(run.report || run.matches.length > 0) && <div className="recurring-manager-label"><span aria-hidden>{Array.from(managerName)[0]}</span><strong>{managerName}</strong></div>}
      {run.report && <p className="recurring-run-report">{run.report}</p>}
      {run.matches.length > 0 && <>
        {source === "email" ? <h4>{l("Source emails", "来源邮件", "参照メール")}</h4> : source !== "web" ? <h4>{l("Sources", "来源", "情報源")}</h4> : <p>{run.outcome === "baseline"
          ? l(`I found ${run.matches.length} ${run.matches.length === 1 ? "source" : "sources"} in the initial run.`, `首次运行找到 ${run.matches.length} 个来源。`, `初回の実行で${run.matches.length}件の情報源が見つかりました。`)
          : l(`I found ${run.matches.length} new ${run.matches.length === 1 ? "match" : "matches"}.`, `发现 ${run.matches.length} 个新匹配。`, `新しい候補が${run.matches.length}件見つかりました。`)}</p>}
        <RecurringTaskMatches matches={run.matches} />
        <section className="recurring-run-proposals">
          <h4>{l("Suggested actions", "建议操作", "次のアクション")}</h4>
          <div>{run.matches.map(match => <button type="button" key={match.url} className="om-button om-button-secondary"
            disabled={working} onClick={() => void draft(match.url)}><Mail size={15} aria-hidden />
            {match.url.startsWith("/inbox?message=") ? l("Draft follow-up about " + match.title, "起草跟进邮件：" + match.title, match.title + "についてのフォローアップを下書き") : l("Draft inquiry about " + match.title, "起草咨询邮件：" + match.title, match.title + "についての問い合わせを下書き")}</button>)}</div>
        </section>
      </>}
      <div className="recurring-run-messages" aria-live="polite">
        {thread?.messages.map(message => <div key={message.id} className="recurring-run-message" data-role={message.role}>
          <strong>{message.role === "user" ? l("You", "你", "あなた") : managerName}</strong><p>{message.body}</p>
        </div>)}
        {pendingMessage && <div className="recurring-run-message" data-role="user"><strong>{l("You", "你", "あなた")}</strong><p>{pendingMessage.text}</p></div>}
        {active && <p role="status" className="recurring-tasks-meta">{l(`${managerName} is replying…`, `${managerName}正在回复…`, `${managerName}が返信中…`)}</p>}
      </div>
      {[...draftIds].map((id, index) => <RecurringRunDraft key={id} id={id} initiallyOpen={focus === "drafts" && index === 0} initialDraft={newDrafts.find(d => d.id === id)} />)}
      {failedTurn && <p role="status">{l("The reply didn’t finish.", "回复未完成。", "返信を完了できませんでした。")} {lastTurn.retryable && <button type="button" onClick={() => void chatRuns.retry(lastTurn.id).catch(() => setError("reply"))}>{l("Retry reply", "重试回复", "返信を再試行")}</button>}</p>}
      {error && <p className="recurring-tasks-error" role="alert">{error === "mailbox" ? l("Choose a primary sending account in Settings to prepare drafts.", "请先在设置中选择主要发件账户，再准备草稿。", "下書きを作成するには、設定で既定の送信アカウントを選んでください。") : error === "draft" ? l("Could not prepare the draft. Try again.", "未能准备草稿，请重试。", "下書きを作成できませんでした。再試行してください。")
        : error === "reply" ? l("Could not submit the reply. Try again.", "未能提交回复，请重试。", "返信を送信できませんでした。再試行してください。")
        : <>{l("Could not load this conversation.", "无法加载此次对话。", "この会話を読み込めませんでした。")} <button type="button" onClick={() => setRevision(v => v + 1)}>{l("Retry", "重试", "再試行")}</button></>}</p>}
      <form className="recurring-run-composer" onSubmit={reply}>
        <textarea ref={replyInput} aria-label={placeholder} placeholder={placeholder} rows={2} maxLength={24000} disabled={working} value={question} onChange={e => setQuestion(e.target.value)} />
        <button type="submit" className="om-button om-button-primary" disabled={!question.trim() || working || active} aria-label={l("Send reply", "发送回复", "返信を送信")}><ArrowUp size={18} /></button>
      </form>
    </div>
  </article>;
}
