"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useState } from "react";
import type { PendingEmailDraft } from "@/lib/types";
import { emailDraftSignatureText, MAX_EMAIL_SIGNATURE_LENGTH, normalizeEmailDraftingPreferences, resolveReplyStyle } from "@/lib/manual-email-drafting-preferences";
import { detectEmailLanguage } from "@/lib/email-language";
import { isReplySalutation, prepareReplyPresentation, renderReplyPresentation, replyGreeting, normalizeReplyGreeting } from "@/lib/email-reply-presentation";
import { useManagerWorkspace } from "../ManagerWorkspaceProvider";
export function ReplyPresentationEditor({ draft, onSaved }: { draft: PendingEmailDraft; onSaved: (draft: PendingEmailDraft) => void }) {
  const { mailDrafts } = useProductTransport();
  const manager = useManagerWorkspace();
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
    if (repair && prepared.ambiguousSignature) {setPreview(null);setStatus("The existing signature is ambiguous. Edit the draft manually before applying a new signature.");return;}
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
      await manager.refreshEmailState();setPreview(null);setStatus("Saved. Review the updated draft before sending.");
    } catch(error) {setStatus(error instanceof Error?error.message:"Could not save changes.");} finally {setBusy(false);}
  }
  async function saveSender(remove=false) {
    setBusy(true);setStatus("");
    try {
      const senders={...preferences.senderOverrides};const profiles={...senders[address]};
      if(remove) delete profiles[language]; else profiles[language]={greeting:greeting.trim(),signatureText: signatureText.trim()};
      if(Object.keys(profiles).length) senders[address]=profiles;else delete senders[address];
      await manager.patchWorkspaceSettings({emailDraftingPreferences:{...preferences,senderOverrides:senders}});
      setStatus(remove?"Sender override removed. Future drafts use the language profile.":"Saved for this sender and reply language. This draft is unchanged.");
    } catch(error) {setStatus(error instanceof Error?error.message:"Could not save sender preference.");} finally {setBusy(false);}
  }
  return <details className="om-reply-presentation-editor"><summary>Greeting &amp; signature</summary>
    <p className="quiet">{language.toUpperCase()} · {address}. Edits affect this draft after you review and apply them.</p>
    <label className="om-field">Greeting<input className="om-input" value={greeting} onChange={event=>{setGreeting(event.target.value);setPreview(null);}} /></label>
    <label className="om-signature-toggle">
      <input type="checkbox" checked={includeSignature} onChange={event => {setIncludeSignature(event.target.checked);setPreview(null);}} />
      <span>Include signature in this message</span>
    </label>
    {includeSignature ? <label className="om-field">Signature text<textarea className="om-input" rows={4} maxLength={MAX_EMAIL_SIGNATURE_LENGTH} value={signatureText} onChange={event => {setSignatureText(event.target.value);setPreview(null);}} /></label> : null}
    <div className="om-row-actions">
      <button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>previewChanges(false)}>Preview changes</button>
      <button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>previewChanges(true)}>Fix greeting &amp; signature</button>
      <button className="om-button om-button-secondary om-button-small" type="button" disabled={busy || !includeSignature || !greeting.trim()} onClick={()=>void saveSender()}>Save for this sender</button>
      {savedOverride ? <button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>void saveSender(true)}>Remove sender override</button> : null}
    </div>
    {preview ? <section aria-label="Proposed greeting and signature correction"><pre style={{whiteSpace:"pre-wrap"}}>{renderReplyPresentation(preview.body,preview.signature)}</pre><button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>void applyChanges()}>Apply to this draft</button><button className="om-button om-button-secondary om-button-small" type="button" disabled={busy} onClick={()=>setPreview(null)}>Cancel</button></section> : null}
    {status ? <p role="status">{status}</p> : null}
  </details>;
}
