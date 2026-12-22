"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useLayoutEffect, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "next-intl";
import { X } from "lucide-react";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { EmailMessageCard } from "./inbox/email-message-card";
import { normalizeEmailDraftingPreferences, normalizeEmailDraftSignature } from "@/lib/email-drafting-preferences";
import { useMailAccounts } from "@/components/email/use-mail-accounts";
import { mergeAccountDraftingPreferences } from "@/lib/email-account-preferences";
import { writeClientResource } from "@/lib/client-resource-cache";
import { clearInboxCacheForUser, getCachedInboxLabels, warmInboxLabels } from "./inbox-cache";
import type { InboxMessageDetail, PendingEmailDraft, EmailLabelSummary } from "@/lib/types";
export default function BriefingEmailPanel({ messageId, open, onClose, requestedAction }: { messageId: string; open: boolean; onClose: () => void; requestedAction?: { kind: "draft_reply" | "review_draft"; requestId: number } }) {
  const transport = useProductTransport();
  const { mailDrafts } = useProductTransport();
  const { mailMessages } = useProductTransport();
  const { email } = useProductTransport();
  const manager = useManagerWorkspace();
  const mailAccounts = useMailAccounts(open);
  const zh = useLocale().startsWith("zh");
  const [messages, setMessages] = useState<Record<string, InboxMessageDetail>>({});
  const [availableLabels, setAvailableLabels] = useState<EmailLabelSummary[]>(() => getCachedInboxLabels(manager.userId) ?? []);
  const [loading, setLoading] = useState(open);
  const [error, setError] = useState("");
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => { onCloseRef.current = onClose; });
  const owner = useRef(manager.userId);
  useLayoutEffect(() => { owner.current = manager.userId; });
  const labels = zh ? { close: "关闭邮件", panel: "邮件预览", loading: "正在加载邮件…", unavailable: "此邮件不可用。", retry: "重试" } : { close: "Close email", panel: "Email preview", loading: "Loading email…", unavailable: "This email is unavailable.", retry: "Retry" };
  const [retry, setRetry] = useState(0);

  if (useInputsChanged(manager.userId, open, transport)) {
    if (open) setAvailableLabels(getCachedInboxLabels(manager.userId) ?? []);
  }
  useEffect(() => {
    if (!open) return;
    let active = true;
    void warmInboxLabels(transport, manager.userId).then((result) => {
      if (active) setAvailableLabels(result);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [manager.userId, open, transport]);

  function store(message: InboxMessageDetail) {
    writeClientResource(manager.userId, `email-message-detail:${message.id}`, message);
    setMessages(current => ({ ...current, [message.id]: message }));
    // Hydrate the reviewed draft version into the shared workflow before save/send.
    manager.updateWorkspaceState(current => ({ ...current,
      emailMessages: [...current.emailMessages.filter(existing => existing.id !== message.id), message],
      emailDrafts: [...current.emailDrafts.filter(existing => !(message.drafts ?? (message.draft ? [message.draft] : [])).some(draft => draft.id === existing.id)), ...(message.drafts ?? (message.draft ? [message.draft] : []))] }));
  }
  async function refresh(id: string) {
    const userId = manager.userId;
    const message = await email.message(id, { request: labels.unavailable, missingMessage: labels.unavailable });
    if (owner.current !== userId) return;
    store(message);
    clearInboxCacheForUser(userId);
  }
  if (useInputsChanged(messageId, open, manager.userId, retry)) {
    setLoading(open && (!messages[messageId] || retry !== 0));
    setError("");
  }
  useEffect(() => {
    if (!open || (messages[messageId] && retry === 0)) return;
    const controller = new AbortController();
    email.message(messageId, { request: labels.unavailable, missingMessage: labels.unavailable }, { signal: controller.signal }).then(message => {
      if (!controller.signal.aborted && message.id === messageId) store(message);
    }).catch(() => { if (!controller.signal.aborted) setError(labels.unavailable); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
    // Every selection is revalidated; hidden cards retain local reply drafts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messageId, open, manager.userId, retry]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    if (window.matchMedia("(max-width: 700px)").matches) document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onCloseRef.current(); }
      if (event.key === "Tab" && window.matchMedia("(max-width: 700px)").matches) {
        const targets = [...(panelRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input, textarea, select, [tabindex="0"]') ?? [])].filter(element => element.getClientRects().length);
        const first = targets[0], last = targets.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    const outside = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || panelRef.current?.contains(event.target)) return;
      // A modal opened by the email reader owns outside interaction until dismissed.
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      onCloseRef.current();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", key); document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus(); };
  }, [open]);

  function updateDraft(id: string, updater: (draft: PendingEmailDraft) => PendingEmailDraft) {
    setMessages(current => Object.fromEntries(Object.entries(current).map(([key, message]) => [key, { ...message, draft: message.draft?.id === id ? updater(message.draft) : message.draft, drafts: message.drafts?.map(draft => draft.id === id ? updater(draft) : draft) }])));
  }

  function preferencesForAccount(accountId?: string) {
    return mergeAccountDraftingPreferences(normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences), mailAccounts.accounts.find(account => account.id === accountId)?.draftingOverrides);
  }
  return createPortal(<aside ref={panelRef} hidden={!open} className="manager-briefing-email-panel" role="dialog" aria-label={labels.panel}>
    <header><strong>{labels.panel}</strong><button ref={closeRef} type="button" aria-label={labels.close} onClick={onClose}><X size={18} />{labels.close}</button></header>
    {loading ? <p role="status">{labels.loading}</p> : null}
    {error ? <p role="alert">{error} <button type="button" onClick={() => setRetry(value => value + 1)}>{labels.retry}</button></p> : null}
    {Object.values(messages).map(message => <div key={message.id} hidden={message.id !== messageId || Boolean(error) || loading}>
      <EmailMessageCard userId={manager.userId} message={message} availableLabels={availableLabels} forwardSignature={normalizeEmailDraftSignature(preferencesForAccount(message.accountId))} draftingPreferences={preferencesForAccount(message.accountId)} replyExcludedEmails={manager.authEmail ? [manager.authEmail] : []} layout="pane" requestedAction={open && !loading && !error && message.id === messageId ? requestedAction : undefined}
        onSaveForwardSignature={async (signature, language) => {
          if (message.accountId) {
            const account = mailAccounts.accounts.find(value => value.id === message.accountId);
            if (!account) throw new Error("Email account settings are not available yet. Try again.");
            await mailDrafts.saveAccountSignature(message.accountId, signature, language ? { language, languageOverrides: account?.draftingOverrides?.languageOverrides } : undefined);
            await mailAccounts.refresh();
          } else {
            const preferences = normalizeEmailDraftingPreferences(manager.workspace.emailDraftingPreferences);
            await manager.patchWorkspaceSettings({ emailDraftingPreferences: language ? { ...preferences, languageOverrides: { ...preferences.languageOverrides, [language]: { ...preferences.languageOverrides?.[language], ...signature } } } : { ...preferences, ...signature } });
          }
        }}
        onCommand={async (command, source = message) => {
          const result = await mailMessages.runEmailMessageCommand<InboxMessageDetail>(message.id, command, source.triage.updatedAt ?? source.updatedAt, labels.unavailable, source.conversationHeadId);
          if (!result.message) throw new Error(result.error ?? labels.unavailable);
          void refresh(message.id).catch(() => undefined);
          return result.message;
        }}
        onDraft={async (instructions, signal) => { const result = await manager.generateDraftForEmailMessage(message.id, instructions, signal); if (!signal?.aborted && result.ok) await refresh(message.id); return result; }}
        onReviseDraft={async (currentDraft, feedback, expectedUpdatedAt) => { const result = await manager.generateDraftForEmailMessage(message.id, "", undefined, { currentDraft, feedback, expectedUpdatedAt }); if (result.ok) await refresh(message.id); return result; }}
        onDraftChange={(id, text) => { manager.updatePendingEmailDraft(id, text); updateDraft(id, draft => ({ ...draft, suggestedReply: text })); }}
        onDraftReplyModeChange={(id, mode) => { manager.updatePendingEmailDraftReplyMode(id, mode); updateDraft(id, draft => ({ ...draft, replyMode: mode })); }}
        onRejectDraft={async id => { const result = await manager.rejectPendingEmailDraft(id); if (result) await refresh(message.id); return result; }}
        onSaveDraft={async (id, text, recipients) => { const result = await manager.savePendingEmailDraft(id, text, recipients); if (result) await refresh(message.id); return result; }}
        onSendDraft={async (id, recipients, context) => { const result = await manager.sendPendingEmailDraft(id, recipients, context); if (result) await refresh(message.id); return result; }}
        onManualDraftSaved={() => { void refresh(message.id); }}
        onTriageChange={async patch => {
          const saved = await manager.updateEmailMessageTriage(message.id, patch);
          void refresh(message.id).catch(() => undefined);
          return saved;
        }} />
    </div>)}
  </aside>, document.body);
}
