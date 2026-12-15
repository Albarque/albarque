import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import type { EmailLabelCounts, EmailLabelSummary, InboxViewCounts } from "@/lib/types";
type EmailLabelCountsRow = {
  label_id: string;
  inbox?: number | null;
  unread?: number | null;
  actionable_unread?: number | null;
  done?: number | null;
  suggested?: number | null;
  suggestions?: number | null;
  important?: number | null;
  waiting?: number | null;
  fyi?: number | null;
  spam?: number | null;
  trash?: number | null;
  unread_suggestions?: number | null;
  unread_important?: number | null;
  unread_waiting?: number | null;
  unread_fyi?: number | null;
  unread_done?: number | null;
  unread_spam?: number | null;
  unread_trash?: number | null;
};
const unreadViewColumns = [
  "unread_suggestions",
  "unread_important",
  "unread_waiting",
  "unread_fyi",
  "unread_done",
  "unread_spam",
  "unread_trash"
] as const;
export async function getEmailLabelCounts(
  userId: string,
  labels: EmailLabelSummary[]
): Promise<Map<string, EmailLabelCounts>> {
  const db = createSupabaseAdmin();
  const result = new Map<string, EmailLabelCounts>();
  if (labels.length === 0) return result;

  const labelIds = labels.map((label) => label.id);

  const { data, error } = await db.rpc("om_email_label_counts", {
    p_user_id: userId,
    p_label_ids: labelIds
  });

  if (error) throw new Error(error.message);

  for (const row of (data ?? []) as EmailLabelCountsRow[]) {
    if (unreadViewColumns.some((column) => row[column] === undefined)) {
      throw new Error("Category unread workflow counts are unavailable. Apply migration 20260731090000_email_label_unread_workflow_counts.sql before deploying this Inbox build.");
    }
    result.set(row.label_id, mapEmailLabelCountsRow(row));
  }

  return result;
}
export function emptyEmailLabelCounts(): EmailLabelCounts {
  return {
    inbox: 0,
    unread: 0,
    unreadViews: emptyInboxViewCounts(),
    actionableUnread: 0,
    done: 0,
    suggested: 0,
    views: emptyInboxViewCounts()
  };
}
function mapEmailLabelCountsRow(row: EmailLabelCountsRow): EmailLabelCounts {
  const inbox = countValue(row.inbox);
  const unread = countValue(row.unread);
  const actionableUnread = countValue(row.actionable_unread);
  const done = countValue(row.done);
  const suggested = countValue(row.suggested);
  const views: InboxViewCounts = {
    suggestions: countValue(row.suggestions),
    important: countValue(row.important),
    waiting: countValue(row.waiting),
    fyi: countValue(row.fyi),
    done,
    spam: countValue(row.spam),
    trash: countValue(row.trash)
  };
  const unreadViews: InboxViewCounts = {
    suggestions: countValue(row.unread_suggestions),
    important: countValue(row.unread_important),
    waiting: countValue(row.unread_waiting),
    fyi: countValue(row.unread_fyi),
    done: countValue(row.unread_done),
    spam: countValue(row.unread_spam),
    trash: countValue(row.unread_trash)
  };
  return {
    inbox,
    unread,
    unreadViews,
    actionableUnread,
    done,
    suggested,
    views
  };
}
function emptyInboxViewCounts(): InboxViewCounts {
  return {
    suggestions: 0,
    important: 0,
    waiting: 0,
    fyi: 0,
    done: 0,
    spam: 0,
    trash: 0
  };
}
function countValue(value: number | null | undefined) {
  return Number(value ?? 0);
}
