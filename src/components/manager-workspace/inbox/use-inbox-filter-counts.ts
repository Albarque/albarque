import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inboxQueueTotals } from "@/lib/inbox-queues";
import { MAX_INBOX_CATEGORY_TOKENS, type InboxQuery } from "@/lib/inbox-query";
import type { EmailLabelWithCounts, InboxMessageListItem, InboxViewCounts, MailStatus } from "@/lib/types";
import type { InboxReadApis } from "../inbox-cache";

export type CategoryCountScope = {
  userId: string;
  query: InboxQuery;
  messages?: InboxMessageListItem[];
  savingReadState?: boolean;
  mailInbox: Pick<InboxReadApis["mailInbox"], "getInboxCountSnapshot">;
};

/** A category is an alternative to the other positive picks. Keep the exclusions and all other filters. */
function useCategoryUnread(scope: CategoryCountScope | undefined, labels: EmailLabelWithCounts[], counts: InboxViewCounts | null) {
  const query = scope?.query;
  const mailInbox = scope?.mailInbox;
  const userId = scope?.userId;
  const messages = scope?.messages;
  const savingReadState = scope?.savingReadState;
  const included = query?.category.filter(token => !token.startsWith("!")) ?? [];
  const selected = included.length === 1 ? included[0] : undefined;
  const pending = labels.filter(label => label.slug !== selected).map(label => label.slug).join("\n");
  const [result, setResult] = useState<{
    query: InboxQuery;
    userId: string;
    values: Map<string, { unread: InboxViewCounts; baseline: Map<string, boolean> }>;
  } | null>(null);

  useEffect(() => {
    if (savingReadState || !query || !userId || !mailInbox || !counts || !pending || !query.workflows.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    const excluded = query.category.filter(token => token.startsWith("!"));
    // Let the active list load first. Limit background work even when Show all is open.
    async function load(current: InboxQuery, owner: string, api: CategoryCountScope["mailInbox"]) {
      const baseline = new Map(messages?.map(message => [message.id, message.isUnread === true]));
      for (const slug of pending.split("\n")) {
        if (signal.aborted) return;
        const category = [slug, ...excluded.filter(token => token !== "!" + slug)];
        if (category.length > MAX_INBOX_CATEGORY_TOKENS) continue;
        try {
          const snapshot = await api.getInboxCountSnapshot({ ...current, category }, signal);
          if (signal.aborted) return;
          setResult(previous => {
            const same = previous?.query === current && previous.userId === owner;
            const values = new Map(same ? previous.values : undefined);
            values.set(slug, { unread: snapshot.unreadCounts, baseline });
            return { query: current, userId: owner, values };
          });
        } catch {
          // An unavailable category count must never fall back to the mailbox-wide number.
        }
      }
    }
    const timer = window.setTimeout(() => void load(query, userId, mailInbox), 120);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, userId, mailInbox, counts, pending, messages, savingReadState]);

  return (label: EmailLabelWithCounts) => {
    if (!query) return null;
    if (!query.workflows.length) return 0;
    const scoped = result?.query === query && result.userId === userId ? result.values.get(label.slug) : null;
    // The active count already includes optimistic changes. For alternatives, apply only
    // changes to rows in this snapshot until fresh counts arrive or the save rolls back.
    if (label.slug === selected) return inboxQueueTotals(query.workflows, null, counts, true).unread;
    if (!scoped) return null;
    const unread = inboxQueueTotals(query.workflows, null, scoped.unread, true).unread;
    if (unread === null || !messages) return unread;
    return messages.reduce((total, message) => {
      const before = scoped.baseline.get(message.id);
      if (before === undefined || before === (message.isUnread === true)) return total;
      const applied = message.triage?.labels?.some(item => item.id === label.id &&
        (item.assignmentState === undefined || item.assignmentState === "applied"));
      return applied ? total + (before ? -1 : 1) : total;
    }, unread);
  };
}

export type InboxFilterCount = { text: string; description: string };

/** Both filter layouts show unread counts. Keep the exact total in the description. */
export function useInboxFilterCounts(unreadCounts: InboxViewCounts | null, totals: InboxViewCounts | null | undefined, scope: CategoryCountScope | undefined, labels: EmailLabelWithCounts[]) {
  const categoryUnread = useCategoryUnread(scope, labels, unreadCounts);
  const locale = useLocale();
  const t = useTranslations("inbox.queues");
  function format(unread: number | null, total: number | null): InboxFilterCount {
    if (unread === null) return { text: "—", description: t("loading") };
    return {
      text: unread > 999 ? "999+" : unread.toLocaleString(locale),
      description: total === null ? t("unreadCount", { count: unread }) : t("unreadOfTotal", { unread, total }),
    };
  }
  return {
    status(status: MailStatus) {
      const { unread, matching } = inboxQueueTotals([status], totals ?? null, unreadCounts, false);
      return format(unread, matching);
    },
    category(label: EmailLabelWithCounts) {
      const unread = categoryUnread(label);
      return format(unread === null ? null : Math.max(0, unread), null);
    },
  };
}
