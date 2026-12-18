"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useState } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import type { PendingEmailDraft } from "@/lib/types";
import { emailDraftSignatureText, MAX_EMAIL_SIGNATURE_LENGTH, normalizeEmailDraftingPreferences, resolveReplyStyle } from "@/lib/email-drafting-preferences";
import { detectEmailLanguage } from "@/lib/email-language";
import { isReplySalutation, prepareReplyPresentation, renderReplyPresentation, replyGreeting, normalizeReplyGreeting } from "@/lib/email-reply-presentation";
import { useManagerWorkspace } from "../ManagerWorkspaceProvider";
export function ReplyPresentationEditor({ draft, onSaved }: { draft: PendingEmailDraft; onSaved: (draft: PendingEmailDraft) => void }) {
  const { mailDrafts } = useProductTransport();
  const manager = useManagerWorkspace();
  const locale = useLocale();
  const c = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const preferences = normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences);
  const language = draft.replyLanguage || detectEmailLanguage({text:draft.suggestedReply});
  const address = draft.toEmail.trim().toLowerCase();
  const style = resolveReplyStyle(preferences, language, address);
  const first = replyGreeting(draft.suggestedReply);
  const [greeting,setGreeting] = useState(isReplySalutation(first) ? first : "");
  const [signatureText, setSignatureText] = useState(emailDraftSignatureText(draft.composeSignature ?? style));
  const [includeSignature, setIncludeSignature] = useState(draft.composeSignature?.disabled !== true);
  const [preview,setPreview] = useState<ReturnType<typeof prepareReplyPresentation> | null>(null);
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState("");
  if (useInputsChanged(draft.id, draft.updatedAt)) {
    setGreeting(isReplySalutation(first)?first:"");
    setSignatureText(emailDraftSignatureText(draft.composeSignature ?? style));
    setIncludeSignature(draft.composeSignature?.disabled !== true);
    setPreview(null);
  }
  const savedOverride = preferences.senderOverrides?.[address]?.[language];
  function previewChanges(repair: boolean) {
    const full=renderReplyPresentation(draft.suggestedReply,draft.composeSignature);
    const prepared=prepareReplyPresentation(full,preferences,language,address,"",undefined,draft.composeSignature);
    if (repair && prepared.ambiguousSignature) {setPreview(null);setStatus(c("The existing signature is ambiguous. Edit the draft manually before applying a new signature.", "现有签名不明确。请先手动编辑草稿，再应用新签名。", "既存の署名を判別できません。新しい署名を適用する前に、下書きを手動で編集してください。"));return;}
    if (repair) {
      // Existing content supplies the name; do not invent a salutation for an ambiguous draft.
      setGreeting(replyGreeting(prepared.body));setSignatureText(emailDraftSignatureText(prepared.signature));
    } else {
      prepared.body=greeting.trim() ? normalizeReplyGreeting(prepared.body,greeting.trim(),greeting.trim()) : prepared.body;
      prepared.signature = { ...prepared.signature, signatureText: signatureText.trim() };
    }
    if (!includeSignature) prepared.signature = { ...prepared.signature, disabled: true };
    setPreview(prepared);setStatus("");
  }
  async function applyChanges() {
    if (!preview || busy) return;
    setBusy(true);setStatus("");
    try {
      const result=await mailDrafts.upsertComposeDraft(draft.id,{suggestedReply:preview.body,composeSignature:preview.signature,expectedUpdatedAt:draft.updatedAt});
      if (result.draft) onSaved(result.draft);
      await manager.refreshEmailState();setPreview(null);setStatus(c("Saved. Review the updated draft before sending.", "已保存。发送前请检查更新后的草稿。", "保存しました。送信前に更新された下書きを確認してください。"));
    } catch(error) {setStatus(error instanceof Error?error.message:c("Could not save changes.", "无法保存更改。", "変更を保存できませんでした。"));} finally {setBusy(false);}
  }
  async function saveSender(remove=false) {
    setBusy(true);setStatus("");
    try {
      const senders={...preferences.senderOverrides};const profiles={...senders[address]};
      if(remove) delete profiles[language]; else profiles[language]={greeting:greeting.trim(),signatureText: signatureText.trim()};
      if(Object.keys(profiles).length) senders[address]=profiles;else delete senders[address];
      await manager.patchWorkspaceSettings({emailDraftingPreferences:{...preferences,senderOverrides:senders}});
      setStatus(remove?c("Sender override removed. Future drafts use the language profile.", "已移除该发件人的单独设置。今后的草稿将使用语言设置。", "この送信者の個別設定を削除しました。今後の下書きには言語ごとの設定が使われます。"):c("Saved for this sender and reply language. This draft is unchanged.", "已为该发件人和此回复语言保存。此草稿未更改。", "この送信者と返信言語向けに保存しました。この下書きは変更されていません。"));
    } catch(error) {setStatus(error instanceof Error?error.message:c("Could not save sender preference.", "无法保存发件人设置。", "送信者の設定を保存できませんでした。"));} finally {setBusy(false);}
  }
  return <details className="om-reply-presentation-editor"><summary>{c("Greeting & signature", "问候语和签名", "挨拶と署名")}</summary>
    <p className="quiet">{language.toUpperCase()} · {address}. {c("Edits affect this draft after you review and apply them.", "检查并应用后，修改才会作用于此草稿。", "確認して適用すると、この下書きに反映されます。")}</p>
    <label className="om-field">{c("Greeting", "问候语", "挨拶")}<input className="om-input" value={greeting} onChange={event=>{setGreeting(event.target.value);setPreview(null);}} /></label>
    <label className="om-signature-toggle">
      <input type="checkbox" checked={includeSignature} onChange={event => {setIncludeSignature(event.target.checked);setPreview(null);}} />
      <span>{c("Include signature in this message", "在此邮件中添加签名", "このメールに署名を付ける")}</span>
    </label>
    {includeSignature ? <label className="om-field">{c("Signature text", "签名文本", "署名テキスト")}<textarea className="om-input" rows={4} maxLength={MAX_EMAIL_SIGNATURE_LENGTH} value={signatureText} onChange={event => {setSignatureText(event.target.value);setPreview(null);}} /></label> : null}
    <div className="om-row-actions">
      <button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>previewChanges(false)}>{c("Preview changes", "预览更改", "変更をプレビュー")}</button>
      <button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>previewChanges(true)}>{c("Fix greeting & signature", "修正问候语和签名", "挨拶と署名を修正")}</button>
      <button className="om-button om-button-secondary om-button-small" type="button" disabled={busy || !includeSignature || !greeting.trim()} onClick={()=>void saveSender()}>{c("Save for this sender", "为该发件人保存", "この送信者用に保存")}</button>
      {savedOverride ? <button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>void saveSender(true)}>{c("Remove sender override", "移除发件人单独设置", "送信者の個別設定を削除")}</button> : null}
    </div>
    {preview ? <section aria-label={c("Proposed greeting and signature correction", "建议的问候语和签名修改", "挨拶と署名の修正案")}><pre style={{whiteSpace:"pre-wrap"}}>{renderReplyPresentation(preview.body,preview.signature)}</pre><button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>void applyChanges()}>{c("Apply to this draft", "应用到此草稿", "この下書きに適用")}</button><button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>setPreview(null)}>{c("Cancel", "取消", "キャンセル")}</button></section> : null}
    {status ? <p role="status">{status}</p> : null}
  </details>;
}
