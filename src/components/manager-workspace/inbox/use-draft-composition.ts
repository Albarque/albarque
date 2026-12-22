"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useProductTransport } from "@/lib/product-transport/context";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { normalizeEmailDraftSignature } from "@/lib/email-drafting-preferences";
import { flushRecipientEmails, saveComposition, sendComposition, type HostSendPolicy } from "@/lib/draft-composition";
import type { DraftSendContext } from "@/lib/email-draft-recipients";
import type { EmailDraftSignature, PendingEmailDraft } from "@/lib/types";
import type { ComposeRecipient } from "./compose";
import { useQueuedDraftAttachments } from "@/components/email/draft-attachments";

type FlushRef = { current: (() => ComposeRecipient[]) | null };
export type DraftComposition<B> = ReturnType<typeof useDraftComposition<B>>;

/**
 * One reply, forward or new email being written in an editor: its recipients, signature,
 * priority, queued files and saved copy, saved and sent through `draft-composition`.
 * Changing `scope` (the message it answers) starts a new composition: recipients,
 * priority, queued files and the saved copy all start afresh.
 */
export function useDraftComposition<B>({ scope, initialTo, signature: signatureOptions, send: sendPolicy }: {
  scope: string;
  initialTo: () => ComposeRecipient[];
  signature: {
    initial: EmailDraftSignature;
    /** The signature for this message's language, until the user edits it. */
    defaults: EmailDraftSignature;
    saveDefault: (signature: EmailDraftSignature) => Promise<void>;
    savedMessage: string;
    failedMessage: string;
  };
  send: HostSendPolicy<B>;
}) {
  const { mailDrafts } = useProductTransport();
  const [to, setTo] = useState<ComposeRecipient[]>(initialTo);
  const [cc, setCc] = useState<ComposeRecipient[]>([]);
  const [bcc, setBcc] = useState<ComposeRecipient[]>([]);
  const [ccVisible, setCcVisible] = useState(false);
  const [bccVisible, setBccVisible] = useState(false);
  const flush = { to: useRef(null) as FlushRef, cc: useRef(null) as FlushRef, bcc: useRef(null) as FlushRef };
  const [highPriority, setHighPriority] = useState(false);
  const files = useQueuedDraftAttachments(scope);
  // The draft this editor saved, with the files uploaded to it so far.
  const [attachmentDraft, setAttachmentDraft] = useState<PendingEmailDraft>();
  const [busy, setBusy] = useState<"save" | "send" | null>(null);
  const actionRef = useRef(false);

  const [editableSignature, setEditableSignature] = useState<EmailDraftSignature>(signatureOptions.initial);
  const [savedSignature, setSavedSignature] = useState<EmailDraftSignature>(signatureOptions.initial);
  const [signatureSaving, setSignatureSaving] = useState(false);
  const [signatureStatus, setSignatureStatus] = useState<string | null>(null);
  const signatureEdited = useRef(false);
  const signatureOwner = useRef(scope);
  const { closingPhrase: defaultClosing, signatureName: defaultName, signatureText: defaultText } = signatureOptions.defaults;
  useEffect(() => {
    if (signatureOwner.current !== scope) {
      signatureOwner.current = scope;
      signatureEdited.current = false;
    }
    if (signatureEdited.current) return;
    const signature = normalizeEmailDraftSignature({ closingPhrase: defaultClosing, signatureName: defaultName, signatureText: defaultText });
    setEditableSignature(signature);
    setSavedSignature(signature);
    setSignatureStatus(null);
  }, [scope, defaultClosing, defaultName, defaultText]);

  if (useInputsChanged(scope)) {
    setTo(initialTo());
    setCc([]);
    setBcc([]);
    setCcVisible(false);
    setBccVisible(false);
    setHighPriority(false);
    setAttachmentDraft(undefined);
  }

  /** The user's own edit: from now on a default or a generated draft no longer replaces it. */
  const editSignature = useCallback((update: (current: EmailDraftSignature) => EmailDraftSignature) => {
    signatureEdited.current = true;
    setEditableSignature(update);
  }, []);
  /** A signature that comes with a generated draft; it never replaces the user's edit. */
  const offerSignature = useCallback((signature: EmailDraftSignature) => {
    if (!signatureEdited.current) setEditableSignature(signature);
  }, []);
  /** Reopens a saved draft: its own signature counts as an edit, else the default returns. */
  const loadSignature = useCallback((signature: EmailDraftSignature | undefined) => {
    signatureEdited.current = Boolean(signature);
    setEditableSignature(signature ?? savedSignature);
  }, [savedSignature]);

  async function saveSignatureAsDefault() {
    setSignatureSaving(true);
    setSignatureStatus(null);
    try {
      await signatureOptions.saveDefault(editableSignature);
      setSavedSignature(editableSignature);
      setSignatureStatus(signatureOptions.savedMessage);
    } catch {
      setSignatureStatus(signatureOptions.failedMessage);
    } finally {
      setSignatureSaving(false);
    }
  }

  return {
    to, setTo, cc, setCc, bcc, setBcc, ccVisible, setCcVisible, bccVisible, setBccVisible, flush,
    highPriority, setHighPriority, files, attachmentDraft, setAttachmentDraft, busy,
    signature: {
      value: editableSignature, saved: savedSignature, saving: signatureSaving, status: signatureStatus,
      edit: editSignature, offer: offerSignature, load: loadSignature, saveAsDefault: saveSignatureAsDefault,
    },
    /** The recipients to save, with typed text committed; `ccValue` replaces the Cc field's own list. */
    recipientEmails(ccValue = cc) {
      return flushRecipientEmails({
        to: { value: to, flush: flush.to.current },
        cc: { value: ccValue, flush: flush.cc.current, visible: ccVisible },
        bcc: { value: bcc, flush: flush.bcc.current, visible: bccVisible },
      });
    },
    clearRecipients() {
      setTo([]);
      setCc([]);
      setBcc([]);
      setCcVisible(false);
      setBccVisible(false);
    },
    /** Runs one save, send or attachment change at a time; another is ignored while it runs. */
    async run(kind: "save" | "send", task: () => Promise<void>) {
      if (actionRef.current) return;
      actionRef.current = true;
      setBusy(kind);
      try {
        await task();
      } finally {
        actionRef.current = false;
        setBusy(null);
      }
    },
    /** Saves the content `write` stores, then the priority, then the queued files; rejects with the message to show. */
    async save(write: () => Promise<PendingEmailDraft>, options: { priorityError: string; onSaved?: (draft: PendingEmailDraft) => void }) {
      const saved = await saveComposition(mailDrafts, {
        write,
        highPriority,
        priorityError: options.priorityError,
        files,
        onSaved: draft => {
          options.onSaved?.(draft);
          setAttachmentDraft(draft);
        },
        onAttached: setAttachmentDraft,
      });
      return saved!;
    },
    /** Hands the saved draft to the host's send; resolves to whether the host confirmed it. */
    async send(draftId: string, body: B, context?: DraftSendContext) {
      return (await sendComposition(draftId, body, sendPolicy, context)).confirmed;
    },
    /** Clears what a finished save leaves behind: the priority and the saved copy. */
    finish() {
      setHighPriority(false);
      setAttachmentDraft(undefined);
    },
  };
}
