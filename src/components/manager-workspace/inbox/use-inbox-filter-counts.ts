import { useLocale, useTranslations } from "next-intl";
import { inboxQueueTotals } from "@/lib/inbox-queues";
import type { InboxViewCounts, MailStatus } from "@/lib/types";

export type InboxFilterCount = { text: string; description: string };

/** Both filter layouts show unread counts. Keep the exact total in the description. */
export function useInboxFilterCounts(unreadCounts: InboxViewCounts | null, totals?: InboxViewCounts | null) {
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
    category(unread: number) {
      return format(Math.max(0, unread), null);
    },
  };
}
