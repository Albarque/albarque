"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useRef, useState } from "react";
import { useMailAccounts } from "@/components/email/use-mail-accounts";
import { resolveNewMailSender } from "@/lib/mail-sender-default";
import { chatEmailDraftId, fieldsFromSavedChatDraft, parseChatEmail, serializeChatEmail, type ChatEmailFields } from "@/lib/chat-email-editor";
import { validateRecipientAddresses } from "@/lib/email-draft-recipients";
import { cacheMailboxDraft } from "@/lib/mailbox-cache";
import type { PendingEmailDraft } from "@/lib/types";
type Recovery = { fields: ChatEmailFields; accountId: string; version?: string; draftId?: string };
function recover(key?: string): Recovery | null {
  if (!key) return null;
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (!value || !["to", "cc", "bcc", "subject", "body"].every(k => typeof value.fields?.[k] === "string") || typeof value.accountId !== "string") return null;
    return { fields: value.fields, accountId: value.accountId, version: typeof value.version === "string" ? value.version : undefined, draftId: typeof value.draftId === "string" ? value.draftId : undefined };
  } catch { return null; }
}
const editable = (draft: PendingEmailDraft) => ["draft", "failed", "bounced", "complained"].includes(draft.state);
export function useChatEmailEditor(text: string, ownerId?: string, sourceKey?: string) {
  const { mailDrafts } = useProductTransport();
  const key = ownerId && sourceKey ? `om-chat-email:${ownerId}:${sourceKey}` : undefined;
  const [recovered] = useState(() => recover(key));
  const initial = useRef(recovered);
  const [fields, setFields] = useState(() => recovered?.fields ?? parseChatEmail(text));
  const [editing, setEditing] = useState(false);
  const [changed, setChanged] = useState(Boolean(recovered));
  const [accountId, setAccountId] = useState(recovered?.accountId ?? "");
  const [saved, setSaved] = useState<PendingEmailDraft>();
  const [version, setVersion] = useState(recovered?.version);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [conflict, setConflict] = useState(false);
  const mailAccounts = useMailAccounts(editing);
  const requestId = useRef<string | undefined>(undefined);
  const inFlight = useRef(false);
  const initialized = useRef(false);
  const touched = useRef(Boolean(recovered));
  const senderChosen = useRef(Boolean(recovered?.accountId));
  const lifetime = useRef({ active: true });
  useEffect(() => { const life = { active: true }; lifetime.current = life; return () => { life.active = false; }; }, []);
  useEffect(() => {
    if (!key || !touched.current) return;
    try { sessionStorage.setItem(key, JSON.stringify({ fields, accountId, version, draftId: saved?.id ?? initial.current?.draftId })); } catch { /* Retain edits in this card when storage is unavailable. */ }
  }, [key, fields, accountId, version, saved, editing]);
  useEffect(() => {
    if (!mailAccounts.loaded || mailAccounts.error || senderChosen.current || saved) return;
    senderChosen.current = true;
    setAccountId(resolveNewMailSender([], mailAccounts.primaryAccountId, mailAccounts.accounts).accountId);
  }, [mailAccounts.loaded, mailAccounts.error, mailAccounts.primaryAccountId, mailAccounts.accounts, saved]);

  async function load(replace = false) {
    if (!ownerId || !sourceKey) { setError("Sign in again to save this draft."); return; }
    const life = lifetime.current;
    setLoading(true); setError(""); setReady(false);
    try {
      const id = requestId.current ?? await chatEmailDraftId(ownerId, sourceKey);
      requestId.current = id;
      const existing = await mailDrafts.getStandaloneDraft(id);
      if (!life.active) return;
      if (existing) {
        setSaved(existing); setAccountId(existing.accountId ?? ""); senderChosen.current = true;
        const serverFields = fieldsFromSavedChatDraft(existing);
        const same = serializeChatEmail(serverFields) === serializeChatEmail(initial.current?.fields ?? fields);
        const diverged = !replace && initial.current && (initial.current.version ? initial.current.version !== existing.updatedAt : !same);
        if (diverged) { setConflict(true); setError("This draft changed in Inbox. Reload the saved draft or review it in Inbox; your edits are retained here."); }
        else { setConflict(false); setVersion(existing.updatedAt); if (replace || !initial.current) { setFields(serverFields); setChanged(true); } }
        if (!editable(existing)) { setError(`This draft is ${existing.state}. Review it in Inbox.`); setConflict(true); }
      } else if (initial.current?.draftId) {
        setError("The saved draft is no longer available. Your edits are retained here."); setConflict(true);
      } else setConflict(false);
      initialized.current = true; setReady(true);
    } catch (failure) { if (life.active) setError(failure instanceof Error ? failure.message : "Could not load the saved draft."); }
    finally { if (life.active) setLoading(false); }
  }
  function beginEdit() { touched.current = true; setEditing(true); if (!initialized.current) void load(); }
  function updateField(field: keyof ChatEmailFields, value: string) { setFields(current => ({ ...current, [field]: value })); setChanged(true); }
  async function save() {
    if (inFlight.current || !ready || conflict || !ownerId || !requestId.current) return;
    const life = lifetime.current;
    inFlight.current = true; setSaving(true); setError("");
    try {
      if (mailAccounts.error || !mailAccounts.loaded) throw new Error("Could not load sending accounts. Try opening the editor again.");
      if (mailAccounts.enabled && !accountId) throw new Error("Choose a sending account before saving.");
      if (!fields.body.trim()) throw new Error("Add an email body before saving.");
      const recipients = (value: string, label: string) => validateRecipientAddresses(value.split(/[,;\n]/).map(v => v.trim()).filter(Boolean), label);
      const payload = { expectedOwnerId: ownerId, ...(mailAccounts.enabled ? { accountId } : {}), subject: fields.subject, toEmails: recipients(fields.to, "To"), ccEmails: recipients(fields.cc, "Cc"), bccEmails: recipients(fields.bcc, "Bcc"), composeSignature: { closingPhrase: "", signatureName: "" } };
      const { draft } = await mailDrafts.upsertComposeDraft(saved?.id, saved
        ? { ...payload, suggestedReply: fields.body, expectedUpdatedAt: version }
        : { ...payload, body: fields.body, clientDraftId: requestId.current });
      if (!draft) throw new Error("Could not confirm the saved draft. Retry to check its status.");
      if (!life.active) return;
      setSaved(draft); setVersion(draft.updatedAt); setFields(fieldsFromSavedChatDraft(draft)); setChanged(true);
      initial.current = { fields: fieldsFromSavedChatDraft(draft), accountId: draft.accountId ?? accountId, version: draft.updatedAt, draftId: draft.id };
      cacheMailboxDraft(ownerId, draft);
    } catch (failure) { if (life.active) setError(failure instanceof Error ? failure.message : "Could not save the draft."); }
    finally { if (life.active) setSaving(false); inFlight.current = false; }
  }
  const dirty = !saved || serializeChatEmail(fields) !== serializeChatEmail(fieldsFromSavedChatDraft(saved));
  return { fields, editing, setEditing, beginEdit, updateField, accountId, setAccountId: (id: string) => { senderChosen.current = true; setAccountId(id); }, saved, loading, saving, error, conflict, mailAccounts, save, reload: () => load(true), changed, content: changed ? serializeChatEmail(fields) : text, dirty, canSave: ready && !conflict && Boolean(key) };
}
