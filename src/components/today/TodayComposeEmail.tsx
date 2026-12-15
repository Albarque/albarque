"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { Mail } from "lucide-react";
import { useLocale } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { localizedCopy } from "@/lib/preferences";
import type { TodayEmailDraftSuggestion, TodayReviewTarget } from "@/lib/today-review-conversation";
import { StandaloneMailboxPanel as DraftEditor } from "../manager-workspace/inbox/mailbox-panel";
const emptySuggestion: TodayEmailDraftSuggestion = { toEmails: [], ccEmails: [], subject: "", body: "" };
export function TodayComposeEmail({ target }: { target: TodayReviewTarget }) {
  const { todayActions } = useProductTransport();
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [suggestion, setSuggestion] = useState<TodayEmailDraftSuggestion>();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => () => request.current?.abort(), []);

  function cancel() {
    request.current?.abort();
    request.current = undefined;
    setPending(false);
  }
  async function compose() {
    setOpen(true);
    if (suggestion) return;
    setSuggestion(emptySuggestion);
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError(false);
    try {
      const result = await todayActions.emailDraftSuggestion({ target, locale, subjectOnly: true }, controller.signal);
      if (!controller.signal.aborted) setSuggestion({ ...result.suggestion, body: "" });
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (request.current === controller) { request.current = undefined; setPending(false); }
    }
  }
  async function generateBody(signal: AbortSignal) {
    const result = await todayActions.emailDraftSuggestion({ target, locale }, signal);
    return result.suggestion.body;
  }

  return <>
    <button type="button" ref={trigger} className="om-button om-button-secondary" onClick={() => void compose()}>
      <Mail size={15} aria-hidden="true" />{l("Compose email", "撰写邮件", "メールを作成")}
    </button>
    {suggestion && <DraftEditor initialMode="compose" suggestion={suggestion} suggestionOpen={open}
      suggestionRecoverySlot={`today:${target.kind}:${target.id}`}
      subjectGenerating={pending} onCancelSubject={cancel} onGenerateBody={generateBody}
      subjectGenerationError={error ? l("Could not generate the subject. Enter one yourself.", "无法生成主题，请自行输入。", "件名を生成できませんでした。自分で入力してください。") : undefined}
      onDraftSaved={() => {}}
      onClose={() => { cancel(); setOpen(false); requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true })); }} />}
  </>;
}
