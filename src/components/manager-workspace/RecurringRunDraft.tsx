"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useState, type FormEvent } from "react";
import { Mail } from "lucide-react";
import { useLocale } from "next-intl";
import { ApiError } from "@/lib/api/client";
import { localizedCopy } from "@/lib/preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import type { PendingEmailDraft } from "@/lib/types";
import { validateRecipientAddresses } from "@/lib/email-draft-recipients";
export function RecurringRunDraft({ id, initialDraft, initiallyOpen }: { id: string; initialDraft?: PendingEmailDraft; initiallyOpen?: boolean }) {
  const { mailDrafts } = useProductTransport();
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [open, setOpen] = useState(Boolean(initialDraft || initiallyOpen));
  const [draft, setDraft] = useState(initialDraft);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [to, setTo] = useState(() => draft ? (draft.toEmails ?? [draft.toEmail]).filter(Boolean).join(", ") : "");
  const [subject, setSubject] = useState(draft?.subject ?? "");
  const [body, setBody] = useState(draft?.suggestedReply ?? "");

  if (useInputsChanged(initialDraft)) { if (initialDraft) { setOpen(true); setDraft(initialDraft); } }

  useEffect(() => {
    if (!open || draft) return;
    let current = true;
    void mailDrafts.getStandaloneDraft(id).then(value => {
      if (!current) return;
      if (value) setDraft(value);
      else setError(localizedCopy(locale, "This draft is unavailable.", "此草稿已不可用。", "この下書きは利用できません。"));
    }).catch(() => {
      if (current) setError(localizedCopy(locale, "Could not load the draft.", "无法加载草稿。", "下書きを読み込めませんでした。"));
    });
    return () => { current = false; };
  }, [id, draft, open, mailDrafts, version, locale]);

  if (useInputsChanged(draft) && draft) {
    setTo((draft.toEmails ?? [draft.toEmail]).filter(Boolean).join(", "));
    setSubject(draft.subject);
    setBody(draft.suggestedReply);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || saving) return;
    setSaving(true);
    setError("");
    try {
      const toEmails = validateRecipientAddresses(to.split(/[,;\n]/).map(address => address.trim()).filter(Boolean), "To");
      const result = await mailDrafts.upsertComposeDraft(id, {
        subject, suggestedReply: body, toEmails, expectedUpdatedAt: draft.updatedAt,
        ...(draft.ownerId ? { expectedOwnerId: draft.ownerId } : {}),
      });
      if (!result.draft) throw new Error();
      setDraft(result.draft);
      setSaved(true);
    } catch (cause) {
      const stale = cause instanceof ApiError && cause.status === 409;
      setConflict(stale);
      setError(stale ? l("This draft changed. Reload the saved version to continue.", "草稿已更改。请重新加载已保存的版本。", "下書きが変更されました。保存済みの版を再読み込みしてください。")
        : l("Could not save. Check the recipient addresses and try again.", "无法保存。请检查收件人地址后重试。", "保存できませんでした。宛先を確認して再試行してください。"));
    } finally { setSaving(false); }
  }
  const editable = draft && ["draft", "failed", "bounced", "complained"].includes(draft.state);
  return <div className="recurring-run-draft">
    <button type="button" className="recurring-draft-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Mail size={16} aria-hidden />{draft?.subject || l("Email draft", "邮件草稿", "メールの下書き")}
    </button>
    {open && <>
      {draft && <form onSubmit={save} onChange={() => setSaved(false)}>
        <fieldset disabled={saving || !editable}>
          <label>{l("To", "收件人", "宛先")}<input className="om-input" name="to" value={to} onChange={e => setTo(e.target.value)} /></label>
          <label>{l("Subject", "主题", "件名")}<input className="om-input" name="subject" value={subject} onChange={e => setSubject(e.target.value)} /></label>
          <label>{l("Message", "正文", "本文")}<textarea className="om-input" name="body" required rows={5} value={body} onChange={e => setBody(e.target.value)} /></label>
          {editable && <button type="submit" className="om-button om-button-secondary" disabled={conflict || !body.trim()}>{l("Save draft", "保存草稿", "下書きを保存")}</button>}
        </fieldset>
        {!editable && <p>{l("View this message in Inbox.", "请在收件箱中查看此邮件。", "受信トレイでこのメールを確認できます。")}</p>}
      </form>}
      {!draft && !error && <p role="status">{l("Loading draft…", "正在加载草稿…", "下書きを読み込み中…")}</p>}
      {saved && <p role="status">{l("Draft saved", "草稿已保存", "下書きを保存しました")}</p>}
      {error && <p role="alert">{error} {(!draft || conflict) && <button type="button" onClick={() => { setError(""); setDraft(undefined); setConflict(false); setVersion(v => v + 1); }}>{l("Reload draft", "重新加载草稿", "下書きを再読み込み")}</button>}</p>}
    </>}
  </div>;
}
