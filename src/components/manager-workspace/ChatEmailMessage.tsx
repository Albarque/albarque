"use client";
import { useId, useRef, useState } from "react";
import { useLocale } from "next-intl";
import Link from "next/link";
import { navigateClient } from "@/lib/client-navigation";
import { ChevronDown, Copy, Mail, Pencil } from "lucide-react";
import { SafeMessageMarkdown } from "./BriefingReport";
import { chatEmailParts } from "@/lib/chat-email-previews";
import { EmailDraftQualityNotice } from "./EmailDraftQualityNotice";
import { useChatEmailEditor } from "./use-chat-email-editor";
import type { ChatEmailFields } from "@/lib/chat-email-editor";
import "./chat-email-message.css";
type Props = { body: string; ownerId?: string; sourceKey?: string; busy?: boolean; onRevise?: (prompt: string) => void };
export function ChatEmailMessage({ body, ownerId, sourceKey, busy = false, onRevise }: Props) {
  let emailOrdinal = 0;
  return <>{chatEmailParts(body).map((part, index) => {
    if (part.kind === "markdown") return <SafeMessageMarkdown key={`text:${index}`}>{part.text}</SafeMessageMarkdown>;
    const ordinal = emailOrdinal++;
    return <EmailCard key={`${ownerId}:email:${ordinal}`} text={part.text} ownerId={ownerId} sourceKey={sourceKey ? `${sourceKey}:${ordinal}` : undefined} busy={busy} onRevise={onRevise} />;
  })}</>;
}
function EmailCard({ text, ownerId, sourceKey, busy, onRevise }: Omit<Props, "body"> & { text: string; busy: boolean }) {
  const interfaceLocale = useLocale(), zh = interfaceLocale === "zh-CN", ja = interfaceLocale === "ja";
  const editor = useChatEmailEditor(text, ownerId, sourceKey);
  const details = useRef<HTMLDetailsElement>(null);
  const formId = useId();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const subject = editor.fields.subject;
  const title = subject || ((interfaceLocale === "ja" ? "メールの下書き" : zh ? "邮件草稿" : "Email draft"));
  const preview = editor.fields.body.split("\n").find(line => line.trim()) ?? "";
  const labels = zh ? { to: "收件人", cc: "抄送", bcc: "密送", subject: "主题", body: "邮件正文" } : ja ? { to: "宛先", cc: "Cc", bcc: "Bcc", subject: "件名", body: "本文" } : { to: "To", cc: "Cc", bcc: "Bcc", subject: "Subject", body: "Email body" };
  const savedText = (interfaceLocale === "ja" ? "受信トレイの下書きに保存しました" : zh ? "已保存到收件箱草稿" : "Saved to Inbox drafts");
  async function copy() {
    try { await navigator.clipboard.writeText(editor.content); setCopyState("copied"); }
    catch { setCopyState("failed"); }
  }
  function revise(instruction: string) { onRevise?.(`${instruction} ${editor.content.replace(/\s+/g, " ").trim()}`); }
  function beginEdit() { if (details.current) details.current.open = true; editor.beginEdit(); setCopyState("idle"); }
  function field(name: keyof ChatEmailFields) {
    return <label htmlFor={`${formId}-${name}`}>{labels[name]}<input id={`${formId}-${name}`} autoComplete="off" value={editor.fields[name]} onChange={event => { editor.updateField(name, event.target.value); setCopyState("idle"); }} /></label>;
  }
  const canSave = editor.canSave && editor.mailAccounts.loaded && !editor.mailAccounts.error && !editor.loading && !editor.saving && editor.dirty;
  return <section className="chat-email-card" aria-label={(interfaceLocale === "ja" ? "メールの下書き" : zh ? "邮件草稿" : "Email draft")}>
    <details ref={details}>
      <summary><Mail size={17} aria-hidden /><span className="chat-email-heading"><strong>{title}</strong><small>{editor.saved && !editor.dirty ? savedText : editor.changed ? ((interfaceLocale === "ja" ? "未保存の変更" : zh ? "未保存的编辑" : "Unsaved edits")) : ((interfaceLocale === "ja" ? "送信されていません" : zh ? "未发送" : "Not sent"))}</small><span className="chat-email-excerpt">{preview}</span></span><ChevronDown className="chat-email-chevron" size={16} aria-hidden /></summary>
      {editor.editing ? <fieldset className="chat-email-editor" disabled={editor.loading || editor.saving}>
        {editor.mailAccounts.enabled ? <label htmlFor={`${formId}-from`}>{(interfaceLocale === "ja" ? "送信元アカウント" : zh ? "发件邮箱" : "From account")}<select id={`${formId}-from`} value={editor.accountId} disabled={Boolean(editor.saved?.accountId)} onChange={event => editor.setAccountId(event.target.value)}><option value="">{(interfaceLocale === "ja" ? "アカウントを選択" : zh ? "请选择邮箱" : "Select an account")}</option>{editor.mailAccounts.accounts.filter(account => account.status === "connected" || account.id === editor.accountId).map(account => <option key={account.id} value={account.id} disabled={account.enabled === false || account.status !== "connected"}>{account.email}</option>)}</select></label> : null}
        {field("to")}
        <details className="chat-email-extra-recipients"><summary>{(interfaceLocale === "ja" ? "Cc / Bcc" : zh ? "抄送 / 密送" : "Cc / Bcc")}</summary>{field("cc")}{field("bcc")}</details>
        {field("subject")}
        <label htmlFor={`${formId}-body`}>{labels.body}<textarea id={`${formId}-body`} rows={10} value={editor.fields.body} onChange={event => { editor.updateField("body", event.target.value); setCopyState("idle"); }} /></label>
        <small>{(interfaceLocale === "ja" ? "送信前に受信トレイで確認できます。後で受信者を追加することもできます。" : zh ? "草稿将在收件箱中审核后发送。收件人可稍后补充。" : "Review in Inbox before sending. You can add recipients later.")}</small>
      </fieldset> : <div className="chat-email-text">{subject ? editor.content.replace(/^(?:Subject|件名|主题)[:：][^\n]*(?:\n|$)/im, "").trimStart() : editor.content}</div>}
    </details>
    <EmailDraftQualityNotice text={editor.content} />
    {editor.loading ? <p className="chat-email-feedback" role="status">{(interfaceLocale === "ja" ? "保存した下書きを確認しています…" : zh ? "正在检查已保存的草稿…" : "Checking the saved draft…")}</p> : null}
    {editor.error ? <div className="chat-email-feedback"><p role="alert">{editor.error}</p>{editor.saved ? <button type="button" disabled={editor.loading || editor.saving} onClick={() => void editor.reload()}>{(interfaceLocale === "ja" ? "保存した下書きを再読み込み（この編集を上書きします）" : zh ? "重新加载已保存的草稿（替换此处的编辑）" : "Reload saved draft (replaces these edits)")}</button> : null}</div> : null}
    <footer>
      {editor.editing ? <><button type="button" className="chat-email-save" disabled={!canSave} onClick={() => void editor.save()}>{editor.saving ? ((interfaceLocale === "ja" ? "保存中…" : zh ? "正在保存…" : "Saving…")) : editor.saved && !editor.dirty ? savedText : editor.saved ? ((interfaceLocale === "ja" ? "変更を保存" : zh ? "保存更改" : "Save changes")) : ((interfaceLocale === "ja" ? "受信トレイの下書きに保存" : zh ? "保存到收件箱草稿" : "Save to Inbox drafts"))}</button><button type="button" disabled={editor.saving} onClick={() => editor.setEditing(false)}>{(interfaceLocale === "ja" ? "編集完了" : zh ? "完成编辑" : "Done editing")}</button></> : <button type="button" onClick={beginEdit}><Pencil size={14} aria-hidden />{(interfaceLocale === "ja" ? "編集" : zh ? "编辑" : "Edit")}</button>}
      {editor.saved ? <Link href="/inbox?mailbox=drafts" prefetch={false} onClick={event => { event.preventDefault(); navigateClient("/inbox?mailbox=drafts"); }}>{(interfaceLocale === "ja" ? "受信トレイで確認" : zh ? "在收件箱中审核" : "Review in Inbox")}</Link> : null}
      {!editor.editing ? <><button type="button" onClick={() => void copy()}><Copy size={14} aria-hidden />{(interfaceLocale === "ja" ? "コピー" : zh ? "复制" : "Copy")}</button>{onRevise ? <><button type="button" disabled={busy} onClick={() => revise((ja ? "このメールの下書きを、意味と言語を保ったまま短くしてください。" : zh ? "请精简这封邮件，保留原意和原语言。" : "Shorten this email draft, keeping its meaning and language."))}>{(interfaceLocale === "ja" ? "短縮" : zh ? "精简" : "Shorten")}</button><button type="button" disabled={busy} onClick={() => revise((ja ? "このメールの下書きのトーンを調整してください。まず、どのトーンにしたいか聞いてください。" : zh ? "请帮我调整这封邮件的语气。先询问我希望使用什么语气。" : "Help me adjust this email draft's tone. Ask which tone I want first."))}>{(interfaceLocale === "ja" ? "トーンを調整" : zh ? "调整语气" : "Adjust tone")}</button></> : null}</> : null}
      {copyState !== "idle" ? <span role="status">{copyState === "copied" ? ((interfaceLocale === "ja" ? "コピーしました" : zh ? "已复制" : "Copied")) : ((interfaceLocale === "ja" ? "コピーできませんでした。下書きを展開してテキストを選択してください。" : zh ? "复制失败，请展开后手动复制。" : "Could not copy. Expand the draft to select its text."))}</span> : null}
    </footer>
  </section>;
}
