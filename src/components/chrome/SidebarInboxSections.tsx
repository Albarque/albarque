"use client";
import { useEffect, useMemo, useState } from "react";
import { onChange } from "@/lib/change-events";
import { navigateClient } from "@/lib/client-navigation";
import { useProductTransport } from "@/lib/product-transport/context";
import type { EmailLabelWithCounts, InboxViewCounts } from "@/lib/types";
import { getCachedInboxLabels, warmInboxLabels } from "../manager-workspace/inbox-cache";
import { InboxFolderNav } from "../manager-workspace/inbox/inbox-folder-nav";
import { ProviderFolderNav } from "../manager-workspace/inbox/provider-folder-nav";
import { folderSearchQuery } from "@/lib/mail-folders-client";
import { inboxEffectivePicks, inboxMailStatuses, inboxViewQuery, backFromOnlyInboxCategory, inboxOnlyViewScope, inboxSelectionTarget, readInboxChipSelections, recentPicksBeforeClick, saveInboxChipSelections, setPicksBeforeClick, showOnlyInboxCategory } from "@/lib/inbox-view-selection";
import { useInboxLeftOut, useInboxOnlyView, useSidebarInboxAccounts, useSidebarMailbox } from "@/lib/use-inbox-view-selection";
import { SidebarMailboxes } from "./SidebarMailboxes";
/**
 * Mail status and categories in the sidebar while the Inbox page is not showing its own list.
 * Picking one opens the Inbox on it.
 */
export function SidebarInboxSections({ userId, counts, unreadCounts }: {
  userId: string;
  counts: InboxViewCounts | null;
  unreadCounts: InboxViewCounts | null;
}) {
  const transport = useProductTransport();
  // While the Inbox page shows another mailbox (Sent, Trash…), a pick goes back to the Inbox by address.
  const otherMailbox = Boolean(useSidebarMailbox());
  // Picks belong to the Inbox page's account filter while it shows another mailbox, as on the Inbox
  // page itself; off it the Inbox opens on all accounts ("").
  const accountKey = useSidebarInboxAccounts();
  const leftOut = useInboxLeftOut();
  const query = useMemo(() => {
    const picks = inboxEffectivePicks({ statuses: [], categories: [] }, leftOut, "");
    return inboxViewQuery(inboxMailStatuses(null, picks), picks, {
      accountIds: accountKey ? accountKey.split(",") : [], snoozed: false, muted: false,
      flag: "all", flagged: false, unread: false, priority: "all", q: "", sort: "newest",
    });
  }, [accountKey, leftOut]);
  const [labels, setLabels] = useState<EmailLabelWithCounts[]>(() => getCachedInboxLabels(userId) ?? []);

  useEffect(() => {
    let live = true;
    const refresh = () => {
      const cached = getCachedInboxLabels(userId);
      if (cached) setLabels(cached);
      void warmInboxLabels(transport, userId).then(next => { if (live) setLabels(next); }).catch(() => undefined);
    };
    refresh();
    const stopMailChanges = onChange("emailConversation", refresh);
    return () => { live = false; stopMailChanges(); };
  }, [transport, userId]);

  function open(statuses: string[], categories: string[]) {
    // This list shows no picks, so the ones a double-click returns to are the Inbox's saved ones.
    const saved = readInboxChipSelections(userId, accountKey);
    setPicksBeforeClick({ statuses: saved?.statuses ?? [], categories: saved?.categories ?? [] });
    saveInboxChipSelections(userId, accountKey, statuses, categories);
    navigateClient(inboxSelectionTarget({ statuses, categories }, otherMailbox, accountKey));
  }

  // Off the Inbox page the list shows no picks, so "only this" remembers the Inbox's own.
  const onlyView = useInboxOnlyView();
  // The sidebar opens the Inbox within that account filter, so only picks from that scope carry over.
  const scope = inboxOnlyViewScope(userId, accountKey);
  function showOnly(category: string, _before: unknown, doubleClick?: boolean) {
    // A double-click's first click already saved the category; the picks before it are the ones to keep.
    // A menu pick starts from the Inbox's saved picks; a double-click from those before its first click.
    const saved = (doubleClick ? recentPicksBeforeClick() : null) ?? readInboxChipSelections(userId, accountKey);
    showOnlyInboxCategory(scope, category, { statuses: saved?.statuses ?? [], categories: saved?.categories ?? [] });
    open([], [category]);
  }

  function back() {
    const before = backFromOnlyInboxCategory(scope);
    if (before) open(before.statuses, before.categories);
  }

  function openFolder(folderId: string | null) {
    if (!folderId) return;
    const q = folderSearchQuery(folderId);
    saveInboxChipSelections(userId, accountKey, [], []);
    navigateClient(inboxSelectionTarget({ statuses: [], categories: [], q }, otherMailbox, accountKey));
  }

  function manage(category?: string) {
    navigateClient(category ? `/inbox?manage=categories&manageCategory=${encodeURIComponent(category)}` : "/inbox?manage=categories");
  }

  return <>
  <InboxFolderNav
    statuses={[]}
    categories={[]}
    labels={labels}
    categoryScope={{ query, userId, mailInbox: transport.mailInbox }}
    counts={unreadCounts}
    openCounts={counts}
    onStatuses={next => open(next, [])}
    onCategories={next => open([], next)}
    onIntent={() => undefined}
    onManage={() => manage()}
    onCreate={() => manage("new")}
    onlyCategory={onlyView?.accountKey === scope ? onlyView.category : null}
    onOnly={showOnly}
    onBack={back}
  />
  <SidebarMailboxes spamUnread={unreadCounts?.spam} />
  <ProviderFolderNav activeFolderId={null} onPick={openFolder} />
  </>;
}
