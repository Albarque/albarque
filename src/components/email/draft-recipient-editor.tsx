"use client";
import { forwardRef, useImperativeHandle, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { RecipientInput, toComposeRecipients, type ComposeRecipient } from "@/components/manager-workspace/inbox/recipient-input";
import { useRecipientSuggestions } from "@/components/manager-workspace/inbox/use-recipient-suggestions";
import type { PendingEmailDraft } from "@/lib/types";
import type { DraftRecipientUpdate } from "@/lib/email-draft-recipients";
import "./draft-recipient-editor.css";
export type DraftRecipientEditorHandle = { snapshot: () => DraftRecipientUpdate };
export type ReplyRecipientSource = { sender: string; recipients: string[]; cc?: string[]; bcc?: string[] };
export const DraftRecipientEditor = forwardRef<DraftRecipientEditorHandle, {
  draft: PendingEmailDraft;
  source?: ReplyRecipientSource;
  disabled: boolean;
}> (function DraftRecipientEditor({ draft, source, disabled }, ref) {
  const locale = useLocale();
  const [to, setTo] = useState(() => toComposeRecipients(draft.toEmails?.length ? draft.toEmails : [draft.toEmail]));
  const [cc, setCc] = useState(() => toComposeRecipients(draft.replyMode === "sender_only" && draft.draftKind !== "forward" && draft.draftKind !== "new" ? [] : draft.ccEmails ?? []));
  const [bcc, setBcc] = useState(() => toComposeRecipients(draft.replyMode === "sender_only" && draft.draftKind !== "forward" && draft.draftKind !== "new" ? [] : draft.bccEmails ?? []));
  const [mode, setMode] = useState(draft.replyMode ?? "reply_all");
  const [ccVisible, setCcVisible] = useState(cc.length > 0);
  const [bccVisible, setBccVisible] = useState(bcc.length > 0);
  const [resetEpoch, setResetEpoch] = useState(0);
  const toFlush = useRef<(() => ComposeRecipient[]) | null>(null);
  const ccFlush = useRef<(() => ComposeRecipient[]) | null>(null);
  const bccFlush = useRef<(() => ComposeRecipient[]) | null>(null);
  const { suggestions, onSearch } = useRecipientSuggestions(
    draft.ownerId ?? "", draft.accountId, Boolean(draft.ownerId) && !disabled,
  );
  const modeRef = useRef(mode);
  modeRef.current = mode;
  function change(setter: (value: ComposeRecipient[]) => void, next: ComposeRecipient[]) {
    setter(next);
    modeRef.current = "custom";
    setMode("custom");
  }
  useImperativeHandle(ref, () => ({ snapshot() {
    const toEmails = (toFlush.current?.() ?? to).map(item => item.email);
    const ccEmails = (ccFlush.current?.() ?? cc).map(item => item.email);
    const bccEmails = (bccFlush.current?.() ?? bcc).map(item => item.email);
    return { toEmails, ccEmails, bccEmails, replyMode: modeRef.current, expectedUpdatedAt: draft.updatedAt };
  }}));
  function reset(replyMode: "reply_all" | "sender_only") {
    const sender = toComposeRecipients(draft.replyRecipients?.toEmails ?? [source?.sender ?? draft.fromEmail]);
    const excluded = new Set([...sender.map(item => item.email), ...toComposeRecipients([draft.senderEmail ?? "", ...(source?.bcc ?? [])]).map(item => item.email)]);
    const participants = toComposeRecipients(draft.replyRecipients?.ccEmails ?? [...(source?.recipients ?? []), ...(source?.cc ?? [])]).filter(item => !excluded.has(item.email));
    setResetEpoch(value => value + 1);
    ccFlush.current = null;
    bccFlush.current = null;
    setTo(sender);
    setCc(replyMode === "reply_all" ? participants : []);
    setBcc([]);
    setCcVisible(replyMode === "reply_all" && participants.length > 0);
    setBccVisible(false);
    setMode(replyMode);
    modeRef.current = replyMode;
  }
  const isReply = !draft.draftKind || draft.draftKind === "reply";
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  return <fieldset className="email-draft-recipient-editor" aria-label={lc("Draft recipients", "草稿收件人", "下書きの宛先")} disabled={disabled}>
    {isReply ? <div className="segmented-control" role="group" aria-label={lc("Reply recipient mode", "回复对象", "返信先の範囲")}>
      <button type="button" className={mode === "reply_all" ? "active" : ""} disabled={disabled || (!source && !draft.replyRecipients)} onClick={() => reset("reply_all")}>{lc("Reply all", "回复全部", "全員に返信")}</button>
      <button type="button" className={mode === "sender_only" ? "active" : ""} disabled={disabled} onClick={() => reset("sender_only")}>{lc("Sender only", "仅发件人", "差出人のみ")}</button>
    </div> : null}
    <RecipientInput locale={locale} key={`to-${resetEpoch}`} label={lc("To", "收件人", "宛先")} recipients={to} onChange={next => change(setTo, next)} suggestions={suggestions} onSearch={onSearch} disabled={disabled} flushRef={toFlush} placeholder={lc("Email address", "邮箱地址", "メールアドレス")} />
    <div className="email-draft-recipient-toggles">
      {!ccVisible ? <button type="button" onClick={() => setCcVisible(true)}>Cc</button> : null}
      {!bccVisible ? <button type="button" onClick={() => setBccVisible(true)}>Bcc</button> : null}
    </div>
    {ccVisible ? <RecipientInput locale={locale} key={`cc-${resetEpoch}`} label="Cc" recipients={cc} onChange={next => change(setCc, next)} suggestions={suggestions} onSearch={onSearch} disabled={disabled} flushRef={ccFlush} /> : null}
    {bccVisible ? <RecipientInput locale={locale} key={`bcc-${resetEpoch}`} label="Bcc" recipients={bcc} onChange={next => change(setBcc, next)} suggestions={suggestions} onSearch={onSearch} disabled={disabled} flushRef={bccFlush} /> : null}
  </fieldset>;
});
