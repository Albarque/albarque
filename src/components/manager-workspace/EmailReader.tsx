"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "next-intl";
import { useMailAccounts } from "@/components/email/use-mail-accounts";
import { isMailSetupReady } from "@/components/manager-desk-workflows";
import { useOptionalToast } from "@/components/primitives/Toast";
import { navigateClient } from "@/lib/client-navigation";
import { loadClientResource, readClientResource, updateClientResource } from "@/lib/client-resource-cache";
import { inboxAccountScope, resolveInboxCategorySelection, resolveInboxStatusSelection } from "@/lib/inbox-query";
import { localizedCopy } from "@/lib/preferences";
import type { EmailLabelWithCounts, InboxMessageDetail, InboxMessageListItem } from "@/lib/types";
import { getCachedInboxLabels, type InboxQuery } from "./inbox-cache";
import { useInboxProjection } from "./inbox-projection";
import { EmailMessageCard } from "./inbox/email-message-card";
import { adjustCategoryUnread, reconcileMessageDrafts, reconcileSavedLabels } from "./inbox/inbox-command-effects";
import { availableInboxLabels, refreshCategoryLabels } from "./inbox/inbox-category-labels";
import { createInboxDraftActions } from "./inbox/inbox-draft-actions";
import { inboxMessageDrafts, withInboxMessageDraft, withoutInboxMessageDraft } from "./inbox/inbox-fallback-projection";
import { createInboxTriageSaves } from "./inbox/inbox-triage-saves";
import { saveEmailFollowUp } from "./inbox/save-follow-up";
import { useAccountDrafting } from "./inbox/use-account-drafting";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
/** What the reader would be viewing if it were an Inbox: every regular status, no filters. */
function readerQuery(): InboxQuery {
  const workflows = resolveInboxStatusSelection([]);
  return {
    ...inboxAccountScope([]), workflows, conversations: true, includeOutgoing: true,
    category: resolveInboxCategorySelection(workflows, []), flag: "all", flagged: false, unread: false,
    priority: "all", q: "", sort: "newest",
  };
}
/**
 * One email, read and acted on, for the places that show a source email beside something else:
 * Today, and an Update's source window. It has no list, no selection and no filters. It shares
 * the Inbox's caches and read-state rules, so reading or archiving here is reflected in the Inbox
 * the User opens next.
 */
