"use client";
import { startConnectorAuthorization } from "@/lib/client-navigation";
import { createReaderActions } from "./inbox/reader-actions";
import { useHydrated, useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { announceChange, onChange } from "@/lib/change-events";
import { startVisiblePolling } from "@/lib/visible-polling";
import { localizedCopy } from "@/lib/preferences";
import { useInboxRealtime } from "./inbox/use-inbox-realtime";
import { useInboxMailboxState } from "./inbox/use-inbox-mailbox-state";
import { useMailAccounts } from "@/components/email/use-mail-accounts";
import { MailAccountPicker } from "@/components/email/MailAccountPicker";
import { EmailSearchTools, MailboxSearch } from "@/components/email/EmailSearchTools";
import { attentionWorkflows } from "./inbox/mail-navigation";
import { InboxSelectionChips } from "./inbox/inbox-selection-chips";
import { InboxFolderNav, INBOX_MESSAGE_DRAG_TYPE } from "./inbox/inbox-folder-nav";
import { ProviderFolderNav, ProviderFolderSelect } from "./inbox/provider-folder-nav";
import { MoveToFolderDialog, moveTargets } from "./inbox/move-to-folder-dialog";
import { folderSearchQuery, moveMessagesToFolder, refreshMailFolders, requestMailRefresh, searchFolderId, useMailFolders, type MailFolderSummary } from "@/lib/mail-folders-client";
import { getInboxOnlyView, onInboxMailboxRequest, onInboxSelectionRequest, setInboxOnlyView, setSidebarInboxClaimed, setSidebarMailbox, useInboxLeftOut, useInboxOnlyView, useSidebarInboxSlot } from "@/components/chrome/sidebar-inbox-slot";
import { importLegacyInboxExclusions, MAX_INBOX_CATEGORIES, regularMailStatuses, visibleInboxSelection, visibleMailStatuses, resolveInboxCategorySelection, resolveInboxStatusSelection, inboxAccountIds, inboxAccountScope, readInboxQueryParams, splitLegacyStatusTokens } from "@/lib/inbox-query";
import { ApprovalInbox } from "./ApprovalInbox";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { usePathname, useSearchParams as useNextSearchParams } from "next/navigation";
import { useTranslations, useLocale } from "next-intl";
import Link from "next/link";
import { mailingListNavigation } from "@/lib/mailing-lists";
import { createPortal } from "react-dom";
import { SidebarMailboxes } from "@/components/chrome/SidebarMailboxes";
import { AlarmClock, AlarmClockOff, ArrowDownUp, ArrowLeft, Bell, BellOff, FileText, Flag, FlagOff, FolderPlus, Forward, Inbox as InboxIcon, Mail, MailCheck, MoreHorizontal, OctagonAlert, Plus, Pin, PinOff, RefreshCw, ReplyAll, Send, Trash2, X } from "lucide-react";
import { toComposeRecipients } from "./inbox/compose";
import { hasConnectedEmailConnector, isMailSetupReady, usesMailForwarding } from "@/components/manager-desk-workflows";
import { GmailSyncStatus } from "./GmailSyncStatus";
import { Banner } from "@/components/primitives/Banner";
import { CategoryManager } from "@/components/email/CategoryManager";
import { EmptyState } from "@/components/primitives/EmptyState";
import { useOptionalToast } from "@/components/primitives/Toast";
import { navigateClient, subscribeClientNavigation, useClientPathname, useClientSearchParams } from "@/lib/client-navigation";
import type { GmailSyncHealth } from "@/lib/api/gmail";
import { loadClientResource, updateClientResource } from "@/lib/client-resource-cache";
import type { BulkEmailMessageAction, EmailLabelWithCounts, EmailTriageFlag, EmailTriagePriority, EmailMessageCommand, InboxMessageDetail, InboxMessageListItem, InboxSort, MailStatus, PendingEmailDraft, WorkspaceObjectDetailContext, WorkspaceObjectSourceRef, ReviewPacketSummary } from "@/lib/types";
import { useManagerWorkspace } from "./ManagerWorkspaceProvider";
import { clearCachedInboxLabels, emptyInboxCounts, getCachedInboxLabels, inboxCacheKey, loadInboxCategorySettings, setCachedInboxLabels, type InboxQuery } from "./inbox-cache";
import { useInboxProjection } from "./inbox-projection";
import { canPinInboxMessage, isCompactInboxViewport } from "./inbox/inbox-format";
import { cloneInboxBulkSelection } from "./inbox/inbox-types";
import { useAccountDrafting } from "./inbox/use-account-drafting";
import { EmailReader } from "./EmailReader";
import { availableInboxLabels, refreshCategoryLabels } from "./inbox/inbox-category-labels";
import { saveEmailFollowUp } from "./inbox/save-follow-up";
import { createInboxDraftActions } from "./inbox/inbox-draft-actions";
import { createInboxTriageSaves } from "./inbox/inbox-triage-saves";
import { adjustCategoryUnread, bulkSelectionIncludes, neighbourSelection, reconcileMessageDrafts, reconcileSavedLabels, selectionAfterRemoval } from "./inbox/inbox-command-effects";
import type { CompactInboxAction, InboxBulkSelection } from "./inbox/inbox-types";
import { StandaloneMailboxPanel } from "./inbox/mailbox-panel";
import { inboxMessageDrafts, withInboxMessageDraft, withoutInboxMessageDraft, buildFallbackInboxItems, getMessageTriage } from "./inbox/inbox-fallback-projection";
import { mailStatusAfterEmailCommand } from "@/lib/email-command-status";
import { V2InboxFilters } from "./inbox/inbox-filters";
import { InboxMailboxPicker, inboxMailboxLabels, type InboxMailbox } from "./inbox/mailbox-picker";
import { SnoozeDialog } from "@/components/primitives/SnoozePicker";
import { adjacentConversationId, availableInboxShortcuts, inboxRowDomId, type InboxShortcutHandlers } from "./inbox/inbox-shortcuts";
import { useInboxShortcuts } from "./inbox/use-inbox-shortcuts";
import { InboxShortcutHelp, InboxShortcutsButton } from "./inbox/inbox-shortcut-help";
import { useKeyboardShortcutsEnabled } from "@/lib/keyboard-shortcuts-preference";
import { isSnoozed, snoozeReturnLabel } from "@/lib/snooze";
import { needsActionReason } from "./inbox/needs-action-reason";
import { canToggleInboxMute, inboxMuteArchives, inboxMuteCommandFor, undoInboxMute, type InboxMuteCommand } from "./inbox/inbox-mute";
import { InboxMessageListRow } from "./inbox/message-list-row";
import { MailboxSearchSection, mailboxSearchAccounts, useMailboxSearch } from "./inbox/mailbox-search-section";
import { groupEmailDeliveries } from "@/lib/email-attention";
import { InboxBulkActionBar } from "./inbox/bulk-action-bar";
import { EmailMessageCard } from "./inbox/email-message-card";
import { categoryPicksAsSlugs, cycleInboxChip, inboxQueryForChipSelections, withInboxLeaveOuts } from "./inbox/inbox-filter-params";
import { hasInboxFilterParams, readInboxChipSelections, saveInboxChipSelections, takeInboxPreferences } from "./inbox/inbox-startup";
import { getEmailMessageActionModelV2 } from "./inbox/email-action-model";
import { mailStatusFor } from "@/lib/manual-triage-decision";
type ObjectSurface =
  "people" | "opportunities" | "tasks" | "calendar" | "plans";
type WorkView = "focus" | "projects" | "tasks" | "opportunities" | "calendar";
type KnowledgeView = "notes" | "memory";
type ManagedEmailLinksSummary = {
  links: WorkspaceObjectSourceRef[];
  packets: ReviewPacketSummary[];
};
type ObjectDetailResponse = {
  detail?: WorkspaceObjectDetailContext;
  error?: string;
};
/**
 * The Inbox, or, where a source email is shown beside something else (Today, an Update's source
 * window), only that email. The two share the Inbox's caches and read-state rules but nothing else.
 */
export function InboxRouteSurface({ active = true, readerMessageId, readerMessage }: {
  active?: boolean;
  readerMessageId?: string;
  readerMessage?: InboxMessageListItem;
} = {}) {
  if (readerMessageId) return <EmailReader messageId={readerMessageId} message={readerMessage} />;
  return <InboxListSurface active={active} />;
}
function InboxListSurface({ active = true }: { active?: boolean } = {}) {
  const { emailTools } = useProductTransport();
  const transport = useProductTransport();
  const { mailLabels } = useProductTransport();
  const { mailMessages } = useProductTransport();
  const { mailGmail } = useProductTransport();
  const { email, mailAccounts: mailApi } = useProductTransport();
  const t = useTranslations("route");
  const tProject = useTranslations("projects");
  const tInbox = useTranslations("route.inbox.empty");
  const tQueues = useTranslations("inbox.queues");
  const tInboxFilters = useTranslations("inboxFilters");
  const tWorkflow = useTranslations("inbox.classification.workflows");
  const mailLocale = useLocale();
  const lc = useCallback((en: string, zh: string, ja: string) => localizedCopy(mailLocale, en, zh, ja), [mailLocale]);
  const reconnectGmailLabel = lc("Reconnect Gmail", "重新连接 Gmail", "Gmail を再接続");
  const selectMessageLabel = lc("Select a message", "选择一封邮件", "メールを選択");
  const tSnooze = useTranslations("snooze");
  const tMute = useTranslations("mute");
  const tMailboxViews = useTranslations("mailboxViews");
  const mailChinese = mailLocale === "zh-CN";
  const mailingListLabel = localizedCopy(mailLocale, "Mailing lists", "邮件订阅", "メールリスト");
  const refreshLabel = localizedCopy(mailLocale, "Check for new mail", "收取新邮件", "新着メールを確認");
  const composeLabel = localizedCopy(mailLocale, "Compose", "写邮件", "新規作成");
  const manager = useManagerWorkspace();
  const mailAccounts=useMailAccounts();
  const { signatureForAccount, preferencesForAccount, saveDefaultSignature, replyExcludedEmails } = useAccountDrafting(manager, mailAccounts);

  const hasCanonicalMail=mailAccounts.enabled && mailAccounts.accounts.some(account=>account.status === "connected");
  const mailSetupReady = isMailSetupReady(manager.workspace) || hasCanonicalMail;
  const gmailOAuthConnected = manager.workspace.connectors.some(
    (connector) =>
      connector.kind === "gmail" &&
      connector.status === "connected" &&
      connector.emailAuthMethod === "oauth",
  );
  const refreshEmailSetupState = manager.refreshEmailSetupState;
  const frameworkPathname = usePathname();
  const pathname = useClientPathname(frameworkPathname);
  const searchParams = useClientSearchParams(useNextSearchParams());
  const refineOpen =
    pathname === "/inbox" && searchParams.get("refine") === "filters";
  const { toast } = useOptionalToast();

  const [gmailSyncBusy, setGmailSyncBusy] = useState(false);
  const gmailSync = useMemo(() => ({
    owner: manager.userId, connected: gmailOAuthConnected,
    health: null as GmailSyncHealth | null,
    checkedAt: -Infinity,
    healthRequest: null as Promise<GmailSyncHealth | null> | null,
    inFlight: false,
    retryUntil: 0,
    active: true,
  }), [gmailOAuthConnected, manager.userId]);
  const [gmailHealthSnapshot, setGmailHealthSnapshot] = useState<{
    scope: typeof gmailSync;
    health: GmailSyncHealth | null;
  } | null>(null);
  const gmailSyncHealth = gmailHealthSnapshot?.scope === gmailSync
    ? gmailHealthSnapshot.health
    : null;

  const refreshGmailSyncHealth = useCallback((force = false) => {
    if (gmailSync.healthRequest) return gmailSync.healthRequest;
    if (!force && Date.now() - gmailSync.checkedAt < 60_000) {
      return Promise.resolve(gmailSync.health);
    }
    gmailSync.healthRequest = mailGmail.getGmailSyncHealth().catch(() => null).then((payload) => {
      const previousHealth = gmailSync.health;
      gmailSync.checkedAt = Date.now();
      gmailSync.health = payload?.status ? payload : null;
      if (gmailSync.active && (previousHealth || gmailSync.health)) {
        setGmailHealthSnapshot({ scope: gmailSync, health: gmailSync.health });
      }
      return gmailSync.health;
    }).finally(() => {
      gmailSync.healthRequest = null;
    });
    return gmailSync.healthRequest;
  }, [gmailSync, mailGmail]);

  useEffect(() => {
    if (!active) return;
    gmailSync.active = true;
    void refreshGmailSyncHealth();
    return () => { gmailSync.active = false; };
  }, [active, gmailSync, refreshGmailSyncHealth]);
  const requestedMailbox = searchParams.get("mailbox");
  const legacyMailbox = searchParams.getAll("workflow").find(value => value === "spam" || value === "trash");
  const { mailboxView, outboundView, specialWorkflow, snoozedView, mutedView, composeOpen, setComposeOpen, mailboxSearch, setMailboxSearch, mailboxAccount, setMailboxAccount, mailboxRange, setMailboxRange, mailboxChanged, setMailboxChanged, outboundLeaveRef, mailboxSourceRef } = useInboxMailboxState(requestedMailbox, legacyMailbox);
  const manageCategoriesButtonRef = useRef<HTMLButtonElement>(null);

  const refineReturnHrefRef = useRef("/inbox");
  const messageReturnFocusRef = useRef<HTMLElement | null>(null);
  const shouldRestoreMessageFocusRef = useRef(false);
  const tInboxConversationStatus = (message: InboxMessageListItem) => {
    const reason = needsActionReason(message);
    if (reason?.kind === "reply") return tQueues("steps.replyNeeded");
    if (reason?.kind === "todo") return reason.task ? tQueues("steps.toDoTask", { task: reason.task }) : tQueues("steps.toDo");
    const status = mailStatusFor(message.triage);
    return tQueues(`steps.${status === "waiting" ? "fyi" : status}`);
  };
  // The address is read once, through the same parser the routes use; the controls own the query after that.
  const [urlInboxQuery] = useState(() => readInboxQueryParams(searchParams));
  const [initialFiltersFromUrl] = useState(() =>
    hasInboxFilterParams(searchParams),
  );
  const hydratedChips = useHydrated();
  const initialChips = useMemo(() =>
    !hydratedChips || initialFiltersFromUrl ? undefined : readInboxChipSelections(manager.userId, inboxAccountIds(urlInboxQuery).join(",")),
  [hydratedChips, initialFiltersFromUrl, manager.userId, urlInboxQuery]);
  const [inboxPreferencesReady, setInboxPreferencesReady] = useState(initialFiltersFromUrl || Boolean(initialChips?.categoryDefaultsMigrated));
  const [statusSelection, setStatusSelection] = useState<string[]>(() => visibleInboxSelection(initialChips?.categoryDefaultsMigrated ? initialChips.statuses : [
    ...(searchParams.get("mailView") === "following" ? ["fyi"] :
      searchParams.get("mailView") === "inbox" && !urlInboxQuery.workflows.length ? attentionWorkflows :
      urlInboxQuery.workflows.filter(value => value !== "spam" && value !== "trash")),
    ...searchParams.getAll("excludeWorkflow").filter(value => visibleMailStatuses.some(status => status === value)).map(value => "!" + value),
  ]));
  const [priorityFilter, setPriorityFilter] = useState<
    EmailTriagePriority | "all"
  >(urlInboxQuery.priority);
  const [flagFilter, setFlagFilter] = useState<EmailTriageFlag | "all">(urlInboxQuery.flag);
  const [flaggedOnly, setFlaggedOnly] = useState(urlInboxQuery.flagged);
  const [unreadOnly, setUnreadOnly] = useState(urlInboxQuery.unread);
  const [sortOrder, setSortOrder] = useState<InboxSort>(urlInboxQuery.sort);
  const [categoryFilter, setCategoryFilter] = useState<string[]>(initialChips?.categoryDefaultsMigrated ? initialChips.categories : urlInboxQuery.category);
  const [searchInput, setSearchInput] = useState(urlInboxQuery.q);
  const [searchQuery, setSearchQuery] = useState(urlInboxQuery.q);
  // The plain Inbox leaves out the statuses and categories chosen for that; a pick or a search shows them.
  const inboxLeftOut = useInboxLeftOut();
  const effectiveSelection = useMemo(() => withInboxLeaveOuts(statusSelection, categoryFilter, inboxLeftOut, searchQuery.trim().length > 0),
    [statusSelection, categoryFilter, inboxLeftOut, searchQuery]);
  const mailStatusFilter = useMemo(() => specialWorkflow ? [specialWorkflow] : resolveInboxStatusSelection(effectiveSelection.statuses), [specialWorkflow, effectiveSelection]);
  const queryCategories = useMemo(() => resolveInboxCategorySelection(mailStatusFilter, effectiveSelection.categories), [mailStatusFilter, effectiveSelection]);
  const [selectedInboxMessageId, setSelectedInboxMessageId] = useState<
    string | null
  >(() => searchParams.get("message"));

  const [messageToolbar, setMessageToolbar] = useState<HTMLDivElement | null>(null);
  const [advancedSearchTarget, setAdvancedSearchTarget] = useState<HTMLDivElement | null>(null);
  const [contextPosition, setContextPosition] = useState<{ x: number; y: number; statusOnly?: boolean } | null>(null);
  const [contextBulkToolbar, setContextBulkToolbar] = useState<HTMLDivElement | null>(null);
  const [longPressMessage, setLongPressMessage] =
    useState<InboxMessageListItem | null>(null);
  const [readerActions, setReaderActions] = useState(createReaderActions);
  if (useInputsChanged(manager.userId)) setReaderActions(createReaderActions());
  useEffect(() => {
    readerActions.discardUnlessSelected(selectedInboxMessageId);
  }, [readerActions, selectedInboxMessageId]);
  const [deepLinkedInboxMessage, setDeepLinkedInboxMessage] =
    useState<InboxMessageDetail | null>(null);
  const [bulkSelection, setBulkSelection] = useState<InboxBulkSelection>(
    () => ({ mode: "ids", ids: new Set() }),
  );
  const modifierSelectionStarted = useRef(false);
  const [bulkSelectionAnchorId, setBulkSelectionAnchorId] = useState<
    string | null
  >(null);
  const [emptyingTrash, setEmptyingTrash] = useState(false);
  const mailFolders = useMailFolders();
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [emptyTrashBusy, setEmptyTrashBusy] = useState(false);
  const [emptyTrashError, setEmptyTrashError] = useState<string | null>(null);
  const longPressTriggerRef = useRef<HTMLElement | null>(null);
  const longPressSheetRef = useRef<HTMLElement | null>(null);
  const mailAccountFilterKey = inboxAccountIds(readInboxQueryParams(searchParams)).join(",");
  const mailAccountFilter = useMemo(() => mailAccountFilterKey ? mailAccountFilterKey.split(",") : [], [mailAccountFilterKey]);
  const readChipSelections = (accountKey: string) => readInboxChipSelections(manager.userId, accountKey);
  function updateChipSelections(statuses: string[], categories: string[], accountKey = mailAccountFilterKey) {
    setStatusSelection(visibleInboxSelection(statuses));
    setCategoryFilter(categories);
    saveInboxChipSelections(manager.userId, accountKey, statuses, categories);
  }
  // "Only this": one category by itself; Back restores the picks from before it.
  // The picks Back restores belong to the account scope they were made in; another scope drops them.
  // The scope is the signed-in user and the account filter together.
  const onlyViewScope = `${manager.userId}|${mailAccountFilterKey}`;
  const storedOnlyView = useInboxOnlyView();
  const onlyView = storedOnlyView?.accountKey === onlyViewScope ? storedOnlyView : null;
  useEffect(() => {
    if (storedOnlyView && storedOnlyView.accountKey !== onlyViewScope) setInboxOnlyView(null);
  }, [storedOnlyView, onlyViewScope]);
  const showOnlyCategory = (category: string, before: { statuses: string[]; categories: string[] }) => {
    // Switching from one "only this" to another keeps the picks from before the first.
    const current = getInboxOnlyView();
    const kept = current?.accountKey === onlyViewScope ? current.before : null;
    setInboxOnlyView({ category, before: kept ?? before, accountKey: onlyViewScope });
    updateChipSelections([], [category]);
  };
  const onlyViewAccountKey = useRef(onlyViewScope);
  onlyViewAccountKey.current = onlyViewScope;
  const backFromOnlyCategory = useCallback(() => {
    const view = getInboxOnlyView();
    if (!view) return;
    setInboxOnlyView(null);
    if (view.accountKey === onlyViewAccountKey.current) updateChipSelectionsRef.current(view.before.statuses, view.before.categories);
  }, []);
  const mailboxSwitchRevision = useRef(0);
  const showReceivingAccount = mailAccounts.accounts.length > 1 && mailAccountFilter.length !== 1;
  // "Search all of <address>": runs only on click, under the local search results.
  const wholeMailboxSearch = useMailboxSearch(searchQuery.trim(), (accountId, query) => mailApi.search(accountId, query),
    () => announceChange("emailConversation"));
  // A folder view lists mail already here; searching the whole mailbox only applies to typed searches.
  const mailboxSearchTargets = searchQuery.trim() && !searchFolderId(searchQuery) && !snoozedView && !mutedView && mailAccounts.enabled
    ? mailboxSearchAccounts(mailAccounts.accounts, mailAccountFilter) : [];
  const initialInboxQuery: InboxQuery = {
    ...inboxAccountScope(mailAccountFilter),
    // The Snoozed and Muted views list their conversations from every Inbox section, Archived included.
    workflows: snoozedView || mutedView ? regularMailStatuses : mailStatusFilter,
    conversations: true,
    includeOutgoing: true,
    category: snoozedView || mutedView ? [] : queryCategories,
    ...(snoozedView ? { snoozed: true } : {}),
    ...(mutedView ? { muted: true } : {}),
    flag: flagFilter,
    flagged: flaggedOnly,
    unread: unreadOnly,
    priority: priorityFilter,
    q: searchQuery,
    sort: sortOrder,
  };

  const [inboxRealtimeConnected, setInboxRealtimeConnected] = useState(false);
  const [pendingCategoryPinIds, setPendingCategoryPinIds] = useState<
    Set<string>
  >(() => new Set());
  const [categoryLabels, setCategoryLabels] = useState<EmailLabelWithCounts[]>(
    () => getCachedInboxLabels(manager.userId) ?? [],
  );
  // A category picked by its id (from an address) is kept as its slug, like every other pick.
  const normalizedPicks = categoryPicksAsSlugs(categoryFilter, categoryLabels);
  if (normalizedPicks !== categoryFilter) setCategoryFilter(normalizedPicks);
  const inboxMessageListRef = useRef<HTMLDivElement | null>(null);
  const inboxLayoutSnapshotRef = useRef<Map<string, DOMRect> | null>(null);
  const loadCategoriesRef = useRef<() => void>(() => undefined);
  const activeInboxQuery = useMemo<InboxQuery>(
    () => ({
      ...inboxAccountScope(mailAccountFilter),
      workflows: snoozedView || mutedView ? regularMailStatuses : mailStatusFilter,
      includeOutgoing: true,
      conversations: true,
      category: snoozedView || mutedView ? [] : queryCategories,
      ...(snoozedView ? { snoozed: true } : {}),
      ...(mutedView ? { muted: true } : {}),
      flag: flagFilter,
      flagged: flaggedOnly,
      unread: unreadOnly,
      priority: priorityFilter,
      q: searchQuery,
      sort: sortOrder,
    }),
    [
      mailAccountFilter,
      mailStatusFilter,
      queryCategories,
      flagFilter,
      flaggedOnly,
      unreadOnly,
      priorityFilter,
      searchQuery,
      sortOrder,
      snoozedView,
      mutedView,
    ],
  );
  // Search starts from what the user picked: the Inbox's own leave-outs ("!slug" for hidden
  // categories) would otherwise become explicit filters in a search, and in a saved search.
  const searchToolsQuery = useMemo<InboxQuery>(() => {
    const picked = new Set(categoryFilter);
    const generated = new Set(effectiveSelection.categories.filter(value => !picked.has(value)));
    return generated.size ? { ...activeInboxQuery, category: activeInboxQuery.category.filter(value => !generated.has(value)) } : activeInboxQuery;
  }, [activeInboxQuery, categoryFilter, effectiveSelection]);
  const activeInboxQueryKey = inboxCacheKey(activeInboxQuery);
  const onInboxRowsLoaded = useCallback(() => loadCategoriesRef.current(), []);
  const {
    inboxPage, inboxPageRef, inboxFirstLoadComplete, inboxPageHasRemoteData,
    inboxLoading, inboxLoadingMore, inboxLoadMoreError, inboxError, inboxCountError,
    inboxLiveUpdateNotice, setInboxLiveUpdateNotice,
    inboxPageStore, readState, activeInboxQueryRef, displayedInboxPage, inboxQueryReady,
    displayedInboxUnreadCounts, displayedInboxCounts, loadInbox, loadInboxRef, loadMoreInbox, prefetchInboxPage,
    clearInboxCache, acceptStartupPage, refreshNavigationCounts, foregroundLoading,
    noteExternalMessageChange,
    retryInbox, inboxStore, pendingPinMessageIds, bulkActionBusy,
  } = useInboxProjection({
    userId: manager.userId, active, readerMessageId: null, inboxPreferencesReady, mailSetupReady,
    initialInboxQuery, activeInboxQuery, emailMessages: manager.workspace.emailMessages,
    onRowsLoaded: onInboxRowsLoaded, toast,
  });

  useEffect(() => {
    if (!inboxLiveUpdateNotice) return undefined;
    const timeout = window.setTimeout(
      () => setInboxLiveUpdateNotice(false),
      5000,
    );
    return () => window.clearTimeout(timeout);
  }, [inboxLiveUpdateNotice, setInboxLiveUpdateNotice]);

  useLayoutEffect(() => {
    const before = inboxLayoutSnapshotRef.current;
    if (!before) return;
    inboxLayoutSnapshotRef.current = null;
    const list = inboxMessageListRef.current;
    if (!list) return;

    const finishers: number[] = [];
    for (const element of list.querySelectorAll<HTMLElement>(
      "[data-inbox-layout-key]",
    )) {
      const key = element.dataset.inboxLayoutKey;
      if (!key) continue;
      const previous = before.get(key);
      if (!previous) {
        if (element.dataset.inboxGroupHeader === "true") {
          element.classList.add("om-inbox-group-header-enter");
          finishers.push(
            window.setTimeout(
              () => element.classList.remove("om-inbox-group-header-enter"),
              190,
            ),
          );
        }
        continue;
      }
      const next = element.getBoundingClientRect();
      const deltaX = previous.left - next.left;
      const deltaY = previous.top - next.top;
      if (Math.abs(deltaX) < 1 && Math.abs(deltaY) < 1) continue;
      element.style.transform = `translate(${deltaX}px, ${deltaY}px)`;
      void element.offsetHeight;
      element.classList.add("om-inbox-layout-flip");
      const requestFrame =
        window.requestAnimationFrame ??
        ((callback: FrameRequestCallback) =>
          window.setTimeout(() => callback(performance.now()), 0));
      const frame = requestFrame(() => {
        element.style.transform = "";
      });
      finishers.push(frame);
      finishers.push(
        window.setTimeout(
          () => element.classList.remove("om-inbox-layout-flip"),
          210,
        ),
      );
    }
  }, [displayedInboxPage]);

  function captureInboxListLayout() {
    const list = inboxMessageListRef.current;
    if (
      !list ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const snapshot = new Map<string, DOMRect>();
    for (const element of list.querySelectorAll<HTMLElement>(
      "[data-inbox-layout-key]",
    )) {
      const key = element.dataset.inboxLayoutKey;
      if (key) snapshot.set(key, element.getBoundingClientRect());
    }
    inboxLayoutSnapshotRef.current = snapshot;
  }

  const setParams = useCallback(
    (
      updates: Record<string, string | string[] | null>,
      options: { replace?: boolean; state?: unknown } = {},
    ) => {
      if (pathname !== "/inbox" || window.location.pathname !== "/inbox") return;
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(updates)) {
        if (Array.isArray(value)) {
          const existing = next.getAll(key);
          const desired = Array.from(
            new Set(value.filter((entry) => Boolean(entry))),
          );
          const same =
            existing.length === desired.length &&
            existing.every((entry, index) => entry === desired[index]);
          if (!same) {
            next.delete(key);
            for (const entry of desired) next.append(key, entry);
          }
        } else if (value === null || value === "all" || value === "") {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      const ordered = new URLSearchParams();
      const canonicalKeys = [
        "workflow",
        "excludeWorkflow",
        "mailView",
        "category",
        "priority",
        "flag",
        "flagged",
        "unread",
        "q",
        "sort",
        "refine",
        "categoryPicker",
      ];
      for (const key of canonicalKeys) {
        for (const value of next.getAll(key)) ordered.append(key, value);
      }
      next.forEach((value, key) => {
        if (!canonicalKeys.includes(key)) ordered.append(key, value);
      });
      const query = ordered.toString();
      const href = query ? `${pathname}?${query}` : pathname;
      if (options.state !== undefined) {
        navigateClient(href, {
          replace: options.replace,
          state: options.state,
        });
        return;
      }
      navigateClient(href, {
        preserveState: true,
        replace: options.replace ?? true,
      });
    },
    [pathname],
  );

  const inboxMessageReturnHref = useCallback(() => {
    const parentParams = new URLSearchParams(searchParams.toString());
    parentParams.delete("message");
    const query = parentParams.toString();
    return query ? `${pathname}?${query}` : pathname;
  }, [pathname, searchParams]);

  const openInboxRefine = useCallback(() => {
    if (pathname !== "/inbox") return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("categoryPicker");
    next.set("refine", "filters");
    const returnParams = new URLSearchParams(next);
    returnParams.delete("refine");
    refineReturnHrefRef.current =
      returnParams.size > 0
        ? `${pathname}?${returnParams.toString()}`
        : pathname;
    navigateClient(`${pathname}?${next.toString()}`, {
      state: { albarqueOverlay: "inbox-refine" },
    });
  }, [pathname, searchParams]);

  const closeInboxRefine = useCallback(() => {
    if (pathname !== "/inbox") return;
    const next = new URLSearchParams(searchParams.toString());
    next.delete("refine");
    const query = next.toString();
    const returnHref = query ? `${pathname}?${query}` : pathname;
    refineReturnHrefRef.current = returnHref;
    // Explicit dismissal must not depend on asynchronous history traversal.
    navigateClient(returnHref, { replace: true, state: null });
  }, [pathname, searchParams]);

  useEffect(() => {
    if (!refineOpen || !pathname) return undefined;
    const returnParams = new URLSearchParams(searchParams.toString());
    returnParams.delete("refine");
    refineReturnHrefRef.current =
      returnParams.size > 0
        ? `${pathname}?${returnParams.toString()}`
        : pathname;

    const preserveInboxOnBack = () => {
      const current = new URL(window.location.href);
      if (
        current.pathname === "/inbox" &&
        current.searchParams.get("refine") === "filters"
      )
        return;
      navigateClient(refineReturnHrefRef.current, {
        replace: true,
        state: null,
      });
    };
    window.addEventListener("popstate", preserveInboxOnBack);
    return () => window.removeEventListener("popstate", preserveInboxOnBack);
  }, [pathname, refineOpen, searchParams]);


  const loadCategories = useCallback(async () => {
    if (!active) return;
    await refreshCategoryLabels(transport, manager.userId, readState, setCategoryLabels);
  }, [active, manager.userId, readState, transport]);

  const refreshCategoryCounts = useCallback(() => {
    clearCachedInboxLabels(manager.userId);
    void loadCategories();
  }, [loadCategories, manager.userId]);

  const toggleCategoryPin = useCallback(
    async (label: EmailLabelWithCounts) => {
      if (pendingCategoryPinIds.has(label.id)) return;
      const nextPinned = !label.isPinned;
      const previousLabels = categoryLabels;
      const optimisticLabels = previousLabels.map((candidate) =>
        candidate.id === label.id
          ? { ...candidate, isPinned: nextPinned }
          : candidate,
      );
      setCategoryLabels(optimisticLabels);
      setCachedInboxLabels(manager.userId, optimisticLabels);
      setPendingCategoryPinIds((current) => new Set(current).add(label.id));
      try {
        const payload = await mailLabels.patchEmailLabel(
          label.id,
          { isPinned: nextPinned },
          lc("Could not update the category filter bar.", "无法更新分类筛选栏。", "カテゴリのフィルターバーを更新できませんでした。"),
        );
        if (!payload.label)
          throw new Error(lc("Could not update the category filter bar.", "无法更新分类筛选栏。", "カテゴリのフィルターバーを更新できませんでした。"));
        setCategoryLabels((current) => {
          const confirmed = current.map((candidate) =>
            candidate.id === label.id
              ? { ...candidate, ...payload.label, counts: candidate.counts }
              : candidate,
          );
          setCachedInboxLabels(manager.userId, confirmed);
          return confirmed;
        });
      } catch (error) {
        setCategoryLabels(previousLabels);
        setCachedInboxLabels(manager.userId, previousLabels);
        toast({
          tone: "error",
          body: error instanceof Error ? error.message : String(error),
          durationMs: 6000,
        });
      } finally {
        setPendingCategoryPinIds((current) => {
          const next = new Set(current);
          next.delete(label.id);
          return next;
        });
      }
    },
    [categoryLabels, manager.userId, pendingCategoryPinIds, toast, mailLabels, lc],
  );

  useEffect(() => {
    loadCategoriesRef.current = () => {
      void loadCategories();
    };
  }, [loadCategories]);

  useEffect(() => {
    if (active && inboxPreferencesReady) loadInboxRef.current();
  }, [active, activeInboxQueryKey, inboxPreferencesReady, loadInboxRef, manager.userId]);

  async function triggerGmailSyncNow() {
    if (gmailSyncBusy) return;
    setGmailSyncBusy(true);
    try {
      const { ok, payload } = await mailGmail.requestGmailSync({ force: true });
      if (!ok) {
        toast({
          tone: "error",
          title: lc("Gmail sync failed", "Gmail 同步失败", "Gmail の同期に失敗しました"),
          body:
            (payload?.error && (mailLocale === "en" || payload.error !== "Gmail sync failed.") ? payload.error : undefined) ??
            lc("Albarque could not sync Gmail. Try reconnecting Gmail in Settings.", "Albarque 无法同步 Gmail。请在设置中重新连接 Gmail。", "Albarque は Gmail を同期できませんでした。設定で Gmail を再接続してください。"),
        });
        return;
      }
      if (payload?.retryAt) {
        toast({
          tone: "info",
          title: lc("Gmail sync is waiting to retry", "Gmail 同步正在等待重试", "Gmail の同期は再試行を待っています"),
          body: lc("Albarque will retry once Gmail sync is available again.", "Gmail 同步恢复可用后，Albarque 会重试。", "Gmail の同期が再び使えるようになったら、Albarque が再試行します。"),
        });
        return;
      }
      if (payload?.busy) {
        toast({
          tone: "info",
          title: lc("Gmail sync already running", "Gmail 同步已在进行中", "Gmail の同期はすでに実行中です"),
          body: lc("New mail will appear as soon as the current sync finishes.", "当前同步完成后，新邮件就会出现。", "現在の同期が終わると新着メールが表示されます。"),
        });
        return;
      }
      if (payload?.reason === "reauth_required") {
        toast({
          tone: "warning",
          title: reconnectGmailLabel,
          body: lc("Gmail needs permission again before Albarque can read new mail.", "Gmail 需要重新授权，Albarque 才能读取新邮件。", "Albarque が新着メールを読むには、Gmail の権限をもう一度許可する必要があります。"),
        });
        return;
      }
      if (payload?.reason === "no_route") {
        toast({
          tone: "error",
          title: lc("Gmail Inbox is not ready", "Gmail 收件箱尚未就绪", "Gmail の受信トレイはまだ準備できていません"),
          body: lc("Gmail is connected, but Albarque has no Inbox route for this workspace yet.", "Gmail 已连接，但 Albarque 还没有为这个工作区设置收件箱路由。", "Gmail は接続済みですが、このワークスペースの受信トレイ経路がまだありません。"),
        });
        return;
      }
      if (payload?.reason === "no_credential") {
        toast({
          tone: "warning",
          title: reconnectGmailLabel,
          body: lc("Connect Gmail in Settings before syncing mail.", "同步邮件前，请先在设置中连接 Gmail。", "メールを同期する前に、設定で Gmail を接続してください。"),
        });
        return;
      }
      if ((payload?.imported ?? 0) > 0) {
        void loadInboxRef.current();
      }
      if (payload?.reconciliation?.status === "in_progress") {
        toast({
          tone: "info",
          title: lc("Gmail rescan in progress", "Gmail 正在重新扫描", "Gmail を再スキャン中"),
          body: lc(`Imported ${payload.imported ?? 0} messages. Albarque will continue the 30-day rescan automatically.`, `已导入 ${payload.imported ?? 0} 封邮件。Albarque 会自动继续 30 天的重新扫描。`, `${payload.imported ?? 0} 件のメールを取り込みました。Albarque が 30 日分の再スキャンを自動で続けます。`),
        });
      } else if (payload?.reconciliation?.status === "complete") {
        toast({
          tone: "success",
          title: lc("Gmail rescan complete", "Gmail 重新扫描完成", "Gmail の再スキャンが完了しました"),
          body: lc(`Imported ${payload.imported ?? 0} messages from the final batch.`, `从最后一批导入了 ${payload.imported ?? 0} 封邮件。`, `最後のバッチから ${payload.imported ?? 0} 件のメールを取り込みました。`),
        });
      } else {
        toast({
          tone: "success",
          title: lc("Gmail synced", "Gmail 已同步", "Gmail を同期しました"),
          body: lc(`Imported ${payload?.imported ?? 0} new messages.`, `已导入 ${payload?.imported ?? 0} 封新邮件。`, `${payload?.imported ?? 0} 件の新着メールを取り込みました。`),
        });
      }
    } catch {
      toast({
        tone: "error",
        title: lc("Gmail sync failed", "Gmail 同步失败", "Gmail の同期に失敗しました"),
        body: lc("Albarque could not reach Gmail. Try again or reconnect Gmail in Settings.", "Albarque 无法连接 Gmail。请重试，或在设置中重新连接 Gmail。", "Albarque は Gmail に接続できませんでした。もう一度試すか、設定で Gmail を再接続してください。"),
      });
    } finally {
      setGmailSyncBusy(false);
      void refreshGmailSyncHealth(true);
    }
  }

  async function emptyTrash() {
    if (trashCount === 0) {
      setEmptyingTrash(false);
      return;
    }
    setEmptyTrashBusy(true);
    setEmptyTrashError(null);
    try {
      await mailMessages.deleteMessagesForever({ emptyTrash: true }, tMailboxViews("emptyTrashFailed"));
      setEmptyingTrash(false);
      setEmptyTrashBusy(false);
      clearInboxCache();
      void loadInboxRef.current();
    } catch (error) {
      setEmptyTrashError(
        error instanceof Error ? error.message : String(error),
      );
      setEmptyTrashBusy(false);
    }
  }

  useEffect(() => {
    const refresh = () => { clearInboxCache(); loadInboxRef.current({ background: true }); };
    return onChange("followUps", refresh);
  }, [clearInboxCache, loadInboxRef]);
  const [mailRefreshing, setMailRefreshing] = useState(false);
  /** Asks every account for new mail now; the list reloads as it arrives and once more after a short wait. */
  const refreshMailNow = useCallback(async () => {
    setMailRefreshing(true);
    try {
      await requestMailRefresh();
      void refreshMailFolders();
      await new Promise(resolve => setTimeout(resolve, 4000));
      clearInboxCache();
      loadInboxRef.current({ background: true });
    } finally {
      setMailRefreshing(false);
    }
  }, [clearInboxCache, loadInboxRef]);
  const syncGmailInboxInBackground = useCallback(async () => {
    if (!gmailOAuthConnected || gmailSync.inFlight) return 0;
    gmailSync.inFlight = true;
    try {
      const health = await refreshGmailSyncHealth();
      if (!gmailSync.active || document.visibilityState !== "visible") return 0;
      if (health?.preferPush || health?.status === "not_connected" || health?.status === "reauth_required") return 0;
      const retryAt = health?.retryAt ? Date.parse(health.retryAt) : NaN;
      if (Number.isFinite(retryAt)) gmailSync.retryUntil = Math.max(gmailSync.retryUntil, retryAt);
      if (Date.now() < gmailSync.retryUntil) return 0;

      const { ok, payload } = await mailGmail.requestGmailSync();
      const serverRetryAt = payload?.retryAt ? Date.parse(payload.retryAt) : NaN;
      if (Number.isFinite(serverRetryAt)) {
        gmailSync.retryUntil = serverRetryAt;
      } else if (payload?.retryAfterMs && payload.retryAfterMs > 0) {
        gmailSync.retryUntil = Date.now() + payload.retryAfterMs;
      }
      if (!ok || (payload?.errors ?? 0) > 0 || payload?.retryAt) {
        await refreshGmailSyncHealth(true);
      }
      return payload?.imported ?? 0;
    } catch {
      // Keep the Inbox usable if the health read or sync is temporarily unavailable.
      return 0;
    } finally {
      gmailSync.inFlight = false;
    }
  }, [gmailOAuthConnected, gmailSync, refreshGmailSyncHealth, mailGmail]);

  const refreshInboxInBackground = useCallback(async (passive = false) => {
    if (!active || document.visibilityState === "hidden") return;
    const imported = await syncGmailInboxInBackground();
    if (!gmailSync.active) return;
    loadInboxRef.current({ background: true, passive: passive && imported === 0 });
    clearCachedInboxLabels(manager.userId);
    loadCategoriesRef.current?.();
  }, [active, gmailSync, loadInboxRef, manager.userId, syncGmailInboxInBackground]);

  useEffect(() => {
    if (!active || !gmailOAuthConnected || document.visibilityState !== "visible") return;
    void syncGmailInboxInBackground().then((imported) => {
      if (imported > 0 && gmailSync.active) loadInboxRef.current({ background: true });
    });
  }, [active, gmailOAuthConnected, gmailSync, loadInboxRef, syncGmailInboxInBackground]);

  useEffect(() => {
    if (active) void loadCategories();
  }, [active, loadCategories]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!inboxPreferencesReady) return;
    setParams({
      workflow: legacyMailbox && !requestedMailbox ? [legacyMailbox] : statusSelection.filter(value => !value.startsWith("!")),
      excludeWorkflow: statusSelection.filter(value => value.startsWith("!")).map(value => value.slice(1)),
      mailView: null,
      view: null,
      action: null,
      priority: priorityFilter,
      flag: flagFilter,
      flagged: flaggedOnly ? "true" : null,
      unread: unreadOnly ? "true" : null,
      category: categoryFilter,
      q: searchQuery,
      sort: sortOrder === "newest" ? null : sortOrder,
      label: null,
    });
  }, [
    inboxPreferencesReady,
    legacyMailbox,
    requestedMailbox,
    statusSelection,
    priorityFilter,
    flagFilter,
    flaggedOnly,
    unreadOnly,
    categoryFilter,
    searchQuery,
    sortOrder,
    setParams,
  ]);

  if (useInputsChanged(initialChips, manager.userId) && !initialFiltersFromUrl) {
    setStatusSelection(initialChips?.categoryDefaultsMigrated ? visibleInboxSelection(initialChips.statuses) : []);
    setCategoryFilter(initialChips?.categoryDefaultsMigrated ? initialChips.categories : []);
    setInboxPreferencesReady(Boolean(initialChips?.categoryDefaultsMigrated));
  }
  useEffect(() => {
    if (initialFiltersFromUrl) return;
    const saved = readChipSelections(mailAccountFilterKey);
    if (saved?.categoryDefaultsMigrated) return;
    let cancelled = false;
    const preferences = !saved && !mailAccountFilterKey ? takeInboxPreferences(transport, manager.userId) : undefined;
    const loadCategorySettings = () => loadInboxCategorySettings(transport, manager.userId).catch(() => null);
    const categorySettings = preferences?.includesFirstPage ? undefined : loadCategorySettings();
    void Promise.resolve(preferences?.result)
      .then(async startup => {
        if (cancelled) return;
        const migratedCategories = !saved && !categoryFilter.length ? startup?.migratedCategories : undefined;
        const labels = migratedCategories ? null : await (categorySettings ?? loadCategorySettings());
        if (cancelled || readChipSelections(mailAccountFilterKey)?.categoryDefaultsMigrated) return;
        const persisted = splitLegacyStatusTokens(startup?.filters ?? []);
        const statuses = saved?.statuses ?? (statusSelection.length ? statusSelection : persisted.statuses);
        const existingCategories = saved?.categories ?? (categoryFilter.length ? categoryFilter : persisted.categories);
        const categories = migratedCategories ?? (labels ? importLegacyInboxExclusions(existingCategories, labels) : existingCategories);
        if (migratedCategories || labels) saveInboxChipSelections(manager.userId, mailAccountFilterKey, statuses, categories);
        const workflows = resolveInboxStatusSelection(statuses);
        acceptStartupPage({
          ...activeInboxQueryRef.current,
          workflows,
          category: resolveInboxCategorySelection(workflows, categories),
        }, startup?.firstPage);
        setStatusSelection(visibleInboxSelection(statuses));
        setCategoryFilter(categories);
      })
      .finally(() => {
        if (!cancelled) setInboxPreferencesReady(true);
      });
    return () => { cancelled = true; preferences?.cancel(); };
  // The account picker restores selections when changing account scope.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFiltersFromUrl, manager.userId]);

  if (useInputsChanged(activeInboxQuery)) {
    setBulkSelection({ mode: "ids", ids: new Set() });
    setBulkSelectionAnchorId(null);
  }

  useInboxRealtime(manager.userId, true, {
    ignoreMessage: messageId => inboxStore.ignoresRealtimeEvent(messageId),
    invalidate: messageChanged => {
      if (!active) return;
      clearInboxCache(); loadCategoriesRef.current();
      if (messageChanged) noteExternalMessageChange();
    },
    refresh: () => {
      if (active) void loadInboxRef.current({ background: true });
      else void refreshNavigationCounts().catch(() => undefined);
    },
    connectionChanged: setInboxRealtimeConnected,
    // The fallback visibility handler below already refreshes on return.
    refreshOnVisibility: false,
  });

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    // Realtime handles normal updates. Retain the short Inbox fallback when
    // Realtime is down or Gmail needs browser-assisted recovery.
    const gmailNeedsFallback = gmailOAuthConnected && !gmailSyncHealth?.preferPush;
    const pollMs = gmailNeedsFallback || !inboxRealtimeConnected ? 15_000 : 60_000;
    const idlePollMs = gmailNeedsFallback || !inboxRealtimeConnected ? pollMs : 120_000;
    let stopPolling: (() => void) | undefined;
    const tick = (passive = true) => {
      if (document.visibilityState === "hidden") return;
      if (active) void refreshInboxInBackground(passive);
      else void refreshNavigationCounts().catch(() => undefined);
    };
    const arm = () => {
      stopPolling?.();
      stopPolling = startVisiblePolling(pollMs, idlePollMs, tick, () => tick(false));
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        tick(false);
        arm();
      } else {
        stopPolling?.();
        stopPolling = undefined;
      }
    };
    if (document.visibilityState === "visible") arm();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      stopPolling?.();
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [active, gmailOAuthConnected, gmailSyncHealth?.preferPush, inboxRealtimeConnected, manager.userId, refreshInboxInBackground, refreshNavigationCounts]);

  const visibleMessages = displayedInboxPage?.messages ?? [];
  function handleInboxDeliverySelection(id: string, event: ReactMouseEvent) {
    const copy = visibleMessages.find(message => message.id === id);
    if (copy) handleInboxMessageSelection(copy, event);
    else {
      setSelectedInboxMessageId(id);
      setParams({ message: id });
    }
  }
  function inboxMarkerSource(message: InboxMessageListItem, command: EmailMessageCommand) {
    if (command !== "unpin") return message;
    return visibleMessages.find(copy => copy.isPinned &&
      (copy.id === message.id || message.deliveryCopies?.some(delivery => delivery.id === copy.id))) ?? message;
  }
  const groupedVisibleMessages = useMemo(() => groupEmailDeliveries(displayedInboxPage?.messages ?? []), [displayedInboxPage?.messages]);
  const pinnedMessages = groupedVisibleMessages.filter(
    (message) => message.isPinned === true,
  );
  const unpinnedMessages = groupedVisibleMessages.filter(
    (message) => message.isPinned !== true,
  );
  const effectiveMailStatuses = mailStatusFilter;
  const matchingMessageCount = displayedInboxPage
    ? effectiveMailStatuses.reduce(
        (total, workflow) => total + displayedInboxPage.counts[workflow],
        0,
      )
    : visibleMessages.length;
  const trashCount = displayedInboxPage?.counts.trash ?? 0;
  const selectedBulkCount =
    bulkSelection.mode === "query"
      ? Math.max(0, matchingMessageCount - bulkSelection.excludedIds.size)
      : bulkSelection.ids.size;
  const isBulkMessageSelected = (messageId: string) => bulkSelectionIncludes(bulkSelection, messageId);
  // On desktop the mail status and category list sits in the sidebar under Inbox.
  const sidebarInboxSlot = useSidebarInboxSlot();
  const sidebarFolders = active && mailboxView === "inbox" ? sidebarInboxSlot : null;
  const claimsSidebar = Boolean(sidebarFolders);
  useEffect(() => {
    setSidebarInboxClaimed(claimsSidebar);
    return () => setSidebarInboxClaimed(false);
  }, [claimsSidebar]);
  // The sidebar marks the mailbox shown here (Sent, Trash…) and hands picks back to it.
  const shownMailbox = active && requestedMailbox !== "compose" ? mailboxView : null;
  useEffect(() => {
    setSidebarMailbox(shownMailbox === "inbox" ? null : shownMailbox);
    return () => setSidebarMailbox(null);
  }, [shownMailbox]);
  const changeMailboxRef = useRef<(view: InboxMailbox) => Promise<void>>(async () => undefined);
  useEffect(() => active ? onInboxMailboxRequest(view => {
    if (view in inboxMailboxLabels) void changeMailboxRef.current(view as InboxMailbox);
  }) : undefined, [active]);
  // A status or category picked in the sidebar from another page or mailbox opens the Inbox on it.
  const updateChipSelectionsRef = useRef(updateChipSelections);
  updateChipSelectionsRef.current = updateChipSelections;
  useEffect(() => onInboxSelectionRequest(({ statuses, categories, q }) => {
    updateChipSelectionsRef.current(statuses, categories);
    if (q !== undefined) {
      setSearchInput(q);
      setSearchQuery(q);
    }
  }), []);
  /** Lists one of the mailbox's own folders or labels, across every mail status; null goes back. */
  const openProviderFolder = (folderId: string | null) => {
    if (folderId) updateChipSelections([], []);
    const q = folderId ? folderSearchQuery(folderId) : "";
    setSearchInput(q);
    setSearchQuery(q);
  };
  /** A dragged row carries the whole selection when it is part of it, otherwise only itself. */
  const startMessageDrag = (message: InboxMessageListItem, event: React.DragEvent<HTMLElement>) => {
    const ids = isBulkMessageSelected(message.id) && bulkSelection.mode === "ids" && bulkSelection.ids.size > 0
      ? Array.from(bulkSelection.ids) : [message.id];
    event.dataTransfer.setData(INBOX_MESSAGE_DRAG_TYPE, JSON.stringify(ids));
    event.dataTransfer.effectAllowed = "copyMove";
  };
  function openCategoryManager(returnFocusTarget: HTMLButtonElement, manageCategory?: string) {
    manageCategoriesButtonRef.current = returnFocusTarget;
    const next = new URLSearchParams(searchParams.toString());
    next.set("manage", "categories");
    next.delete("refine");
    next.delete("categoryPicker");
    next.delete("manageCategory");
    next.delete("manageRule");
    next.delete("manageView");
    next.delete("ruleMatch");
    next.delete("ruleValue");
    if (manageCategory) next.set("manageCategory", manageCategory);
    navigateClient(`${pathname}?${next.toString()}`, {
      replace: refineOpen,
      state: null,
    });
  }
  const moveDroppedMessagesToFolder = async (folder: MailFolderSummary, messageIds: string[]) => {
    const outcome = await moveMessagesToFolder(folder.id, messageIds.slice(0, 200));
    if (!outcome.ok) {
      toast({ tone: "error", body: outcome.error ?? tInboxFilters("moveFailed"), durationMs: 6000 });
      return;
    }
    toast({ tone: "success", body: tInboxFilters("movedToFolder", { count: outcome.value.moved, name: folder.name }), durationMs: 4000 });
    clearInboxCache();
    void loadInbox({ background: true });
  };
  const addDroppedMessagesToCategory = async (label: EmailLabelWithCounts, messageIds: string[]) => {
    try {
      const result = await mailMessages.runBulkMessageAction({ action: "add_category", messageIds: messageIds.slice(0, 100), labelId: label.id });
      const updated = result.updatedCount ?? result.updated?.length ?? 0;
      toast({ tone: result.errors?.length ? "warning" : "success", body: tInboxFilters("addedToCategory", { count: updated, name: label.name }), durationMs: 4000 });
      clearInboxCache();
      void loadInbox({ background: true });
      refreshCategoryCounts();
    } catch (error) {
      toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 });
    }
  };
  // Bulk Mute: offered when every selected row can be muted; Unmute when every one is already muted.
  const bulkSelectedMessages = bulkSelection.mode === "ids"
    ? visibleMessages.filter(message => bulkSelection.ids.has(message.id))
    : [];
  const bulkMuteAction = bulkSelection.mode === "ids" && bulkSelectedMessages.length > 0 && bulkSelectedMessages.length === bulkSelection.ids.size &&
    bulkSelectedMessages.every(canToggleInboxMute)
    ? bulkSelectedMessages.every(message => message.mutedAt) ? "unmute" as const : "mute" as const
    : undefined;
  // Move to folder: the selection must sit in one account that has folders or labels.
  const bulkFolderAccount = bulkSelectedMessages.length > 0 && bulkSelection.mode === "ids" && bulkSelectedMessages.length === bulkSelection.ids.size &&
    moveTargets(mailFolders, bulkSelectedMessages.map(message => message.accountId)).length > 0
    ? bulkSelectedMessages[0].accountId : undefined;
  const selectedMessageId = selectedInboxMessageId;
  const visibleSelectedMessage =
    visibleMessages.find((message) => message.id === selectedMessageId) ?? null;
  const explicitlySelectedMessage =
    visibleSelectedMessage ??
    (deepLinkedInboxMessage?.id === selectedMessageId
      ? deepLinkedInboxMessage
      : null);
  const selectedMessage =
    explicitlySelectedMessage ?? (mailboxChanged ? null : visibleMessages[0]) ?? null;
  const compactMessageOpen = Boolean(
    selectedMessageId && explicitlySelectedMessage,
  );
  const longPressActionModel = longPressMessage
    ? getEmailMessageActionModelV2(
        longPressMessage,
        getMessageTriage(longPressMessage),
        mailLocale,
      )
    : null;
  const longPressForwardAction = longPressActionModel?.supportActions.find(
    (action) => action.kind === "forward",
  );
  // Reply all is offered only when someone besides the sender and the owner's own addresses is on the email.
  const longPressReplyAllAvailable = Boolean(
    longPressMessage &&
    longPressActionModel?.replyActions.some((action) => action.kind === "manual_reply") &&
    (() => {
      const excluded = new Set(
        [longPressMessage.fromEmail, ...replyExcludedEmails, ...(longPressMessage.bcc ?? [])]
          .map((email) => (email ?? "").trim().toLowerCase())
          .filter(Boolean),
      );
      return toComposeRecipients([...(longPressMessage.recipients ?? []), ...(longPressMessage.cc ?? [])])
        .some((recipient) => !excluded.has(recipient.email));
    })(),
  );
  const longPressMoreAvailable = Boolean(
    longPressActionModel?.detailsAction ||
    longPressActionModel?.dangerActions.length,
  );
  useLayoutEffect(() => {
    const menu = longPressSheetRef.current;
    if (!menu || !contextPosition) return;
    const positionMenu = () => {
      const edge = 8;
      const { width, height } = menu.getBoundingClientRect();
      const { clientWidth, clientHeight } = document.documentElement;
      const { x, y } = contextPosition;
      const preferredTop = y + height + edge <= clientHeight ? y : y - height;
      menu.style.left = `${Math.max(edge, Math.min(x, clientWidth - width - edge))}px`;
      menu.style.top = `${Math.max(edge, Math.min(preferredTop, clientHeight - height - edge))}px`;
    };
    positionMenu();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(positionMenu);
    observer?.observe(menu);
    window.addEventListener("resize", positionMenu);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", positionMenu);
    };
  }, [contextPosition]);

  useEffect(() => {
    if (!longPressMessage) return undefined;
    const focusTimer = window.setTimeout(
      () =>
        longPressSheetRef.current
          ?.querySelector<HTMLButtonElement>("button:not([disabled])")
          ?.focus(),
      0,
    );
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeLongPressActionSheet();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [longPressMessage, contextPosition?.statusOnly]);

  useEffect(() => {
    const syncMessageFromHistory = () => {
      const messageIdFromUrl = new URL(window.location.href).searchParams.get(
        "message",
      );
      if (
        !messageIdFromUrl &&
        selectedInboxMessageId &&
        isCompactInboxViewport()
      ) {
        shouldRestoreMessageFocusRef.current = true;
      }
      setSelectedInboxMessageId(messageIdFromUrl);
    };
    return subscribeClientNavigation(syncMessageFromHistory);
  }, [selectedInboxMessageId]);

  useEffect(() => {
    if (!compactMessageOpen || !pathname || !isCompactInboxViewport()) {
      return;
    }
    if (window.history.state?.albarqueOverlay === "inbox-message") {
      return;
    }

    const parentHref = inboxMessageReturnHref();
    const detailHref = `${pathname}${window.location.search}`;
    window.history.replaceState(window.history.state, "", parentHref);
    navigateClient(detailHref, {
      state: {
        ...(window.history.state && typeof window.history.state === "object"
          ? window.history.state
          : {}),
        albarqueOverlay: "inbox-message",
        inboxMessageReturnHref: parentHref,
      },
    });
  }, [compactMessageOpen, inboxMessageReturnHref, pathname]);

  const setupInbox = useMemo(
    () => buildFallbackInboxItems(mailAccountFilter.length ? manager.workspace.emailMessages.filter(message => message.accountId && mailAccountFilter.includes(message.accountId)) : manager.workspace.emailMessages),
    [manager.workspace.emailMessages, mailAccountFilter],
  );
  const setupVisibleMessages = setupInbox.messages;
  const totalInboxCount = Object.values(
    displayedInboxPage?.counts ?? emptyInboxCounts(),
  ).reduce((sum, count) => sum + count, 0);
  const availableLabels = useMemo(() => availableInboxLabels(categoryLabels, displayedInboxPage?.messages ?? []), [displayedInboxPage?.messages, categoryLabels]);
  const bulkCategoryOptions = useMemo(() => availableLabels.filter(label => label.kind === "custom").map(label => ({ id: label.id, name: label.name })), [availableLabels]);

  const emailConnected = hasConnectedEmailConnector(manager.workspace) || hasCanonicalMail;
  const usesForwarding = usesMailForwarding(manager.workspace);
  const forwardingVerified =
    usesForwarding && manager.workspace.emailRoute?.forwardingVerified === true;
  const hasFallbackInboxData = setupInbox.messages.length > 0;
  const hasInboxData =
    inboxPageHasRemoteData &&
    (totalInboxCount > 0 || visibleMessages.length > 0);
  const hasInboxCount = inboxPageHasRemoteData && totalInboxCount > 0;
  const showInboxShell = mailSetupReady || hasInboxData;
  const inboxAwaitingFirstLoad = mailSetupReady && !inboxFirstLoadComplete &&
    !(inboxPageHasRemoteData && (displayedInboxPage?.messages.length || displayedInboxPage?.countsExact));
  const loadingInboxLabel = localizedCopy(mailLocale, "Loading Inbox", "正在加载收件箱", "受信トレイを読み込み中");
  const loadingInboxText = localizedCopy(mailLocale, "Loading Inbox...", "正在加载收件箱…", "受信トレイを読み込み中…");
  const confirmationReceived = Boolean(manager.emailForwardingConfirmation);
  const hasForwardedMailBeforeVerification =
    usesForwarding &&
    !forwardingVerified &&
    (hasInboxData || hasFallbackInboxData);

  if (useInputsChanged(manager.userId, selectedMessageId, visibleSelectedMessage)) { setDeepLinkedInboxMessage(null); }
  useEffect(() => {
    if (!selectedMessageId || visibleSelectedMessage) return;
    const controller = new AbortController();
    const loadMessage = (signal: AbortSignal) => email.message(selectedMessageId, {
      request: lc("Could not load the selected email.", "无法加载所选邮件。", "選択したメールを読み込めませんでした。"),
      missingMessage: lc("Could not load the selected email.", "无法加载所选邮件。", "選択したメールを読み込めませんでした。"),
    }, { signal });
    const request = loadClientResource<InboxMessageDetail>(
      manager.userId, `email-message-detail:${selectedMessageId}`, loadMessage,
      { signal: controller.signal },
    );
    void request
      .then((message) => {
        if (!controller.signal.aborted && message.id === selectedMessageId) {
          setDeepLinkedInboxMessage(message);
        }
      })
      .catch((error) => {
        if (
          !controller.signal.aborted &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          setDeepLinkedInboxMessage(null);
        }
      });
    return () => controller.abort();
  }, [manager.userId, selectedMessageId, visibleSelectedMessage, email, lc]);

  // The phone reader pushes its own history entry when it opens, so leaving it
  // pops that entry (same as the system Back gesture) instead of stacking a new one.
  const closeCompactMessage = useCallback(() => {
    shouldRestoreMessageFocusRef.current = true;
    if (window.history.state?.albarqueOverlay === "inbox-message") {
      window.history.back();
      return;
    }
    setSelectedInboxMessageId(null);
    setParams({ message: null });
  }, [setParams]);

  useEffect(() => {
    if (
      !compactMessageOpen ||
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function" ||
      !window.matchMedia("(max-width: 900px)").matches
    )
      return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeCompactMessage();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [compactMessageOpen, closeCompactMessage]);

  useEffect(() => {
    if (compactMessageOpen || !shouldRestoreMessageFocusRef.current)
      return undefined;
    shouldRestoreMessageFocusRef.current = false;
    const focusTimer = window.setTimeout(
      () => messageReturnFocusRef.current?.focus(),
      0,
    );
    return () => window.clearTimeout(focusTimer);
  }, [compactMessageOpen]);

  const prefetchChipSelection = (statuses: string[], categories: string[]) => {
    if (!active || !mailSetupReady || !inboxPreferencesReady || !inboxFirstLoadComplete || foregroundLoading.current !== null) return;
    const next = withInboxLeaveOuts(statuses, categories, inboxLeftOut, searchQuery.trim().length > 0);
    const query = inboxQueryForChipSelections(activeInboxQuery, next.statuses, next.categories);
    if (inboxCacheKey(query) !== activeInboxQueryKey) void prefetchInboxPage(query);
  };

  const staleSetupRefreshRef = useRef(false);

  useEffect(() => {
    if (
      !usesForwarding ||
      forwardingVerified ||
      !hasInboxData ||
      staleSetupRefreshRef.current
    )
      return;
    staleSetupRefreshRef.current = true;
    void refreshEmailSetupState();
  }, [
    usesForwarding,
    forwardingVerified,
    hasInboxData,
    refreshEmailSetupState,
  ]);

  useEffect(() => {
    if (
      !active || mailboxView !== "inbox" ||
      !mailSetupReady || !inboxPreferencesReady || !inboxFirstLoadComplete || inboxLoading
    ) return undefined;
    let cancelled = false;
    const cancelIdle = scheduleInboxIdle(() => {
      void (async () => {
        for (const query of candidateInboxPrefetchQueries(activeInboxQuery, statusSelection, categoryFilter, categoryLabels)) {
          if (cancelled || foregroundLoading.current !== null) break;
          await prefetchInboxPage(query);
        }
      })();
    });
    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [
    active,
    activeInboxQuery,
    categoryFilter,
    categoryLabels,
    foregroundLoading,
    inboxFirstLoadComplete,
    inboxLoading,
    inboxPreferencesReady,
    mailboxView,
    mailSetupReady,
    prefetchInboxPage,
    statusSelection,
  ]);

  // Direct links can select a message that exists in no loaded Inbox page.
  // Reconcile that projection and its reusable detail cache alongside the pages.
  function updateSelectedMessageDrafts(
    update: (message: InboxMessageDetail) => InboxMessageDetail,
    messageId = selectedMessage?.id,
  ) {
    if (!messageId) return;
    const reconcile = (current: InboxMessageDetail) => reconcileMessageDrafts(current, update);
    updateClientResource<InboxMessageDetail>(manager.userId,
      `email-message-detail:${messageId}`, reconcile);
    setDeepLinkedInboxMessage(current => current?.id === messageId ? reconcile(current) : current);
  }

  function mergeSavedEmailDraft(messageId: string, draft: PendingEmailDraft) {
    updateSelectedMessageDrafts(message => withInboxMessageDraft(message, draft), messageId);
    inboxPageStore.applyPageTransform((page) => ({
      ...page,
      messages: page.messages.map((message) => message.id === messageId ? withInboxMessageDraft(message, draft) : message),
    }));
    manager.updateWorkspaceState((current) => ({
      ...current,
      emailDrafts: [
        draft,
        ...current.emailDrafts.filter((item) => item.id !== draft.id),
      ],
      emailMessages: current.emailMessages.map((message) =>
        message.id === messageId
          ? withInboxMessageDraft(message, draft)
          : message,
      ),
    }));
  }

  function adjustCategoryUnreadCounts(message: InboxMessageListItem, delta: number) {
    setCategoryLabels(labels => adjustCategoryUnread(labels, message, delta));
  }

  const changeMessageReadState = (message: InboxMessageListItem, isUnread: boolean) => inboxStore.changeReadState(message, isUnread);
  const markMessageOpened = (message: InboxMessageListItem) => inboxStore.openMessage(message);

  /** Snoozes the conversation until a time, or unsnoozes it with null. Never mirrored to the provider. */
  function snoozeInboxMessage(message: InboxMessageListItem, until: string | null) {
    return inboxStore.snoozeMessage(message, until);
  }

  /**
   * Mutes or unmutes the whole conversation; the command defaults to the toggle for this message.
   * Muting an Inbox conversation archives it, so it leaves Inbox views at once. This is the
   * command for the `m` shortcut.
   */
  function muteInboxMessage(message: InboxMessageListItem, command: InboxMuteCommand = inboxMuteCommandFor(message)) {
    return inboxStore.muteMessage(message, command);
  }

  const [snoozeTarget, setSnoozeTarget] = useState<InboxMessageListItem | "bulk" | null>(null);
  const [snoozeBusy, setSnoozeBusy] = useState(false);
  async function submitSnoozeTarget(until: string) {
    const target = snoozeTarget;
    if (!target) return;
    setSnoozeBusy(true);
    try {
      if (target === "bulk") await runBulkAction("snooze", { until });
      else {
        await snoozeInboxMessage(target, until);
        toast({
          tone: "success", body: tSnooze("snoozed", { time: snoozeReturnLabel(until, mailLocale) }), durationMs: 6000,
          actions: [{ label: tSnooze("undo"), onClick: async () => { await snoozeInboxMessage(target, null); } }],
        });
      }
      setSnoozeTarget(null);
    } catch (error) {
      toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 });
    } finally {
      setSnoozeBusy(false);
    }
  }

  // Stateless over the workspace, so it is rebuilt each render around the current closures.
  const triageSaves = createInboxTriageSaves({
    save: manager.updateEmailMessageTriage,
    clearCache: clearInboxCache,
    reloadInBackground: () => { void loadInbox({ background: true }); },
    mergeSavedLabels: (message, saved) => {
      const reconcile = <T extends InboxMessageListItem>(current: T): T => reconcileSavedLabels(current, saved);
      inboxPageStore.applyPageTransform((page) => ({
        ...page,
        messages: page.messages.map((current) => current.id === message.id ? reconcile(current) : current),
      }));
      updateClientResource<InboxMessageDetail>(manager.userId, `email-message-detail:${message.id}`, reconcile);
      setDeepLinkedInboxMessage((current) => current?.id === message.id ? reconcile(current) : current);
    },
    categoryFilterActive: () => activeInboxQuery.category.length > 0,
  });
  const saveMessageTriage = triageSaves.save;

  const runOptimisticInboxCommand = (
    message: InboxMessageListItem, command: EmailMessageCommand, statusSource?: InboxMessageListItem, waitForSave?: boolean,
  ) => inboxStore.runMessageCommand(message, command, { statusSource, waitForSave });

  // Keyboard shortcuts. The keymap in inbox-shortcuts.ts is pure; these handlers call what the buttons call.
  // A handler returns false when it cannot act, which leaves the key alone.
  const [shortcutsEnabled] = useKeyboardShortcutsEnabled();
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false);
  const [keyboardCursorId, setKeyboardCursorId] = useState<string | null>(null);
  const orderedListMessages = [...pinnedMessages, ...unpinnedMessages];
  const keyboardCursorMessage = orderedListMessages.find(message => message.id === keyboardCursorId) ?? null;
  /** Phone-width list with no message open: j/k move a cursor and Enter/o open it. */
  const listOnlyLayout = () => isCompactInboxViewport() && !compactMessageOpen;
  function shortcutTarget() {
    if (outboundView) return null;
    return listOnlyLayout() ? keyboardCursorMessage : selectedMessage;
  }
  /** Single-conversation actions stand down while rows are checked; the bulk bar acts on those. */
  function singleShortcutTarget() {
    return selectedBulkCount > 0 ? null : shortcutTarget();
  }
  function shortcutRowButton(messageId: string) {
    return document.getElementById(inboxRowDomId(messageId))?.querySelector<HTMLElement>("button") ?? null;
  }
  function moveShortcutCursor(step: 1 | -1) {
    if (outboundView) return false;
    const listOnly = listOnlyLayout();
    const currentId = listOnly ? keyboardCursorId : selectedMessage?.id;
    const nextId = adjacentConversationId(orderedListMessages.map(message => message.id), currentId, step);
    const next = orderedListMessages.find(message => message.id === nextId);
    if (!next) return false;
    setKeyboardCursorId(next.id);
    const row = shortcutRowButton(next.id);
    if (listOnly) { row?.focus(); return; }
    row?.scrollIntoView?.({ block: "nearest" });
    if (next.id !== selectedMessage?.id) openInboxMessage(next, row ?? document.body);
  }
  /**
   * Single-conversation shortcuts never run a command themselves. Like the phone row menu, they ask the
   * reading pane to run its own toolbar or menu item, so toasts, Undo and availability stay identical.
   */
  function requestReadingPaneAction(action: CompactInboxAction, command?: EmailMessageCommand, offered?: (message: InboxMessageListItem) => boolean) {
    const target = singleShortcutTarget();
    if (!target || (offered && !offered(target))) return false;
    readerActions.request(target.id, action, command);
    if (target.id !== selectedInboxMessageId) openInboxMessage(target, shortcutRowButton(target.id) ?? document.body);
  }
  /** Whether the reading pane's Move or danger menu offers this command for the conversation. */
  function readingPaneOffers(group: "moveActions" | "dangerActions", command: EmailMessageCommand) {
    return (message: InboxMessageListItem) =>
      getEmailMessageActionModelV2(message, getMessageTriage(message))[group].some(action => action.command === command);
  }
  const shortcutHandlers: InboxShortcutHandlers = {
    next: () => moveShortcutCursor(1),
    previous: () => moveShortcutCursor(-1),
    open: () => {
      if (outboundView || !listOnlyLayout() || !keyboardCursorMessage) return false;
      openInboxMessage(keyboardCursorMessage, shortcutRowButton(keyboardCursorMessage.id) ?? document.body);
    },
    archive: () => requestReadingPaneAction("move", "archive", readingPaneOffers("moveActions", "archive")),
    trash: () => requestReadingPaneAction("danger", "mark_trash", readingPaneOffers("dangerActions", "mark_trash")),
    spam: () => requestReadingPaneAction("danger", "mark_spam", readingPaneOffers("dangerActions", "mark_spam")),
    flag: () => requestReadingPaneAction("flag"),
    markRead: () => requestReadingPaneAction("read_state", undefined, message => message.isUnread === true),
    markUnread: () => requestReadingPaneAction("read_state", undefined, message => message.isUnread !== true),
    snooze: () => requestReadingPaneAction("snooze", undefined, message =>
      message.triage?.disposition === "inbox" && !isSnoozed(message.snoozedUntil) && message.isPinned !== true && !message.mutedAt),
    // The reading pane answers a "mute" request with its own More → Mute or Unmute item.
    mute: () => requestReadingPaneAction("mute", undefined, canToggleInboxMute),
    reply: () => requestReadingPaneAction("reply"),
    replyAll: () => requestReadingPaneAction("reply_all"),
    forward: () => requestReadingPaneAction("forward"),
    compose: () => {
      if (!emailConnected) return false;
      setComposeOpen(true);
    },
    select: () => {
      const target = shortcutTarget();
      if (!target) return false;
      toggleBulkSelection(target.id, null);
    },
    search: () => {
      const input = document.querySelector<HTMLInputElement>('.om-inbox-main-scroll input[type="search"]');
      if (!input) return false;
      input.focus();
      input.select();
    },
    help: () => setShortcutHelpOpen(true),
  };
  useInboxShortcuts(shortcutHandlers, shortcutsEnabled && active);
  /** The row j/k last reached, for the listbox's aria-activedescendant. */
  const shortcutActiveRowId = (listOnlyLayout() ? keyboardCursorMessage : orderedListMessages.find(message => message.id === selectedMessage?.id))?.id;

  function toggleAllMatchingMessages(checked: boolean) {
    setBulkSelection(
      checked
        ? { mode: "query", excludedIds: new Set() }
        : { mode: "ids", ids: new Set() },
    );
  }

  function openInboxMessage(
    message: InboxMessageListItem,
    sourceElement: HTMLElement,
  ) {
    messageReturnFocusRef.current = sourceElement;
    setSelectedInboxMessageId(message.id);
    setBulkSelectionAnchorId(message.id);
    if (isCompactInboxViewport()) {
      const returnHref = inboxMessageReturnHref();
      setParams(
        { message: message.id },
        {
          replace: false,
          state: {
            ...(window.history.state && typeof window.history.state === "object"
              ? window.history.state
              : {}),
            albarqueOverlay: "inbox-message",
            inboxMessageReturnHref: returnHref,
          },
        },
      );
    } else {
      setParams({ message: message.id });
    }
    markMessageOpened(message);
  }

  function closeLongPressActionSheet() {
    setLongPressMessage(null);
    setContextPosition(null);
    window.setTimeout(() => longPressTriggerRef.current?.focus(), 0);
  }

  function handleInboxMessageLongPress(
    message: InboxMessageListItem,
    sourceElement: HTMLElement,
    position?: { x: number; y: number },
  ) {
    setContextPosition(position ?? null);
    longPressTriggerRef.current = sourceElement;
    setLongPressMessage(message);
  }

  function continueCompactInboxAction(action: CompactInboxAction, command?: EmailMessageCommand) {
    if (!longPressMessage) return;
    const message = longPressMessage;
    setLongPressMessage(null);
    setContextPosition(null);
    setBulkSelection({ mode: "ids", ids: new Set() });
    readerActions.request(message.id, action, command);
    openInboxMessage(message, longPressTriggerRef.current ?? document.body);
  }

  /**
   * Checks or unchecks one row for bulk actions: Ctrl/Cmd-click and the x shortcut. `seedId`, the open
   * conversation when a Ctrl-click selection starts, is checked too.
   */
  function toggleBulkSelection(messageId: string, seedId: string | null) {
    modifierSelectionStarted.current = true;
    setBulkSelection(current => {
      if (current.mode === "query") {
        const excludedIds = new Set(current.excludedIds);
        if (!excludedIds.delete(messageId)) excludedIds.add(messageId);
        return { mode: "query", excludedIds };
      }
      const ids = new Set(current.ids);
      if (seedId && !ids.size) ids.add(seedId);
      if (!ids.delete(messageId)) ids.add(messageId);
      return { mode: "ids", ids };
    });
    setBulkSelectionAnchorId(messageId);
  }

  function handleInboxMessageSelection(
    message: InboxMessageListItem,
    event: ReactMouseEvent,
  ) {
    const toggle = event.ctrlKey || event.metaKey;
    if (event.shiftKey) {
      modifierSelectionStarted.current = true;
      const ordered = [...pinnedMessages, ...unpinnedMessages];
      const anchor = ordered.findIndex(item => item.id === (bulkSelectionAnchorId ?? selectedMessage?.id));
      const target = ordered.findIndex(item => item.id === message.id);
      const range = anchor < 0 || target < 0
        ? [message]
        : ordered.slice(Math.min(anchor, target), Math.max(anchor, target) + 1);
      setBulkSelection(current => {
        if (toggle && current.mode === "query") {
          const excludedIds = new Set(current.excludedIds);
          for (const item of range) excludedIds.delete(item.id);
          return { mode: "query", excludedIds };
        }
        const ids = new Set(toggle && current.mode === "ids" ? current.ids : []);
        for (const item of range) ids.add(item.id);
        return { mode: "ids", ids };
      });
      if (!bulkSelectionAnchorId) setBulkSelectionAnchorId(selectedMessage?.id ?? message.id);
      return;
    }

    if (toggle) {
      toggleBulkSelection(message.id, !modifierSelectionStarted.current ? selectedMessage?.id ?? null : null);
      return;
    }

    modifierSelectionStarted.current = false;
    setBulkSelection({ mode: "ids", ids: new Set() });
    openInboxMessage(message, event.currentTarget as HTMLElement);
  }

  const runBulkAction = (action: BulkEmailMessageAction, options: { until?: string; labelId?: string } = {}) =>
    inboxStore.runBulkAction(action, { selection: bulkSelection, selectedCount: selectedBulkCount, ...options });

  // What the store's commands do to the state this surface owns. Set on every render, like its events.
  inboxStore.setHost({
    view: { statuses: mailStatusFilter, snoozed: snoozedView, muted: mutedView },
    captureSelection: () => {
      const selection = cloneInboxBulkSelection(bulkSelection);
      const selectedId = selectedInboxMessageId;
      return () => {
        setSelectedInboxMessageId(selectedId);
        setBulkSelection(cloneInboxBulkSelection(selection));
        setParams({ message: selectedId });
      };
    },
    messagesLeftView: (messageIds, before) => {
      const removedIds = new Set(messageIds);
      setBulkSelection((current) => {
        if (current.mode === "query") return current;
        const ids = new Set(current.ids);
        for (const id of removedIds) ids.delete(id);
        return { mode: "ids", ids };
      });
      const nextSelectedId = selectionAfterRemoval(before, selectedInboxMessageId, removedIds);
      if (nextSelectedId !== selectedInboxMessageId) {
        setSelectedInboxMessageId(nextSelectedId);
        setParams({ message: nextSelectedId });
      }
    },
    messageDroppedInPlace: (messageId, before) => {
      if (selectedInboxMessageId !== messageId) return;
      const nextSelectedId = neighbourSelection(before, messageId);
      setSelectedInboxMessageId(nextSelectedId);
      setParams({ message: nextSelectedId });
    },
    captureLayout: captureInboxListLayout,
    reconcileOutsidePages: (messageId, reconcile) => {
      updateClientResource<InboxMessageDetail>(manager.userId, `email-message-detail:${messageId}`, reconcile);
      setDeepLinkedInboxMessage((current) => current?.id === messageId ? reconcile(current) : current);
    },
    refreshCategoryCounts,
    adjustCategoryUnread: adjustCategoryUnreadCounts,
    confirmDestructive: count => window.confirm(lc(`Apply this action to ${count} selected email${count === 1 ? "" : "s"}?`, `要对所选的 ${count} 封邮件执行此操作吗？`, `選択した ${count} 件のメールにこの操作を適用しますか？`)),
    clearSelection: () => setBulkSelection({ mode: "ids", ids: new Set() }),
    notify: message => toast(message),
  });

  function handleInboxScroll(event: React.UIEvent<HTMLDivElement>) {
    if (!active || document.hidden || inboxLoadMoreError) return;
    const { clientHeight, scrollHeight, scrollTop } = event.currentTarget;
    if (clientHeight > 0 && scrollTop > 0 && scrollHeight - scrollTop - clientHeight <= 120) {
      void loadMoreInbox();
    }
  }

  function updateDraftInInboxPages(
    draftId: string,
    updater: (draft: PendingEmailDraft) => PendingEmailDraft,
  ) {
    inboxPageStore.updateDraft(
      draftId,
      updater,
      manager.workspace.emailDrafts.find((draft) => draft.id === draftId) ??
        (deepLinkedInboxMessage ? inboxMessageDrafts(deepLinkedInboxMessage).find(draft => draft.id === draftId) : undefined),
    );
    updateSelectedMessageDrafts(message => ({
      ...message,
      drafts: inboxMessageDrafts(message).map(draft => draft.id === draftId ? updater(draft) : draft),
      draft: undefined,
    }));
  }

  function removeDraftFromInboxPages(
    draftId: string,
    options: { collapse: boolean },
  ) {
    inboxPageStore.removeDraft(draftId, options);
    updateSelectedMessageDrafts(message => ({ ...message, ...withoutInboxMessageDraft(message, draftId) }));
  }

  // Stateless over the workspace, so it is rebuilt each render around the current closures.
  const draftActions = createInboxDraftActions({
    updatePendingText: manager.updatePendingEmailDraft,
    updatePendingReplyMode: manager.updatePendingEmailDraftReplyMode,
    savePending: manager.savePendingEmailDraft,
    rejectPending: manager.rejectPendingEmailDraft,
    sendPending: manager.sendPendingEmailDraft,
    updateShownDraft: updateDraftInInboxPages,
    removeShownDraft: removeDraftFromInboxPages,
    candidateSources: () => [deepLinkedInboxMessage, mailboxSourceRef.current, ...inboxPageRef.current.messages, ...manager.workspace.emailMessages],
    mergeSavedDraft: mergeSavedEmailDraft,
    closeCompose,
    notifyDraftSaved: () => toast({
      tone: "success",
      body: lc("Draft saved.", "草稿已保存。", "下書きを保存しました。"),
      durationMs: 4000,
      actions: [{ label: lc("View drafts", "查看草稿", "下書きを見る"), onClick: () => void changeMailbox("drafts") }],
    }),
    clearCache: clearInboxCache,
    reload: () => { void loadInbox(); },
  });
  const handlePendingEmailDraftChange = draftActions.changeText;
  const handlePendingEmailDraftReplyModeChange = draftActions.changeReplyMode;
  const handleSavePendingEmailDraft = draftActions.save;
  const handleRejectPendingEmailDraft = draftActions.reject;
  const handleSendPendingEmailDraft = draftActions.send;
  const draftSaved = draftActions.composeSaved;

  const gmailLastSuccessfulSyncLabel =
    gmailSyncHealth?.lastSuccessfulSyncAt &&
    Number.isFinite(Date.parse(gmailSyncHealth.lastSuccessfulSyncAt))
      ? new Date(gmailSyncHealth.lastSuccessfulSyncAt).toLocaleString(mailLocale === "en" ? undefined : mailLocale)
      : lc("before Albarque could confirm a successful sync", "尚无（Albarque 还没有确认过成功同步）", "なし（Albarque はまだ同期の成功を確認していません）");

  let emptyTitle = tInbox("noForwarding.title");
  let emptyDescription = tInbox("noForwarding.description");
  let emptyActionLabel: string | null = tInbox("noForwarding.action");

  if (mailSetupReady) {
    emptyTitle = tInbox("forwardingVerified.title");
    emptyDescription = tInbox("forwardingVerified.description");
    emptyActionLabel = null;
  } else if (emailConnected && confirmationReceived) {
    emptyTitle = tInbox("confirmForwarding.title");
    emptyDescription = tInbox("confirmForwarding.description");
    emptyActionLabel = tInbox("confirmForwarding.action");
  } else if (emailConnected) {
    emptyTitle = tInbox("finishSetup.title");
    emptyDescription = tInbox("finishSetup.description");
    emptyActionLabel = tInbox("finishSetup.action");
  }

  function clearMailboxFilters() {
    setMailboxAccount("");
    setMailboxRange({ days: "", since: 0 });
  }

  changeMailboxRef.current = changeMailbox;
  async function changeMailbox(view: InboxMailbox) {
    if (view === mailboxView && requestedMailbox !== "compose") return;
    if (outboundLeaveRef.current && !await outboundLeaveRef.current()) return;
    navigateMailbox(view);
  }

  function navigateMailbox(view: InboxMailbox) {
    if (deepLinkedInboxMessage) mailboxSourceRef.current = deepLinkedInboxMessage;
    setMailboxChanged(true);
    setSelectedInboxMessageId(null);
    setBulkSelection({ mode: "ids", ids: new Set() });
    setBulkSelectionAnchorId(null);
    modifierSelectionStarted.current = false;
    clearMailboxFilters();
    setParams({
      mailbox: view === "inbox" ? null : view,
      ...(legacyMailbox ? { workflow: statusSelection.filter(value => !value.startsWith("!") && value !== "spam" && value !== "trash") } : {}),
      message: null,
      refine: null,
    });
  }

  function closeCompose() {
    setComposeOpen(false);
    if (requestedMailbox === "compose") setParams({ mailbox: null, to: null, name: null });
  }

  // With the sidebar showing, it lists the mailboxes; only Empty trash stays in the toolbar.
  const mailboxPicker = sidebarInboxSlot
    ? mailboxView === "trash" && trashCount > 0
      ? <button type="button" className="om-button om-button-secondary om-inbox-empty-trash-button" onClick={() => setEmptyingTrash(true)}>{tMailboxViews("emptyTrash")}</button>
      : null
    : <InboxMailboxPicker
    view={mailboxView}
    disabled={!emailConnected && !outboundView}
    onChange={view => void changeMailbox(view)}
    onEmptyTrash={mailboxView === "trash" && trashCount > 0 ? () => setEmptyingTrash(true) : undefined}
  />;
  const mailboxFilterAccounts = mailAccounts.accounts.filter(account =>
    !mailAccountFilter.length || mailAccountFilter.includes(account.id));
  const mailboxFilters = outboundView ? (
    <div className="om-inbox-filter-controls om-outbound-filter-controls">
      <label>
        <span>{lc("Account", "账户", "アカウント")}</span>
        <select value={mailboxAccount} onChange={event => setMailboxAccount(event.target.value)}>
          <option value="">{lc("All selected accounts", "所有选中的账户", "選択中のすべてのアカウント")}</option>
          {mailboxFilterAccounts.map(account => <option key={account.id} value={account.id}>{account.email}</option>)}
        </select>
      </label>
      <label>
        <span>{outboundView === "drafts" ? lc("Last edited", "最后编辑", "最終編集") : lc("Sent date", "发送日期", "送信日")}</span>
        <select value={mailboxRange.days} onChange={event => {
          const days = event.target.value;
          setMailboxRange({ days, since: days ? Date.now() - Number(days) * 86400000 : 0 });
        }}>
          <option value="">{lc("Any time", "任何时间", "すべての期間")}</option>
          <option value="7">{lc("Past 7 days", "过去 7 天", "過去 7 日間")}</option>
          <option value="30">{lc("Past 30 days", "过去 30 天", "過去 30 日間")}</option>
        </select>
      </label>
      <button type="button" className="om-button om-button-quiet" onClick={clearMailboxFilters}>{lc("Clear filters", "清除筛选", "フィルターをクリア")}</button>
    </div>
  ) : undefined;

  const legacySyncStatus = !mailAccounts.enabled && gmailSyncHealth &&
    ["delayed", "retrying", "reauth_required"].includes(gmailSyncHealth.status) ? (
    <GmailSyncStatus
      key={manager.userId}
      status={gmailSyncHealth.status}
      lastSuccessfulSyncLabel={gmailLastSuccessfulSyncLabel}
      busy={gmailSyncBusy}
      connected={emailConnected}
      onSync={() => void triggerGmailSyncNow()}
      onRecovered={() => {
        clearInboxCache();
        void loadInboxRef.current();
      }}
    />
  ) : null;

  // Whole-mailbox search matches use the regular row, so they get the same actions as other mail.
  const reportInboxError = (error: unknown) => toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 });
  const wholeMailboxSearchSection = mailboxSearchTargets.length ? (
    <MailboxSearchSection
      accounts={mailboxSearchTargets}
      state={wholeMailboxSearch}
      shownIds={new Set(visibleMessages.map((message) => message.id))}
      renderRow={(message) => (
        <InboxMessageListRow
          processingLabel={tInboxConversationStatus(message)}
                            needsAction={Boolean(needsActionReason(message))}
          key={"mailbox-search:" + message.id}
          message={message}
          checked={isBulkMessageSelected(message.id)}
                            onDragStart={event => startMessageDrag(message, event)}
          selected={selectedBulkCount === 0 && selectedMessage?.id === message.id}
          pinBusy={pendingPinMessageIds.has(message.id)}
          showReceivingAccount={showReceivingAccount}
          onOpenDelivery={handleInboxDeliverySelection}
          snoozeChip={isSnoozed(message.snoozedUntil) && message.snoozedUntil
            ? tSnooze("chip", { time: snoozeReturnLabel(message.snoozedUntil, mailLocale) }) : undefined}
          unsnoozeLabel={tSnooze("unsnooze")}
          mutedChip={message.mutedAt ? tMute("chip") : undefined}
          onUnsnooze={() => void snoozeInboxMessage(message, null).catch(reportInboxError)}
          onMarkerCommand={(command) => void runOptimisticInboxCommand(inboxMarkerSource(message, command), command).catch(reportInboxError)}
          onLongPress={(longPressedMessage, sourceElement, position) =>
            handleInboxMessageLongPress(longPressedMessage, sourceElement, position)}
          onSelect={(event) => handleInboxMessageSelection(message, event)}
        />
      )}
    />
  ) : null;

  const inboxActions = (
    <>
      <MailAccountPicker
        accounts={mailAccounts.enabled ? mailAccounts.accounts : []}
        selectedIds={mailAccounts.enabled ? mailAccountFilter : []}
        primaryAccountId={mailAccounts.enabled ? mailAccounts.primaryAccountId : null}
        emptyState={!mailAccounts.loaded ? (
          <p role="status">{localizedCopy(mailLocale, "Loading email accounts…", "正在加载邮箱…", "メールアカウントを読み込み中…")}</p>
        ) : mailAccounts.error ? (
          <p role="status">{localizedCopy(mailLocale, "Could not load email accounts.", "无法加载邮箱。", "メールアカウントを読み込めませんでした。")}</p>
        ) : emailConnected && !mailAccounts.enabled ? (
          <p>{localizedCopy(mailLocale, "Showing mail from your connected inbox.", "正在显示已连接邮箱的邮件。", "接続済みの受信トレイを表示しています。")}</p>
        ) : undefined}
        legacySyncStatus={legacySyncStatus}
        onRefresh={mailAccounts.enabled ? mailAccounts.refresh : undefined}
        onSync={mailAccounts.enabled ? async () => {
          const shown = mailAccountFilter.length
            ? mailAccounts.accounts.filter(a => mailAccountFilter.includes(a.id))
            : mailAccounts.accounts;
          const active = shown.filter(a => a.enabled !== false && a.status === "connected");
          for (const account of active) {
            try {
              await mailApi.sync(account.id);
            } catch {}
          }
          await mailAccounts.refresh();
          clearInboxCache();
          void loadInboxRef.current();
          announceChange("emailConversation");
        } : undefined}
        onApply={async (ids, primaryAccountId) => {
          const revision = ++mailboxSwitchRevision.current;
          if (primaryAccountId && primaryAccountId !== mailAccounts.primaryAccountId) await mailAccounts.savePrimaryAccount(primaryAccountId);
          if (revision !== mailboxSwitchRevision.current) return;
          setBulkSelection({ mode: "ids", ids: new Set() });
          setBulkSelectionAnchorId(null);
          const accountKey = [...ids].sort().join(",");
          if (accountKey !== mailAccountFilterKey) {
            setMailboxAccount("");
            const saved = readChipSelections(accountKey);
            const statuses = saved?.statuses ?? [];
            const categories = saved?.categories ?? [];
            const labels = saved?.categoryDefaultsMigrated ? null : await loadInboxCategorySettings(transport, manager.userId).catch(() => null);
            if (revision !== mailboxSwitchRevision.current) return;
            if (labels) updateChipSelections(statuses, importLegacyInboxExclusions(categories, labels), accountKey);
            else {
              setStatusSelection(visibleInboxSelection(statuses));
              setCategoryFilter(categories);
            }
          }
          setParams({ accountId: ids });
        }}
      />
      <Link className="om-button om-button-secondary om-inbox-mailing-lists" href={{pathname:"/inbox/mailing-lists",query:mailingListNavigation(searchParams,mailAccountFilter)}} onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigateClient("/inbox/mailing-lists?" + new URLSearchParams(mailingListNavigation(searchParams, mailAccountFilter)));
      }}>{mailingListLabel}</Link>
      {shortcutsEnabled ? <InboxShortcutsButton onClick={() => setShortcutHelpOpen(true)} /> : null}
      {emailConnected ? <button
        type="button"
        className="om-button om-button-secondary om-inbox-quick-action om-inbox-refresh-button"
        title={refreshLabel}
        aria-label={refreshLabel}
        aria-busy={mailRefreshing}
        disabled={mailRefreshing}
        onClick={() => void refreshMailNow()}
      >
        <RefreshCw size={16} aria-hidden className={mailRefreshing ? "om-spin" : undefined} />
      </button> : null}
      <button
        type="button"
        className="om-button om-button-primary om-inbox-quick-action"
        disabled={!emailConnected}
        onClick={() => setComposeOpen(true)}
      >
        <Plus size={14} />
        {composeLabel}
      </button>
    </>
  );

  function renderSelectedMessage(selectedMessage: InboxMessageListItem) {
    return (
      <EmailMessageCard
        key={selectedMessage.id}
        userId={manager.userId}
        message={selectedMessage}
        availableLabels={availableLabels}
        forwardSignature={signatureForAccount(selectedMessage.accountId)}
        draftingPreferences={preferencesForAccount(selectedMessage.accountId)}
        replyExcludedEmails={replyExcludedEmails}
        onSaveForwardSignature={(signature, language) => saveDefaultSignature(selectedMessage.accountId, signature, language)}
        layout="pane"
        managerName={manager.assistantName}
        toolbarTarget={messageToolbar}
        compactInboxLayout={!outboundView}
        hideToolbarActions={selectedBulkCount > 0}
        readerActions={readerActions}
        showReceivingAccount={showReceivingAccount}
        pinBusy={pendingPinMessageIds.has(
          selectedMessage.id,
        )}
        onReadStateChange={isUnread => changeMessageReadState(selectedMessage, isUnread)}
        onSnooze={until => snoozeInboxMessage(selectedMessage, until)}
        onMute={muted => muteInboxMessage(selectedMessage, muted ? "mute" : "unmute")}
        onCommand={async (command, statusSource, waitForSave) => {
          return await runOptimisticInboxCommand(
            selectedMessage,
            command,
            statusSource,
            waitForSave,
          );
        }}
        onDraft={async (instructions, signal) => {
          const result =
            await manager.generateDraftForEmailMessage(
              selectedMessage.id,
              instructions,
              signal,
            );
          if (signal?.aborted) return result;
          clearInboxCache();
          await loadInbox();
          return result;
        }}
        onReviseDraft={async (currentDraft, feedback, expectedUpdatedAt) => {
          const result =
            await manager.generateDraftForEmailMessage(
              selectedMessage.id,
              "",
              undefined,
              { currentDraft, feedback, expectedUpdatedAt },
            );
          if (result.ok) {
            clearInboxCache();
            await loadInbox();
          }
          return result;
        }}
        onDraftChange={handlePendingEmailDraftChange}
        onDraftReplyModeChange={
          handlePendingEmailDraftReplyModeChange
        }
        onRejectDraft={handleRejectPendingEmailDraft}
        onSaveDraft={handleSavePendingEmailDraft}
        onSendDraft={handleSendPendingEmailDraft}
        onManualDraftSaved={(draft) => {
          clearInboxCache();
          mergeSavedEmailDraft(selectedMessage.id, draft);
        }}
        onSaveFollowUp={async (deadlineDate) => {
          if (deadlineDate === null) {
            const { taskId } = await emailTools.clearFollowUp(selectedMessage.id, manager.userId);
            manager.updateWorkspaceState(workspace => ({ ...workspace, tasks: workspace.tasks.filter(item => item.id !== taskId) }));
            return;
          }
          const task = await saveEmailFollowUp({ emailTools, message: selectedMessage, deadlineDate, locale: mailLocale, ownerId: manager.userId });
          manager.updateWorkspaceState(workspace => ({
            ...workspace, tasks: [task, ...workspace.tasks.filter(item => item.id !== task.id)],
          }));
        }}
        onTriageChange={(update) => saveMessageTriage(selectedMessage, update)}
      />
    );
  }

  return (
    <>
      <div
        className="om-main-scroll om-inbox-main-scroll"
        onScroll={handleInboxScroll}
      >
        <ApprovalInbox destination="inbox" reviewOnly />
        {gmailSyncHealth?.status === "reauth_required" ? (
          <div className="om-inbox-recovery" role="status">
            {lc(
              `Gmail stopped receiving new mail after its Google permission expired. Last successful sync: ${gmailLastSuccessfulSyncLabel}.`,
              `Google 授权过期后，Gmail 已停止接收新邮件。上次成功同步：${gmailLastSuccessfulSyncLabel}。`,
              `Google の権限が期限切れになったため、Gmail は新着メールの受信を停止しました。最後に同期に成功: ${gmailLastSuccessfulSyncLabel}`,
            )}{" "}
            <button
              type="button"
              className="om-button om-button-secondary"
              onClick={() =>
                startConnectorAuthorization("gmail")
              }
            >
              {reconnectGmailLabel}
            </button>
          </div>
        ) : null}
        {hasForwardedMailBeforeVerification ? (
          <div className="om-inbox-recovery" role="status">{tInbox("forwardingEnabled")}</div>
        ) : null}

        <SnoozeDialog open={snoozeTarget !== null} busy={snoozeBusy}
          onSnooze={until => submitSnoozeTarget(until)} onClose={() => { if (!snoozeBusy) setSnoozeTarget(null); }} />
        <InboxShortcutHelp open={shortcutHelpOpen} rows={availableInboxShortcuts(shortcutHandlers)} onClose={() => setShortcutHelpOpen(false)} />
        <V2InboxFilters
              mailboxControl={mailboxPicker}
              mailboxFilters={mailboxFilters}
              mailboxFilterCount={Number(Boolean(mailboxAccount)) + Number(Boolean(mailboxRange.since))}
              phoneFilterCount={statusSelection.length + categoryFilter.length + Number(flaggedOnly) + Number(unreadOnly) + Number(sortOrder !== "newest") + Number(mailAccountFilter.length > 0)}
              mailboxLabel={snoozedView ? tSnooze("view") : mutedView ? tMute("view") : tMailboxViews(mailboxView as Exclude<InboxMailbox, "snoozed" | "muted">)}
              advancedSearchRef={!outboundView ? setAdvancedSearchTarget : undefined}
              // Every mailbox uses the same toolbar, so switching mailboxes never moves a control.
              directAdvancedSearch
              searchControls={outboundView ? <MailboxSearch value={mailboxSearch} onChange={setMailboxSearch} /> : <EmailSearchTools userId={manager.userId} query={searchToolsQuery} accounts={mailAccounts.accounts} accountsLoaded={mailAccounts.loaded && !mailAccounts.error}
                directAdvancedSearch
                advancedTarget={advancedSearchTarget}
                statusSelection={mailboxView === "inbox" ? statusSelection : undefined}
                onApply={(next, source) => {
                const accountIds = inboxAccountIds(next);
                const categories = next.category.filter(value => value !== "!");
                if (next.statusSelection !== undefined) {
                  updateChipSelections(next.statusSelection, categories, accountIds.join(","));
                } else {
                  if (next.workflows.join(",") !== activeInboxQuery.workflows.join(",")) setStatusSelection(visibleInboxSelection(next.workflows));
                  setCategoryFilter(categories);
                }
                setPriorityFilter(next.priority);
                setFlagFilter(next.flag);
                setFlaggedOnly(next.flagged);
                setUnreadOnly(next.unread);
                setSortOrder(next.sort);
                setSearchInput(next.q);
                setSearchQuery(next.q);
                const closeFilters = source === "advanced";
                setParams(
                  { accountId: accountIds, ...(closeFilters ? { refine: null } : {}) },
                  closeFilters ? { replace: true, state: null } : undefined,
                );
              }} />}
              heading={
                <>
                  <h1 className="om-main-header-eyebrow om-main-header-single-title">
                    {t("inbox.eyebrow")}
                  </h1>
                </>
              }
              actions={inboxActions}
              messageActions={
                <div ref={setMessageToolbar} className="om-inbox-message-toolbar" role="group" aria-label={lc("Message actions", "邮件操作", "メールの操作")}>
                  {(outboundView || !showInboxShell || !selectedMessage) && selectedBulkCount === 0 ? (
                    <div className="om-email-reader-actions om-inbox-placeholder-actions">
                      <button type="button" className="om-button om-button-secondary om-email-card-action" disabled>{lc("Mark", "标记", "マーク")}</button>
                      <div className="om-card-more-menu">
                        <button type="button" className="om-button om-button-secondary om-email-card-action" aria-label={lc("More", "更多", "その他")} title={lc("More", "更多", "その他")} disabled>
                          <MoreHorizontal size={16} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              }
              flagFilter={flagFilter}
              flaggedOnly={flaggedOnly}
              unreadOnly={unreadOnly}
              liveUpdateNotice={inboxLiveUpdateNotice}
              hasSearchFilter={Boolean(searchQuery)}
              priorityFilter={priorityFilter}
              searchInput={searchInput}
              searchQuery={searchQuery}
              sortOrder={sortOrder}
              refineOpen={refineOpen}
              onRefineOpen={openInboxRefine}
              onRefineClose={closeInboxRefine}
              onClear={() => {
                setPriorityFilter("all");
                setFlagFilter("all");
                setFlaggedOnly(false);
                setUnreadOnly(false);
                setSearchInput("");
                setSearchQuery("");
              }}
              onFlag={setFlagFilter}
              onFlagged={setFlaggedOnly}
              onUnread={setUnreadOnly}
              onPriority={setPriorityFilter}
              onSearchInput={setSearchInput}
              onSearchClear={() => {
                setSearchInput("");
                setSearchQuery("");
              }}
              onSort={setSortOrder}
              selectionControls={mailboxView === "inbox" && !sidebarFolders ? <div className="om-inbox-selection-slot"><InboxSelectionChips
                statuses={statusSelection}
                categories={categoryFilter}
                labels={categoryLabels}
                counts={displayedInboxUnreadCounts}
                openCounts={displayedInboxCounts}
                onStatus={status => updateChipSelections(cycleInboxChip(statusSelection.filter(value => value !== "spam" && value !== "trash"), status), categoryFilter)}
                onCategory={category => updateChipSelections(statusSelection, cycleInboxChip(categoryFilter, category))}
                onClearStatus={() => updateChipSelections([], categoryFilter)}
                onClearCategories={() => updateChipSelections(statusSelection, [])}
                onIntent={prefetchChipSelection}
                pendingPinIds={pendingCategoryPinIds}
                onPin={label => void toggleCategoryPin(label)}
                onManage={openCategoryManager}
              /><ProviderFolderSelect activeFolderId={searchFolderId(searchQuery)} onPick={openProviderFolder} /></div> : null}
            />
        {sidebarFolders ? createPortal(<InboxFolderNav
          statuses={statusSelection}
          categories={categoryFilter}
          labels={categoryLabels}
          counts={displayedInboxUnreadCounts}
          openCounts={displayedInboxCounts}
          onStatuses={next => updateChipSelections(next.filter(value => value !== "spam" && value !== "trash"), categoryFilter)}
          onCategories={next => updateChipSelections(statusSelection, next)}
          onIntent={prefetchChipSelection}
          onManage={button => openCategoryManager(button)}
          onCreate={button => openCategoryManager(button, "new")}
          pendingPinIds={pendingCategoryPinIds}
          onPin={label => void toggleCategoryPin(label)}
          onDropMessages={(label, ids) => void addDroppedMessagesToCategory(label, ids)}
          onlyCategory={onlyView?.category ?? null}
          onOnly={showOnlyCategory}
          onBack={backFromOnlyCategory}
        />, sidebarFolders) : null}
        {bulkFolderAccount ? <MoveToFolderDialog open={bulkMoveOpen} accountId={bulkFolderAccount}
          messageIds={bulkSelection.mode === "ids" ? Array.from(bulkSelection.ids) : []}
          onClose={() => setBulkMoveOpen(false)}
          onMoved={() => {
            setBulkSelection({ mode: "ids", ids: new Set() });
            clearInboxCache();
            void loadInbox({ background: true });
          }} /> : null}
        {sidebarFolders ? createPortal(<SidebarMailboxes spamUnread={displayedInboxUnreadCounts?.spam} />, sidebarFolders) : null}
        {sidebarFolders ? createPortal(<ProviderFolderNav
          activeFolderId={searchFolderId(searchQuery)}
          onPick={openProviderFolder}
          onDropMessages={(folder, ids) => void moveDroppedMessagesToFolder(folder, ids)}
        />, sidebarFolders) : null}
        {!showInboxShell && !outboundView && setupVisibleMessages.length === 0 ? (
          <EmptyState
            icon={<Mail size={22} />}
            title={emptyTitle}
            description={emptyDescription}
            actions={
              emptyActionLabel ? (
                <button
                  type="button"
                  className="om-button om-button-secondary"
                  onClick={() => manager.openEmailWizard()}
                >
                  {emptyActionLabel}
                </button>
              ) : null
            }
          />
        ) : null}

        {showInboxShell || outboundView ? (
          <>
            {inboxCountError ? <p className="quiet" role="status">{lc("Could not update counts.", "无法更新数量。", "件数を更新できませんでした。")} <button type="button" onClick={() => loadInboxRef.current({ background: true })}>{lc("Retry counts", "重新获取数量", "件数を再取得")}</button></p> : null}
            <div className="om-inbox-content">
            {outboundView ? (
              <StandaloneMailboxPanel
                key={outboundView}
                initialMode={outboundView}
                selectedAccountIds={mailAccountFilter}
                primaryAccountId={mailAccounts.primaryAccountId}
                inline={{
                  view: outboundView,
                  query: mailboxSearch.trim(),
                  accountId: mailboxAccount,
                  since: mailboxRange.since,
                  leaveRef: outboundLeaveRef,
                  onSent: () => navigateMailbox("sent"),
                }}
                onClose={closeCompose}
                onDraftSaved={draftSaved}
              />
            ) : <>
            {(!inboxQueryReady || (inboxAwaitingFirstLoad && visibleMessages.length === 0)) && !explicitlySelectedMessage ? (
              <div className="om-inbox-split-layout">
                <div className="om-inbox-message-list">
                  <div className="om-page-loading om-inbox-loading quiet" role="status" aria-busy="true" aria-label={inboxAwaitingFirstLoad ? loadingInboxLabel : undefined}>
                    {inboxAwaitingFirstLoad ? loadingInboxText : snoozedView ? tSnooze("loading") : mutedView ? tMute("loading") : flaggedOnly
                      ? localizedCopy(mailLocale, "Loading flagged messages…", "正在加载加旗标的邮件…", "フラグ付きメールを読み込み中…")
                      : localizedCopy(mailLocale, "Updating Inbox...", "正在更新收件箱…", "受信トレイを更新中…")}
                  </div>
                </div>
                <div className="om-inbox-reading-pane" aria-hidden="true" />
              </div>
            ) : (
              <>
                <div className="om-inbox-split-layout">
                  {visibleMessages.length === 0 && !inboxPage.nextCursor &&
                  !explicitlySelectedMessage ? (
                    <>
                    <div className="om-inbox-message-list"><EmptyState
                      icon={
                        snoozedView ? <AlarmClock size={22} /> : mutedView ? <BellOff size={22} /> : flaggedOnly ? <Flag size={22} /> : <Mail size={22} />
                      }
                      title={
                        inboxError ? lc("Could not load messages", "无法加载邮件", "メールを読み込めませんでした") : snoozedView ? tSnooze("emptyTitle") : mutedView ? tMute("emptyTitle") : mailStatusFilter.length > 0 && totalInboxCount > 0 ? tQueues("emptyTitle") : flaggedOnly && unreadOnly
                          ? lc("No flagged unread messages", "没有加旗标的未读邮件", "フラグ付きの未読メールはありません")
                          : flaggedOnly
                            ? lc("No flagged messages", "没有加旗标的邮件", "フラグ付きのメールはありません")
                            : unreadOnly
                              ? lc("No unread messages", "没有未读邮件", "未読メールはありません")
                              : hasInboxCount
                                ? lc("No messages match", "没有符合条件的邮件", "一致するメールはありません")
                                : emptyTitle
                      }
                      actions={inboxError ? <button type="button" className="om-button om-button-secondary" disabled={inboxLoading} onClick={retryInbox}>{lc("Retry", "重试", "再試行")}</button> : undefined}
                      description={
                        inboxError ? inboxError : snoozedView ? tSnooze("emptyDescription") : mutedView ? tMute("emptyDescription") : mailStatusFilter.length > 0 && totalInboxCount > 0 ? tQueues("emptyDescription") : flaggedOnly
                          ? lc("Flag a message to keep it easy to find here.", "给邮件加旗标，就能在这里轻松找到。", "メールにフラグを付けると、ここで簡単に見つけられます。")
                          : unreadOnly
                            ? lc("Read messages stay out of this view.", "已读邮件不会显示在这里。", "既読のメールはここに表示されません。")
                            : hasInboxCount
                              ? lc("Adjust your search or filters, or choose another view.", "请调整搜索或筛选，或选择其他视图。", "検索やフィルターを調整するか、別のビューを選んでください。")
                              : emptyDescription
                      }
                    />{inboxError ? null : wholeMailboxSearchSection}</div>
                    <div className="om-inbox-reading-pane"><div className="om-inbox-mailbox-placeholder quiet">{selectMessageLabel}</div></div>
                    </>
                  ) : (
                    <>
                      <div
                        className="om-inbox-message-list"
                        role="listbox"
                        aria-label={lc("Inbox messages", "收件箱邮件", "受信トレイのメール")}
                        aria-multiselectable="true"
                        aria-activedescendant={shortcutActiveRowId ? inboxRowDomId(shortcutActiveRowId) : undefined}
                        aria-busy={
                          inboxLoading || pendingPinMessageIds.size > 0
                        }
                        ref={inboxMessageListRef}
                        onScroll={handleInboxScroll}
                      >
                        {inboxAwaitingFirstLoad ? <div className="om-page-loading om-inbox-loading quiet" role="status" aria-busy="true" aria-label={loadingInboxLabel}>{loadingInboxText}</div> : null}
                        <InboxBulkActionBar
                          mailStatusFilter={mailStatusFilter}
                          selectedCount={selectedBulkCount}
                          matchingCount={displayedInboxPage?.countsExact ? matchingMessageCount : null}
                          selectionMode={bulkSelection.mode}
                          allMatchingSelected={
                            bulkSelection.mode === "query" &&
                            bulkSelection.excludedIds.size === 0
                          }
                          busyAction={bulkActionBusy}
                          snoozeAction={snoozedView ? "unsnooze" : "snooze"}
                          onSnooze={() => setSnoozeTarget("bulk")}
                          muteAction={bulkMuteAction}
                          categories={bulkCategoryOptions}
                          onCategoryAction={(action, labelId) => {
                            if (contextPosition) closeLongPressActionSheet();
                            void runBulkAction(action, { labelId }).catch((error) => {
                              toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 });
                            });
                          }}
                          actionsTarget={messageToolbar}
                          contextActionsTarget={contextPosition && longPressMessage && isBulkMessageSelected(longPressMessage.id) && selectedBulkCount > 1
                            ? contextBulkToolbar : null}
                          onMoveToFolder={bulkFolderAccount ? () => setBulkMoveOpen(true) : undefined}
                          onSelectAllMatching={toggleAllMatchingMessages}
                          onClear={() => {
                            modifierSelectionStarted.current = false;
                            if (contextPosition) closeLongPressActionSheet();
                            setBulkSelection({ mode: "ids", ids: new Set() });
                          }}
                          onAction={(action) => {
                            if (contextPosition) closeLongPressActionSheet();
                            void runBulkAction(action).catch((error) => {
                              toast({
                                tone: "error",
                                body:
                                  error instanceof Error
                                    ? error.message
                                    : String(error),
                                durationMs: 6000,
                              });
                            });
                          }}
                        />
                        {displayedInboxPage?.hasPinned ? (
                          <div
                            className="om-inbox-group-header"
                            data-inbox-layout-key="inbox-group-pinned"
                            data-inbox-group-header="true"
                          >
                            <Pin size={14} />
                            {lc("Pinned", "已置顶", "ピン留め")}
                          </div>
                        ) : null}
                        {pinnedMessages.map((message) => (
                          <InboxMessageListRow
                            processingLabel={tInboxConversationStatus(message)}
                            needsAction={Boolean(needsActionReason(message))}
                            key={message.id}
                            message={message}
                            checked={isBulkMessageSelected(message.id)}
                            onDragStart={event => startMessageDrag(message, event)}
                            selected={selectedBulkCount === 0 && (selectedMessage?.id === message.id || Boolean(message.deliveryCopies?.some(copy => copy.id === selectedMessage?.id)))}
                            pinBusy={pendingPinMessageIds.has(message.id)}
                            showReceivingAccount={showReceivingAccount}
                            onOpenDelivery={handleInboxDeliverySelection}
                            snoozeChip={isSnoozed(message.snoozedUntil) && message.snoozedUntil
                              ? tSnooze(snoozedView ? "returns" : "chip", { time: snoozeReturnLabel(message.snoozedUntil, mailLocale) }) : undefined}
                            unsnoozeLabel={tSnooze("unsnooze")}
                            mutedChip={message.mutedAt ? tMute("chip") : undefined}
                            onUnsnooze={() => void snoozeInboxMessage(message, null)
                              .then(() => toast({ tone: "success", body: tSnooze("unsnoozed"), durationMs: 4000 }))
                              .catch((error) => toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 }))}
                            onMarkerCommand={(command) =>
                              void runOptimisticInboxCommand(
                                inboxMarkerSource(message, command),
                                command,
                              ).catch((error) => {
                                toast({
                                  tone: "error",
                                  body:
                                    error instanceof Error
                                      ? error.message
                                      : String(error),
                                  durationMs: 6000,
                                });
                              })
                            }
                            onLongPress={(longPressedMessage, sourceElement, position) =>
                              handleInboxMessageLongPress(
                                longPressedMessage,
                                sourceElement,
                                position,
                              )
                            }
                            onSelect={(event) =>
                              handleInboxMessageSelection(message, event)
                            }
                          />
                        ))}
                        {displayedInboxPage?.hasPinned &&
                        displayedInboxPage.hasUnpinned ? (
                          <div
                            className="om-inbox-group-header"
                            data-inbox-layout-key="inbox-group-other"
                            data-inbox-group-header="true"
                          >
                            {lc("Other messages", "其他邮件", "その他のメール")}
                          </div>
                        ) : null}
                        {unpinnedMessages.map((message) => (
                          <InboxMessageListRow
                            processingLabel={tInboxConversationStatus(message)}
                            needsAction={Boolean(needsActionReason(message))}
                            key={message.id}
                            message={message}
                            checked={isBulkMessageSelected(message.id)}
                            onDragStart={event => startMessageDrag(message, event)}
                            selected={selectedBulkCount === 0 && (selectedMessage?.id === message.id || Boolean(message.deliveryCopies?.some(copy => copy.id === selectedMessage?.id)))}
                            pinBusy={pendingPinMessageIds.has(message.id)}
                            showReceivingAccount={showReceivingAccount}
                            onOpenDelivery={handleInboxDeliverySelection}
                            snoozeChip={isSnoozed(message.snoozedUntil) && message.snoozedUntil
                              ? tSnooze(snoozedView ? "returns" : "chip", { time: snoozeReturnLabel(message.snoozedUntil, mailLocale) }) : undefined}
                            unsnoozeLabel={tSnooze("unsnooze")}
                            mutedChip={message.mutedAt ? tMute("chip") : undefined}
                            onUnsnooze={() => void snoozeInboxMessage(message, null)
                              .then(() => toast({ tone: "success", body: tSnooze("unsnoozed"), durationMs: 4000 }))
                              .catch((error) => toast({ tone: "error", body: error instanceof Error ? error.message : String(error), durationMs: 6000 }))}
                            onMarkerCommand={(command) =>
                              void runOptimisticInboxCommand(
                                inboxMarkerSource(message, command),
                                command,
                              ).catch((error) => {
                                toast({
                                  tone: "error",
                                  body:
                                    error instanceof Error
                                      ? error.message
                                      : String(error),
                                  durationMs: 6000,
                                });
                              })
                            }
                            onLongPress={(longPressedMessage, sourceElement, position) =>
                              handleInboxMessageLongPress(
                                longPressedMessage,
                                sourceElement,
                                position,
                              )
                            }
                            onSelect={(event) =>
                              handleInboxMessageSelection(message, event)
                            }
                          />
                        ))}
                        <div
                          className="om-inbox-load-more-status"
                          role="status"
                        >
                          {inboxLoadingMore ? lc("Loading more messages...", "正在加载更多邮件…", "さらにメールを読み込み中…") : null}
                          {inboxPage.nextCursor && !inboxLoadingMore ? (
                            <button
                              type="button"
                              className="om-button om-button-secondary"
                              onClick={() => void loadMoreInbox()}
                            >
                              {inboxLoadMoreError
                                ? localizedCopy(mailLocale, "Could not load more. Retry", "无法加载更多邮件。重试", "メールをさらに読み込めませんでした。再試行")
                                : localizedCopy(mailLocale, "Load more messages", "加载更多邮件", "さらにメールを読み込む")}
                            </button>
                          ) : null}
                          {!inboxPage.nextCursor &&
                          !inboxLoadingMore &&
                          !inboxLoadMoreError
                            ? lc(`All ${visibleMessages.length} messages loaded.`, `已加载全部 ${visibleMessages.length} 封邮件。`, `${visibleMessages.length} 件すべてのメールを読み込みました。`)
                            : null}
                        </div>
                        {!inboxPage.nextCursor && !inboxLoadingMore ? wholeMailboxSearchSection : null}
                      </div>
                      {longPressMessage &&
                      longPressActionModel &&
                      typeof document !== "undefined"
                        ? createPortal(
                            <div className={contextPosition ? "om-inbox-context-shell" : "om-mobile-email-action-sheet-shell"}>
                              <button
                                type="button"
                                className="om-mobile-email-action-sheet-overlay"
                                aria-label={lc("Close email actions", "关闭邮件操作", "メールの操作を閉じる")}
                                onClick={closeLongPressActionSheet}
                              />
                              <section
                                ref={longPressSheetRef}
                                className={contextPosition ? "om-inbox-context-menu" : "om-mobile-email-action-sheet"}
                                role="dialog"
                                aria-modal="true"
                                aria-label={lc(`Email actions for ${longPressMessage.subject || "email"}`, `“${longPressMessage.subject || "邮件"}”的操作`, `「${longPressMessage.subject || "メール"}」の操作`)}
                              >
                                {!contextPosition ? <div className="om-mobile-email-action-sheet-header">
                                  <div>
                                    <strong>{lc("Email actions", "邮件操作", "メールの操作")}</strong>
                                    <span className="om-mobile-email-action-sheet-subject">
                                      {longPressMessage.fromEmail} ·{" "}
                                      {longPressMessage.subject ||
                                        lc("(no subject)", "（无主题）", "（件名なし）")}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    className="om-button om-button-secondary"
                                    onClick={closeLongPressActionSheet}
                                  >
                                    {lc("Close", "关闭", "閉じる")}
                                  </button>
                                </div> : null}
                                {contextPosition?.statusOnly ? (
                                  <div className="om-mobile-email-action-sheet-list" role="menu" aria-label={tQueues("move")}>
                                    {longPressActionModel.moveActions.map(({ command }) => {
                                      const status = command && longPressMessage && mailStatusAfterEmailCommand(command, getMessageTriage(longPressMessage), { conversation: true });
                                      if (!command || !status) return null;
                                      return (
                                        <button
                                          key={command}
                                          type="button"
                                          className="om-button om-button-secondary om-email-card-action"
                                          role="menuitem"
                                          onClick={() => continueCompactInboxAction("move", command)}
                                        >
                                          {tWorkflow(status)}
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : contextPosition && isBulkMessageSelected(longPressMessage.id) && selectedBulkCount > 1 ? (
                                  <div ref={setContextBulkToolbar} className="om-inbox-context-actions" />
                                ) : (
                                <div
                                  className="om-mobile-email-action-sheet-list"
                                  role="menu"
                                >
                                  {longPressActionModel.workAction?.kind === "command" && longPressActionModel.workAction.command
                                    && ["restore", "not_spam"].includes(longPressActionModel.workAction.command) ? (
                                    // Archived, deleted and spam mail offer their way back in the right-click menu too.
                                    <button type="button" className="om-button om-button-primary om-email-card-action" role="menuitem"
                                      onClick={() => continueCompactInboxAction("work", longPressActionModel.workAction?.command)}>
                                      {longPressActionModel.workAction.command === "not_spam" ? <MailCheck size={16} /> : <InboxIcon size={16} />}
                                      {longPressActionModel.workAction.label}
                                    </button>
                                  ) : null}
                                  {longPressActionModel.replyActions.length >
                                  0 ? (
                                    <button
                                      type="button"
                                      className="om-button om-button-primary om-email-card-action"
                                      role="menuitem"
                                      onClick={() =>
                                        continueCompactInboxAction("reply")
                                      }
                                    >
                                      <Send size={16} />
                                      {lc("Reply", "回复", "返信")}
                                    </button>
                                  ) : null}
                                  {longPressReplyAllAvailable ? (
                                    <button
                                      type="button"
                                      className="om-button om-button-secondary om-email-card-action"
                                      role="menuitem"
                                      onClick={() =>
                                        continueCompactInboxAction("reply_all")
                                      }
                                    >
                                      <ReplyAll size={16} />
                                      {lc("Reply all", "回复全部", "全員に返信")}
                                    </button>
                                  ) : null}
                                  {longPressForwardAction ? (
                                    <button
                                      type="button"
                                      className="om-button om-button-secondary om-email-card-action"
                                      role="menuitem"
                                      onClick={() =>
                                        continueCompactInboxAction("forward")
                                      }
                                    >
                                      <Forward size={16} />
                                      {lc("Forward", "转发", "転送")}
                                    </button>
                                  ) : null}
                                  {longPressActionModel.moveActions.length >
                                  0 ? (
                                    <button
                                      type="button"
                                      className="om-button om-button-secondary om-email-card-action"
                                      role="menuitem"
                                      onClick={(event) => {
                                        if (!contextPosition) {
                                          continueCompactInboxAction("move");
                                          return;
                                        }
                                        const { left, top } = event.currentTarget.getBoundingClientRect();
                                        setContextPosition({ x: left, y: top, statusOnly: true });
                                      }}
                                    >
                                      <ArrowDownUp size={16} />
                                      {contextPosition ? tQueues("move") : lc("Move", "移动", "移動")}
                                    </button>
                                  ) : null}
                                  {isSnoozed(longPressMessage.snoozedUntil) || (longPressMessage.triage?.disposition === "inbox" && !longPressMessage.mutedAt) ? (
                                    <button type="button" className="om-button om-button-secondary om-email-card-action" role="menuitem"
                                      disabled={!isSnoozed(longPressMessage.snoozedUntil) && longPressMessage.isPinned === true}
                                      onClick={() => {
                                        const target = longPressMessage;
                                        closeLongPressActionSheet();
                                        if (!isSnoozed(target.snoozedUntil)) { setSnoozeTarget(target); return; }
                                        void snoozeInboxMessage(target, null)
                                          .then(() => toast({ tone: "success", body: tSnooze("unsnoozed"), durationMs: 4000 }))
                                          .catch(error => toast({ tone: "error", body: error instanceof Error ? error.message : String(error) }));
                                      }}>
                                      {isSnoozed(longPressMessage.snoozedUntil) ? <AlarmClockOff size={16} /> : <AlarmClock size={16} />}
                                      {isSnoozed(longPressMessage.snoozedUntil) ? tSnooze("unsnooze")
                                        : longPressMessage.isPinned ? tSnooze("unpinFirst") : tSnooze("actionEllipsis")}
                                    </button>
                                  ) : null}
                                  {longPressMessage.mutedAt || longPressMessage.triage?.disposition === "inbox" ? (
                                    <button type="button" className="om-button om-button-secondary om-email-card-action" role="menuitem"
                                      onClick={() => {
                                        const target = longPressMessage;
                                        const command = inboxMuteCommandFor(target);
                                        closeLongPressActionSheet();
                                        const before = getMessageTriage(target);
                                        const archived = inboxMuteArchives(target, command);
                                        void muteInboxMessage(target, command)
                                          .then(() => toast({
                                            tone: "success", body: tMute(command === "mute" ? "muted" : "unmuted"), durationMs: 6000,
                                            ...(command === "mute" ? { actions: [{ label: tMute("undo"), onClick: async () => {
                                              try { await undoInboxMute({ before, archived, unmute: () => muteInboxMessage(target, "unmute"), restore: patch => saveMessageTriage(target, patch) }); }
                                              catch { toast({ tone: "info", body: tMute("changed"), durationMs: 6000 }); }
                                            } }] } : {}),
                                          }))
                                          .catch(error => toast({ tone: "error", body: error instanceof Error ? error.message : String(error) }));
                                      }}>
                                      {longPressMessage.mutedAt ? <Bell size={16} /> : <BellOff size={16} />}
                                      {longPressMessage.mutedAt ? tMute("unmute") : tMute("mute")}
                                    </button>
                                  ) : null}
                                  <button type="button" className="om-button om-button-secondary om-email-card-action" role="menuitem"
                                    onClick={() => {
                                      closeLongPressActionSheet();
                                      void changeMessageReadState(longPressMessage, !longPressMessage.isUnread).catch(error =>
                                        toast({ tone: "error", body: error instanceof Error ? error.message : String(error) }));
                                    }}>
                                    <Mail size={16} />
                                    {longPressMessage.isUnread ? lc("Mark as read", "标为已读", "既読にする") : lc("Mark as unread", "标为未读", "未読にする")}
                                  </button>
                                  {contextPosition ? ([
                                    longPressMessage.isFlagged ? "unflag" : "flag",
                                    ...(canPinInboxMessage(longPressMessage)
                                      ? [longPressMessage.isPinned ? "unpin" : "pin"] as const : []),
                                  ] as const).map(command => (
                                    <button key={command} type="button" className="om-button om-button-secondary om-email-card-action" role="menuitem"
                                      onClick={() => {
                                        closeLongPressActionSheet();
                                        void runOptimisticInboxCommand(longPressMessage, command).catch(error =>
                                          toast({ tone: "error", body: error instanceof Error ? error.message : String(error) }));
                                      }}>
                                      {command === "flag" ? <Flag size={16} /> : command === "unflag" ? <FlagOff size={16} /> : command === "pin" ? <Pin size={16} /> : <PinOff size={16} />}
                                      {command === "flag" ? lc("Flag", "加旗标", "フラグを付ける") : command === "unflag" ? lc("Unflag", "取消旗标", "フラグを外す") : command === "pin" ? lc("Pin", "置顶", "ピン留め") : lc("Unpin", "取消置顶", "ピン留めを外す")}
                                    </button>
                                  )) : null}
                                  {!contextPosition && longPressMoreAvailable ? (
                                    <button
                                      type="button"
                                      className="om-button om-button-secondary om-email-card-action"
                                      role="menuitem"
                                      onClick={() =>
                                        continueCompactInboxAction("more")
                                      }
                                    >
                                      <MoreHorizontal size={16} />
                                      {lc("More", "更多", "その他")}
                                    </button>
                                  ) : null}
                                  {contextPosition ? (
                                    <button
                                      type="button"
                                      className="om-button om-button-secondary om-email-card-action"
                                      role="menuitem"
                                      onClick={() => {
                                        closeLongPressActionSheet();
                                        navigateClient("/projects?email=" + encodeURIComponent(longPressMessage.id));
                                      }}
                                    >
                                      <FolderPlus size={16} />
                                      {tProject("startFromEmail")}
                                    </button>
                                  ) : null}
                                  {contextPosition && longPressActionModel.detailsAction ? (
                                    <button type="button" className="om-button om-button-secondary om-email-card-action" role="menuitem"
                                      onClick={() => continueCompactInboxAction("details")}>
                                      <FileText size={16} />
                                      {longPressActionModel.detailsAction.label}
                                    </button>
                                  ) : null}
                                  {longPressActionModel.dangerActions.map(action => (
                                    <button key={action.label} type="button" className="om-button om-button-danger om-email-card-action" role="menuitem"
                                      onClick={() => continueCompactInboxAction("danger", action.command)}>
                                      {contextPosition ? (action.command === "mark_spam" ? <OctagonAlert size={16} /> : <Trash2 size={16} />) : null}
                                      {action.label}
                                    </button>
                                  ))}
                                </div>
                                )}
                              </section>
                            </div>,
                            document.body,
                          )
                        : null}
                      <div
                        className="om-inbox-reading-pane"
                        tabIndex={0}
                        data-mobile-open={compactMessageOpen ? "true" : "false"}
                      >
                        {selectedMessage ? (
                          <>
                            {compactMessageOpen ? (
                              <div className="om-inbox-mobile-message-header">
                                <button
                                  type="button"
                                  className="om-inbox-mobile-back"
                                  aria-label={localizedCopy(mailLocale, "Back to Inbox", "返回收件箱", "受信トレイに戻る")}
                                  onClick={closeCompactMessage}
                                >
                                  <ArrowLeft size={20} aria-hidden />
                                </button>
                                <div>
                                  <strong>
                                    {selectedMessage.subject || localizedCopy(mailLocale, "(no subject)", "（无主题）", "（件名なし）")}
                                  </strong>
                                </div>
                              </div>
                            ) : null}
                            {renderSelectedMessage(selectedMessage)}
                          </>
                        ) : (
                          <EmptyState
                            icon={<Mail size={22} />}
                            title={selectMessageLabel}
                            description={lc("Choose a message from the list to read it here.", "从列表中选择一封邮件，在这里阅读。", "一覧からメールを選ぶと、ここで読めます。")}
                          />
                        )}
                      </div>
                    </>
                  )}
                </div>
              </>
            )}
            </>}
            </div>
          </>
        ) : null}

        {!showInboxShell && !outboundView && setupVisibleMessages.length > 0 ? (
          <div className="om-object-list">
            {setupVisibleMessages.map((message) => (
              <EmailMessageCard
                key={message.id}
                userId={manager.userId}
                managerName={manager.assistantName}
                message={message as InboxMessageListItem}
                availableLabels={availableLabels}
                forwardSignature={signatureForAccount((message as InboxMessageListItem).accountId)}
                draftingPreferences={preferencesForAccount((message as InboxMessageListItem).accountId)}
                replyExcludedEmails={replyExcludedEmails}
                onSaveForwardSignature={(signature, language) => saveDefaultSignature((message as InboxMessageListItem).accountId, signature, language)}
                pinBusy={pendingPinMessageIds.has(message.id)}
                onReadStateChange={isUnread => changeMessageReadState(message as InboxMessageListItem, isUnread)}
                onCommand={async (command, statusSource, waitForSave) => {
                  return await runOptimisticInboxCommand(
                    message as InboxMessageListItem,
                    command,
                    statusSource,
                    waitForSave,
                  );
                }}
                onDraft={(instructions, signal) =>
                  manager.generateDraftForEmailMessage(
                    message.id,
                    instructions,
                    signal,
                  )
                }
                onReviseDraft={async (currentDraft, feedback, expectedUpdatedAt) => {
                  const result = await manager.generateDraftForEmailMessage(
                    message.id,
                    "",
                    undefined,
                    { currentDraft, feedback, expectedUpdatedAt },
                  );
                  if (result.ok) {
                    clearInboxCache();
                    await loadInbox();
                  }
                  return result;
                }}
                onDraftChange={handlePendingEmailDraftChange}
                onDraftReplyModeChange={handlePendingEmailDraftReplyModeChange}
                onRejectDraft={handleRejectPendingEmailDraft}
                onSaveDraft={handleSavePendingEmailDraft}
                onSendDraft={handleSendPendingEmailDraft}
                onManualDraftSaved={(draft) =>
                  mergeSavedEmailDraft(message.id, draft)
                }
                onTriageChange={(update) => saveMessageTriage(message as InboxMessageListItem, update)}
              />
            ))}
          </div>
        ) : null}
      </div>
      <CategoryManager
        variant="sheet"
        open={searchParams.get("manage") === "categories"}
        returnFocusRef={manageCategoriesButtonRef}
        onClose={() => {
          if (pathname !== "/inbox") return;
          const next = new URLSearchParams(searchParams.toString());
          next.delete("manage");
          if (manageCategoriesButtonRef.current?.closest(".om-inbox-refine-panel")) next.set("refine", "filters");
          next.delete("manageCategory");
          next.delete("manageRule");
          next.delete("manageView");
          next.delete("ruleMatch");
          next.delete("ruleValue");
          const query = next.toString();
          navigateClient(query ? `${pathname}?${query}` : pathname, {
            preserveState: true,
            replace: true,
          });
        }}
      />
      {composeOpen ? (
        <StandaloneMailboxPanel
          key={`compose:${searchParams.get("to") ?? ""}`}
          selectedAccountIds={mailAccountFilter}
          primaryAccountId={mailAccounts.primaryAccountId}
          initialMode="compose"
          initialRecipient={searchParams.get("to") ? { email: searchParams.get("to")!, displayName: searchParams.get("name") ?? undefined } : undefined}
          onClose={closeCompose}
          onDraftSaved={draftSaved}
        />
      ) : null}

      {emptyingTrash ? (
        <>
          <div
            className="om-sheet-overlay"
            aria-hidden="true"
            onClick={() => {
              if (!emptyTrashBusy) {
                setEmptyingTrash(false);
                setEmptyTrashError(null);
              }
            }}
          />
          <aside
            className="om-sheet om-confirm-delete-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-empty-trash-title"
          >
            <div className="om-sheet-header">
              <div>
                <h2 id="confirm-empty-trash-title">{tMailboxViews("emptyTrash")}</h2>
                <p className="quiet">{tMailboxViews("emptyTrashSummary")}</p>
              </div>
              <button
                type="button"
                className="om-icon-button"
                aria-label={tMailboxViews("cancel")}
                onClick={() => {
                  if (!emptyTrashBusy) {
                    setEmptyingTrash(false);
                    setEmptyTrashError(null);
                  }
                }}
              >
                <X size={16} />
              </button>
            </div>
            <div className="om-sheet-body">
              <section className="om-detail-section">
                <p>{tMailboxViews("emptyTrashCount", { count: trashCount })}</p>
                <p className="quiet">{tMailboxViews("deleteForeverNote")}</p>
              </section>
              {emptyTrashError ? (
                <Banner tone="warning">{emptyTrashError}</Banner>
              ) : null}
            </div>
            <div className="om-sheet-footer">
              <button
                type="button"
                className="om-button om-button-secondary"
                disabled={emptyTrashBusy}
                onClick={() => {
                  setEmptyingTrash(false);
                  setEmptyTrashError(null);
                }}
              >
                {tMailboxViews("cancel")}
              </button>
              <button
                type="button"
                className="om-button om-button-danger"
                disabled={emptyTrashBusy || trashCount === 0}
                onClick={() => void emptyTrash()}
              >
                {emptyTrashBusy ? tMailboxViews("deleting") : tMailboxViews("emptyTrash")}
              </button>
            </div>
          </aside>
        </>
      ) : null}
    </>
  );
}
type IdleWindow = Window &
  typeof globalThis & {
    requestIdleCallback?: (
      callback: () => void,
      options?: { timeout?: number },
    ) => number;
    cancelIdleCallback?: (id: number) => void;
  };
function scheduleInboxIdle(callback: () => void) {
  if (typeof window === "undefined") return () => undefined;
  const idleWindow = window as IdleWindow;
  if (typeof idleWindow.requestIdleCallback === "function") {
    const id = idleWindow.requestIdleCallback(callback, { timeout: 1000 });
    return () => idleWindow.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(callback, 0);
  return () => window.clearTimeout(id);
}
function candidateInboxPrefetchQueries(
  active: InboxQuery,
  statuses: string[],
  categories: string[],
  labels: EmailLabelWithCounts[],
) {
  const statusIsSelected = (status: MailStatus) => statuses.includes(status) || statuses.includes("!" + status);
  const statusOrder = [
    ...visibleMailStatuses.filter(statusIsSelected),
    ...visibleMailStatuses.filter(status => !statusIsSelected(status)),
  ];
  const statusQueries = statusOrder.map(status =>
    inboxQueryForChipSelections(active, cycleInboxChip(statuses, status), categories));
  const customLabels = labels.filter(label => label.kind === "custom");
  const categoryIsSelected = (label: EmailLabelWithCounts) =>
    categories.includes(label.slug) || categories.includes("!" + label.slug);
  const categoryOrder = [
    ...customLabels.filter(categoryIsSelected),
    ...(categories.length < MAX_INBOX_CATEGORIES
      ? customLabels.filter(label => label.isPinned && !categoryIsSelected(label))
      : []),
  ];
  const categoryQueries = categoryOrder.map(label =>
    inboxQueryForChipSelections(active, statuses, cycleInboxChip(categories, label.slug)));
  const candidates = [
    inboxQueryForChipSelections(active, [], categories),
    inboxQueryForChipSelections(active, statuses, []),
    ...statusQueries.flatMap((query, index) => categoryQueries[index] ? [query, categoryQueries[index]] : [query]),
  ];

  const seen = new Set([inboxCacheKey(active)]);
  return candidates
    .filter((query) => {
      const key = inboxCacheKey(query);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 8);
}
export { countForLabel } from "./inbox/category-rail";
export { EmailThreadTimeline } from "./inbox/email-thread";
