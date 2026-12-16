"use client";
import { useInputsChanged, useBrowserState } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useLayoutEffect, useCallback, useEffect, useRef, useState } from "react";
import type { EmailDraftSignature, PendingEmailDraft } from "@/lib/types";
export type ComposeSnapshot = {
  accountId?: string; fromEmail?: string; smtpIdentityId?: string; toEmails: string[]; ccEmails: string[]; bccEmails: string[];
  highPriority?: boolean;
  subject: string; body: string; composeSignature?: EmailDraftSignature;
};
type Recovery = { ownerId: string; slot?: string; clientId: string; draftId?: string; version?: string; snapshot: ComposeSnapshot };
export type ComposeSaveState = "empty" | "unsaved" | "saving" | "saved" | "error";
const meaningful = (value: ComposeSnapshot) => Boolean(value.subject || value.body || value.toEmails.length || value.ccEmails.length || value.bccEmails.length);
const keyFor = (owner: string, slot = "active") => `om-mail-compose:${owner}:${slot}`;
function store(record: Recovery) {
  try { sessionStorage.setItem(keyFor(record.ownerId, record.slot), JSON.stringify(record)); return true; } catch { return false; }
}
function matches(draft: PendingEmailDraft, snapshot: ComposeSnapshot) {
  return Boolean(draft.highPriority) === Boolean(snapshot.highPriority) && draft.suggestedReply === snapshot.body && draft.subject === snapshot.subject.trim()
    && (draft.smtpIdentityId ?? undefined) === snapshot.smtpIdentityId
    && (!snapshot.accountId || draft.accountId === snapshot.accountId)
    && (!snapshot.fromEmail || (draft.senderEmail ?? draft.fromEmail).toLowerCase() === snapshot.fromEmail.toLowerCase())
    && JSON.stringify(draft.toEmails ?? [draft.toEmail]) === JSON.stringify(snapshot.toEmails)
    && JSON.stringify(draft.ccEmails ?? []) === JSON.stringify(snapshot.ccEmails)
    && JSON.stringify(draft.bccEmails ?? []) === JSON.stringify(snapshot.bccEmails)
    && (Boolean(snapshot.smtpIdentityId) || JSON.stringify(draft.composeSignature) === JSON.stringify(snapshot.composeSignature));
}
export function useComposeDraftSafety({ ownerId, snapshot, active, canSave, paused, initialDraft, bodyOnly, recoverySlot, onSaved }: {
  ownerId: string; snapshot: ComposeSnapshot; active: boolean; canSave: boolean; paused?: boolean;
  initialDraft?: PendingEmailDraft; bodyOnly?: boolean; recoverySlot?: string;
  onSaved: (draft: PendingEmailDraft) => void;
}) {
  const { mailDrafts } = useProductTransport();
  const [state, setState] = useState<ComposeSaveState>(initialDraft ? "saved" : "empty");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [localCopy, setLocalCopy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slot = initialDraft?.id ?? recoverySlot ?? "active";
  const readRecovery = () => {
    try {
      const record = JSON.parse(sessionStorage.getItem(keyFor(ownerId, slot)) ?? "null") as Recovery | null;
      if (record?.ownerId === ownerId && typeof record.clientId === "string" && record.snapshot
        && typeof record.snapshot.body === "string" && typeof record.snapshot.subject === "string"
        && Array.isArray(record.snapshot.toEmails) && Array.isArray(record.snapshot.ccEmails) && Array.isArray(record.snapshot.bccEmails)
        && record.snapshot.composeSignature && !(initialDraft && record.version === initialDraft.updatedAt && record.snapshot.body === snapshot.body)) return record;
    } catch { /* An unavailable or malformed recovery copy never replaces the editor. */ }
    return null;
  };
  const [recovery, setRecovery] = useBrowserState<Recovery | null>(null, readRecovery);
  if (useInputsChanged(ownerId, slot)) {
    setState(initialDraft ? "saved" : "empty");
    setRecovery(readRecovery());
    setError(null); setLocalCopy(false); setLastSavedAt(null);
  }
  const session = useRef({ ownerId, clientId: "", draftId: undefined as string | undefined, version: undefined as string | undefined, saved: "", generation: 0 });
  const current = useRef({ snapshot, active, canSave, onSaved, recoveryPending: Boolean(recovery) });
  useLayoutEffect(() => { current.current = { snapshot, active, canSave, onSaved, recoveryPending: Boolean(recovery) }; });
  const pending = useRef<Promise<PendingEmailDraft | null> | null>(null);
  const lastDraft = useRef<PendingEmailDraft | null>(null);
  const mounted = useRef(false);
  const readDraft = bodyOnly ? mailDrafts.getEmailDraftSnapshot : mailDrafts.getStandaloneDraft;
  const options = useRef({ slot, readDraft, bodyOnly });
  useLayoutEffect(() => { options.current = { slot, readDraft, bodyOnly }; });
  const initialVersion = useRef(initialDraft?.updatedAt);
  const fingerprint = JSON.stringify(snapshot);

  useEffect(() => {
    mounted.current = true;
    session.current = { ownerId, clientId: initialDraft?.id ?? crypto.randomUUID(), draftId: initialDraft?.id, version: initialDraft?.updatedAt, saved: initialDraft ? JSON.stringify(snapshot) : "", generation: session.current.generation + 1 };
    lastDraft.current = initialDraft ?? null;
    return () => { mounted.current = false; session.current.generation++; };
    // A draft ID defines one editor session; ordinary prop edits retain its version chain.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId, slot]);
  useEffect(() => {
    if (initialDraft?.updatedAt !== initialVersion.current) {
      if (!initialDraft || initialDraft.suggestedReply === current.current.snapshot.body || initialDraft.suggestedReply === lastDraft.current?.suggestedReply) {
        initialVersion.current = initialDraft?.updatedAt;
        if (initialDraft) session.current.version = initialDraft.updatedAt;
      }
    }
  }, [initialDraft?.updatedAt, initialDraft, snapshot.body]);

  const persist = useCallback(() => {
    const value = current.current.snapshot;
    if (!current.current.active || (!meaningful(value) && !session.current.draftId)) return;
    const s = session.current;
    setLocalCopy(store({ ownerId: s.ownerId, slot: options.current.slot, clientId: s.clientId, draftId: s.draftId, version: s.version, snapshot: value }));
  }, []);

  const saveNow = useCallback(async (allowEmpty = false): Promise<PendingEmailDraft | null> => {
    while (pending.current) await pending.current;
    const s = session.current;
    const value = current.current.snapshot;
    if (!mounted.current || !current.current.active || !current.current.canSave || current.current.recoveryPending || (!allowEmpty && !meaningful(value) && !s.draftId)) return null;
    if (s.saved === JSON.stringify(value) && s.draftId) return lastDraft.current;
    persist();
    const generation = s.generation;
    setState("saving"); setError(null);
    const operation = (async () => {
      try {
        let saved: PendingEmailDraft | undefined;
        try {
          const result = await mailDrafts.upsertComposeDraft(s.draftId, {
            ...(options.current.bodyOnly ? {} : value), ...(s.draftId ? { suggestedReply: value.body, expectedUpdatedAt: s.version } : { clientDraftId: s.clientId }),
            expectedOwnerId: s.ownerId,
          });
          saved = result.draft;
          if (!saved) throw new Error("The server did not confirm saving this draft.");
        } catch (failure) {
          // A successful write can lose its response. Recover only an exact
          // match; never overwrite a newer edit from another client.
          const confirmed = await options.current.readDraft(s.draftId ?? s.clientId).catch(() => null);
          if (!confirmed || confirmed.state !== "draft" || (options.current.bodyOnly ? confirmed.suggestedReply !== value.body : !matches(confirmed, value))) throw failure;
          saved = confirmed;
        }
        if (!mounted.current || session.current.generation !== generation) return null;
        s.draftId = saved.id; s.version = saved.updatedAt; s.saved = JSON.stringify(value);
        lastDraft.current = saved;
        setState(JSON.stringify(current.current.snapshot) === s.saved ? "saved" : "unsaved");
        setLastSavedAt(saved.updatedAt ?? new Date().toISOString());
        current.current.onSaved(saved); persist();
        return saved;
      } catch (failure) {
        if (mounted.current && session.current.generation === generation) {
          setState("error"); setError(failure instanceof Error ? failure.message : "Could not save draft.");
        }
        return null;
      }
    })();
    pending.current = operation;
    try { return await operation; } finally { if (pending.current === operation) pending.current = null; }
  }, [persist, mailDrafts]);

  useEffect(() => {
    if (!active || recovery || (!meaningful(snapshot) && !session.current.draftId)) return;
    persist();
    if (fingerprint === session.current.saved) return;
    setState("unsaved");
    if (!canSave || paused) return;
    const timer = window.setTimeout(() => void saveNow(), 1000);
    return () => window.clearTimeout(timer);
    // The fingerprint captures every editable field without object-identity churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fingerprint, active, canSave, paused, recovery, persist, saveNow]);

  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => {
      persist();
      if (current.current.active && meaningful(current.current.snapshot) && session.current.saved !== JSON.stringify(current.current.snapshot)) {
        event.preventDefault(); event.returnValue = "";
      }
    };
    const online = () => { if (!recovery) void saveNow(); };
    window.addEventListener("beforeunload", unload); window.addEventListener("online", online);
    return () => { window.removeEventListener("beforeunload", unload); window.removeEventListener("online", online); };
  }, [persist, saveNow, recovery]);

  const reset = useCallback((draft?: PendingEmailDraft) => {
    const s = session.current;
    const baseline = draft ? { accountId: draft.accountId, ...(current.current.snapshot.fromEmail ? { fromEmail: draft.senderEmail ?? draft.fromEmail } : {}), toEmails: draft.toEmails ?? [draft.toEmail], ccEmails: draft.ccEmails ?? [], bccEmails: draft.bccEmails ?? [], subject: draft.subject, body: draft.suggestedReply, composeSignature: draft.composeSignature ?? current.current.snapshot.composeSignature, ...(current.current.snapshot.highPriority !== undefined ? { highPriority: draft.highPriority === true } : {}) } : null;
    session.current = { ownerId: s.ownerId, clientId: draft?.id ?? crypto.randomUUID(), draftId: draft?.id, version: draft?.updatedAt, saved: baseline ? JSON.stringify(baseline) : "", generation: s.generation + 1 };
    pending.current = null;
    lastDraft.current = draft ?? null;
    setState(draft ? "saved" : "empty"); setError(null); setRecovery(null); setLastSavedAt(draft?.updatedAt ?? null);
    try { sessionStorage.removeItem(keyFor(s.ownerId, options.current.slot)); } catch { /* optional local recovery */ }
  }, [setRecovery]);
  const restore = useCallback(async () => {
    if (!recovery) return null;
    // Confirm an existing draft is still editable before restoring its text.
    let saved: PendingEmailDraft | null = null;
    let lookupFailed = false;
    try { saved = await options.current.readDraft(recovery.draftId ?? recovery.clientId); } catch { lookupFailed = true; }
    if (!lookupFailed && (recovery.draftId || saved)) {
      if (!saved || !["draft", "failed"].includes(saved.state)) throw new Error("This draft is no longer editable. Review Drafts or Sent.");
      if (recovery.version && recovery.version !== saved.updatedAt && (options.current.bodyOnly ? saved.suggestedReply !== recovery.snapshot.body : !matches(saved, recovery.snapshot))) throw new Error("This draft changed elsewhere. Open Drafts to review the latest version.");
      if (!recovery.version && !matches(saved, recovery.snapshot)) throw new Error("The server has another version of this draft. Open Drafts to review it.");
    }
    session.current = { ownerId: recovery.ownerId, clientId: recovery.clientId, draftId: saved?.id ?? recovery.draftId, version: saved?.updatedAt ?? recovery.version, saved: saved && matches(saved, recovery.snapshot) ? JSON.stringify(recovery.snapshot) : "", generation: session.current.generation + 1 };
    lastDraft.current = saved;
    if (saved) current.current.onSaved(saved);
    const result = recovery.snapshot;
    setRecovery(null); setState("unsaved");
    return result;
  }, [recovery, setRecovery]);
  const forget = useCallback(() => {
    try { sessionStorage.removeItem(keyFor(session.current.ownerId, options.current.slot)); } catch { /* optional recovery */ }
    setRecovery(null);
  }, [setRecovery]);
  function acknowledgeAttachments(draft: PendingEmailDraft) {
    if (lastDraft.current?.id === draft.id) {
      lastDraft.current = { ...lastDraft.current, attachments: draft.attachments };
    }
  }

  return { state, error, localCopy, recovery, lastSavedAt, saveNow, persist, reset, restore, forget, acknowledgeAttachments };
}