export function EmailReader({ messageId, message }: { messageId: string; message?: InboxMessageListItem }) {
  const { emailTools } = useProductTransport();
  const transport = useProductTransport();
  const { mailMessages } = useProductTransport();
  const { email } = useProductTransport();
  const mailLocale = useLocale();
  const manager = useManagerWorkspace();
  const mailAccounts = useMailAccounts();
  const { toast } = useOptionalToast();
  const { signatureForAccount, preferencesForAccount, saveDefaultSignature, replyExcludedEmails } = useAccountDrafting(manager, mailAccounts);
  const hasCanonicalMail = mailAccounts.enabled && mailAccounts.accounts.some(account => account.status === "connected");
  const mailSetupReady = isMailSetupReady(manager.workspace) || hasCanonicalMail;
  const query = useMemo(readerQuery, []);
  const {
    inboxPageRef, inboxPageStore, readState, displayedInboxPage, loadInbox, clearInboxCache, inboxStore, pendingPinMessageIds,
  } = useInboxProjection({
    userId: manager.userId, active: true, readerMessageId: messageId, inboxPreferencesReady: true, mailSetupReady,
    initialInboxQuery: query, activeInboxQuery: query, emailMessages: manager.workspace.emailMessages,
    onRowsLoaded: () => undefined, toast,
  });

  const [categoryLabels, setCategoryLabels] = useState<EmailLabelWithCounts[]>(() => getCachedInboxLabels(manager.userId) ?? []);
  const refreshCategoryCounts = () => {
    void refreshCategoryLabels(transport, manager.userId, readState, setCategoryLabels);
  };
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<InboxMessageDetail | null>(
    () => readClientResource<InboxMessageDetail>(manager.userId, `email-message-detail:${messageId}`) ?? null,
  );

  // The message is the cached Inbox row when there is one, else the one loaded for this reader, else the one the caller had.
  const cachedRow = (displayedInboxPage?.messages ?? []).find(row => row.id === messageId) ?? null;
  const shown = cachedRow ?? (loaded?.id === messageId ? loaded : message?.id === messageId ? message : null);

  useEffect(() => {
    if (cachedRow) { setLoaded(null); return undefined; }
    const controller = new AbortController();
    const request = loadClientResource<InboxMessageDetail>(
      manager.userId, `email-message-detail:${messageId}`,
      signal => email.message(messageId, { request: "Could not load the selected email.", missingMessage: "Could not load the selected email." }, { signal }),
      { signal: controller.signal, force: attempt > 0 },
    );
    void request
      .then(detail => { if (!controller.signal.aborted && detail.id === messageId) setLoaded(detail); })
      .catch(error => {
        if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) return;
        setLoaded(null);
        setLoadError(localizedCopy(mailLocale, "Could not load this email.", "无法加载这封邮件。", "このメールを読み込めませんでした。"));
      });
    return () => controller.abort();
  }, [manager.userId, messageId, cachedRow, attempt, mailLocale, email]);

  function retry() {
    setLoadError("");
    setAttempt(value => value + 1);
  }

  // Updates the open message's drafts and its cached detail, and the conversation shown with it.
  function updateOpenMessageDrafts(update: (detail: InboxMessageDetail) => InboxMessageDetail, id = messageId) {
    const reconcile = (current: InboxMessageDetail) => reconcileMessageDrafts(current, update);
    updateClientResource<InboxMessageDetail>(manager.userId, `email-message-detail:${id}`, reconcile);
    setLoaded(current => current?.id === id ? reconcile(current) : current);
  }

  // The reader has no list, selection or animation; the store's commands only need its copy of the
  // message, the category badges and toasts.
  inboxStore.setHost({
    view: { statuses: query.workflows, snoozed: false, muted: false },
    captureSelection: () => () => undefined,
    messagesLeftView: () => undefined,
    messageDroppedInPlace: () => undefined,
    captureLayout: () => undefined,
    reconcileOutsidePages: (id, reconcile) => {
      updateClientResource<InboxMessageDetail>(manager.userId, `email-message-detail:${id}`, reconcile);
      setLoaded(current => current?.id === id ? reconcile(current) : current);
    },
    refreshCategoryCounts,
    adjustCategoryUnread: (target, delta) => setCategoryLabels(labels => adjustCategoryUnread(labels, target, delta)),
    confirmDestructive: () => false,
    clearSelection: () => undefined,
    notify: message => toast(message),
  });

  const triageSaves = createInboxTriageSaves({
    save: manager.updateEmailMessageTriage,
    clearCache: clearInboxCache,
    reloadInBackground: () => { void loadInbox({ background: true }); },
    mergeSavedLabels: (target, saved) => {
      const reconcile = <T extends InboxMessageListItem>(current: T): T => reconcileSavedLabels(current, saved);
      inboxPageStore.applyPageTransform(page => ({
        ...page, messages: page.messages.map(row => row.id === target.id ? reconcile(row) : row),
      }));
      updateClientResource<InboxMessageDetail>(manager.userId, `email-message-detail:${target.id}`, reconcile);
      setLoaded(current => current?.id === target.id ? reconcile(current) : current);
    },
    categoryFilterActive: () => query.category.length > 0,
  });

  function mergeSavedDraft(id: string, draft: Parameters<typeof withInboxMessageDraft>[1]) {
    updateOpenMessageDrafts(detail => withInboxMessageDraft(detail, draft), id);
    inboxPageStore.applyPageTransform(page => ({
      ...page, messages: page.messages.map(row => row.id === id ? withInboxMessageDraft(row, draft) : row),
    }));
    manager.updateWorkspaceState(workspace => ({
      ...workspace,
      emailDrafts: [draft, ...workspace.emailDrafts.filter(item => item.id !== draft.id)],
      emailMessages: workspace.emailMessages.map(row => row.id === id ? withInboxMessageDraft(row, draft) : row),
    }));
  }

  const draftActions = createInboxDraftActions({
    updatePendingText: manager.updatePendingEmailDraft,
    updatePendingReplyMode: manager.updatePendingEmailDraftReplyMode,
    savePending: manager.savePendingEmailDraft,
    rejectPending: manager.rejectPendingEmailDraft,
    sendPending: manager.sendPendingEmailDraft,
    updateShownDraft: (draftId, updater) => {
      inboxPageStore.updateDraft(
        draftId, updater,
        manager.workspace.emailDrafts.find(draft => draft.id === draftId) ??
          (loaded ? inboxMessageDrafts(loaded).find(draft => draft.id === draftId) : undefined),
      );
      updateOpenMessageDrafts(detail => ({
        ...detail,
        drafts: inboxMessageDrafts(detail).map(draft => draft.id === draftId ? updater(draft) : draft),
        draft: undefined,
      }));
    },
    removeShownDraft: (draftId, options) => {
      inboxPageStore.removeDraft(draftId, options);
      updateOpenMessageDrafts(detail => ({ ...detail, ...withoutInboxMessageDraft(detail, draftId) }));
    },
    // The compose window belongs to the Inbox list; the reader never saves a draft from it.
    candidateSources: () => [],
    mergeSavedDraft,
    closeCompose: () => undefined,
    notifyDraftSaved: () => toast({
      tone: "success", body: "Draft saved.", durationMs: 4000,
      actions: [{ label: "View drafts", onClick: () => navigateClient("/inbox?mailbox=drafts") }],
    }),
    clearCache: clearInboxCache,
    reload: () => { void loadInbox(); },
  });

  // Opening the reader is an explicit open: mark it read once its data is here, even if that arrives late.
  const openedRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!shown) return;
    const key = `${manager.userId}:${messageId}`;
    if (openedRef.current === key) return;
    openedRef.current = key;
    inboxStore.openMessage(shown);
  });

  if (!shown) {
    return <div className="om-today-inbox-reader">
      {loadError ? (
        <div role="alert">
          <p>{loadError}</p>
          <button type="button" className="om-button om-button-secondary" onClick={retry}>
            {localizedCopy(mailLocale, "Retry", "重试", "再試行")}
          </button>
        </div>
      ) : <p className="om-today-email-loading" role="status">{localizedCopy(mailLocale, "Loading email…", "正在加载邮件…", "メールを読み込み中…")}</p>}
    </div>;
  }

  return <div className="om-today-inbox-reader">
    <EmailMessageCard
      key={shown.id}
      userId={manager.userId}
      message={shown}
      availableLabels={availableInboxLabels(categoryLabels, displayedInboxPage?.messages ?? [])}
      forwardSignature={signatureForAccount(shown.accountId)}
      draftingPreferences={preferencesForAccount(shown.accountId)}
      replyExcludedEmails={replyExcludedEmails}
      onSaveForwardSignature={(signature, language) => saveDefaultSignature(shown.accountId, signature, language)}
      layout="pane"
      responseOnly
      managerName={manager.assistantName}
      toolbarTarget={null}
      compactInboxLayout
      hideToolbarActions={false}
      compactActionCommand={undefined}
      showReceivingAccount={mailAccounts.accounts.length > 1}
      compactAction={undefined}
      onCompactActionHandled={() => undefined}
      pinBusy={pendingPinMessageIds.has(shown.id)}
      onReadStateChange={isUnread => inboxStore.changeReadState(shown, isUnread)}
      onCommand={async (command, statusSource, waitForSave) => await inboxStore.runMessageCommand(shown, command, { statusSource, waitForSave })}
      onDraft={async (instructions, signal) => {
        const result = await manager.generateDraftForEmailMessage(shown.id, instructions, signal);
        if (signal?.aborted) return result;
        clearInboxCache();
        if (result.ok) retry(); else await loadInbox();
        return result;
      }}
      onReviseDraft={async (currentDraft, feedback, expectedUpdatedAt) => {
        const result = await manager.generateDraftForEmailMessage(shown.id, "", undefined, { currentDraft, feedback, expectedUpdatedAt });
        if (result.ok) {
          clearInboxCache();
          retry();
        }
        return result;
      }}
      onDraftChange={draftActions.changeText}
      onDraftReplyModeChange={draftActions.changeReplyMode}
      onRejectDraft={draftActions.reject}
      onSaveDraft={draftActions.save}
      onSendDraft={draftActions.send}
      onManualDraftSaved={draft => {
        clearInboxCache();
        mergeSavedDraft(shown.id, draft);
      }}
      onSaveFollowUp={async deadlineDate => {
        if (deadlineDate === null) {
          const { taskId } = await emailTools.clearFollowUp(shown.id, manager.userId);
          manager.updateWorkspaceState(workspace => ({ ...workspace, tasks: workspace.tasks.filter(item => item.id !== taskId) }));
          return;
        }
        const task = await saveEmailFollowUp({ emailTools, message: shown, deadlineDate, locale: mailLocale, ownerId: manager.userId });
        manager.updateWorkspaceState(workspace => ({
          ...workspace, tasks: [task, ...workspace.tasks.filter(item => item.id !== task.id)],
        }));
      }}
      onTriageChange={update => triageSaves.save(shown, update)}
    />
  </div>;
}
