import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { inboxQueueTotals } from "@/lib/inbox-queues";
import { MAX_INBOX_CATEGORY_TOKENS, type InboxQuery } from "@/lib/inbox-query";
import type { EmailLabelWithCounts, InboxViewCounts, MailStatus } from "@/lib/types";
import type { InboxReadApis } from "../inbox-cache";

export type CategoryCountScope = {
  userId: string;
  query: InboxQuery;
  mailInbox: Pick<InboxReadApis["mailInbox"], "getInboxCountSnapshot">;
};

/** A category is an alternative to the other positive picks. Keep the exclusions and all other filters. */
function useCategoryUnread(scope: CategoryCountScope | undefined, labels: EmailLabelWithCounts[], counts: InboxViewCounts | null) {
  const query = scope?.query;
  const mailInbox = scope?.mailInbox;
  const userId = scope?.userId;
  const included = query?.category.filter(token => !token.startsWith("!")) ?? [];
  const selected = included.length === 1 ? included[0] : undefined;
  const pending = labels.filter(label => label.slug !== selected).map(label => label.slug).join("\n");
  const [result, setResult] = useState<{
    query: InboxQuery;
    userId: string;
    values: Map<string, InboxViewCounts>;
  } | null>(null);

  useEffect(() => {
    if (!query || !userId || !mailInbox || !counts || !pending || !query.workflows.length) return;
    const controller = new AbortController();
    const { signal } = controller;
    const excluded = query.category.filter(token => token.startsWith("!"));
    // Let the active list load first. Limit background work even when Show all is open.
    async function load(current: InboxQuery, owner: string, api: CategoryCountScope["mailInbox"]) {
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
            values.set(slug, snapshot.unreadCounts);
            return { query: current, userId: owner, values };
          });
        } catch {
          // An unavailable category count must never fall back to the mailbox-wide number.
        }
      }
    }
    const timer = window.setTimeout(() => void load(query, userId, mailInbox), 120);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, userId, mailInbox, counts, pending]);

  return (label: EmailLabelWithCounts) => {
    if (!query) return null;
    if (!query.workflows.length) return 0;
    const scoped = result?.query === query && result.userId === userId ? result.values.get(label.slug) : null;
    return inboxQueueTotals(query.workflows, null, label.slug === selected ? counts : scoped ?? null, true).unread;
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
