import type { EmailTriagePriority, InboxViewCounts, MailStatus } from "@/lib/types";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { conversationInboxCategoryTokens, inboxAccountIds, storedInboxWorkflows } from "@/lib/inbox-query";
import { decodeEmailSearch } from "@/lib/email-search";
import type { Json } from "@/lib/supabase/database.types";
export type InboxCountFilters = {
  accountId?: string;
  accountIds?: string[];
  workflows: MailStatus[];
  priority?: EmailTriagePriority;
  flag?: string;
  flagged?: boolean;
  label?: string[];
  query?: string;
  includeOutgoing?: boolean;
  conversations?: boolean;
  /** Only snoozed conversations. Needs `conversations`. */
  snoozed?: boolean;
  /** Only muted conversations. Needs `conversations`. */
  muted?: boolean;
};
export type InboxCountBundle = {
  counts: InboxViewCounts;
  unreadCounts: InboxViewCounts;
  hasPinned: boolean;
  hasUnpinned: boolean;
};
export function emptyCounts(): InboxViewCounts {
  return { suggestions: 0, important: 0, waiting: 0, fyi: 0, done: 0, spam: 0, trash: 0 };
}
function normalizeCounts(value: unknown): InboxViewCounts {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const base = emptyCounts();
  for (const key of Object.keys(base) as Array<keyof InboxViewCounts>) {
    const count = Number(source[key]);
    base[key] = Number.isFinite(count) ? count : 0;
  }
  return base;
}
export async function getInboxCountBundle(
  userId: string,
  filters: InboxCountFilters,
  db = createSupabaseAdmin()
): Promise<InboxCountBundle> {
  const accountIds = inboxAccountIds(filters);
  const search = decodeEmailSearch(filters.query ?? "");
  if (!search) throw new Error("Invalid search conditions.");
  if (filters.conversations) {
    const spec = { ...search.spec, ...(filters.snoozed ? { snoozed: true } : {}), ...(filters.muted ? { muted: true } : {}) };
    const { data, error } = await db.rpc("om_conversation_inbox_counts", { p_user: userId, p_workflows: storedInboxWorkflows(filters.workflows), p_categories: conversationInboxCategoryTokens(filters.label), p_spec: spec as Json, p_accounts: accountIds, p_priority: filters.priority ?? null, p_flag: filters.flag ?? null, p_flagged: filters.flagged === true, p_include_outgoing: filters.includeOutgoing === true });
    if (error) throw new Error(error.message);
    const value = data as Record<string, unknown>;
    return { counts: normalizeCounts(value?.counts), unreadCounts: normalizeCounts(value?.unreadCounts), hasPinned: value?.hasPinned === true, hasUnpinned: value?.hasUnpinned === true };
  }
  if (search.structured) {
    const { data, error } = await db.rpc("om_search_inbox_counts", {
      p_user_id: userId, p_workflows: storedInboxWorkflows(filters.workflows), p_categories: filters.label ?? [],
      p_spec: search.spec as Json, p_account_ids: accountIds,
      p_priority: filters.priority ?? null, p_flag: filters.flag ?? null,
      p_flagged: filters.flagged === true, p_include_outgoing: filters.includeOutgoing === true
    });
    if (error) throw new Error(error.message);
    const payload = data && typeof data === "object" ? data as Record<string, unknown> : {};
    return { counts: normalizeCounts(payload.counts), unreadCounts: normalizeCounts(payload.unreadCounts), hasPinned: payload.hasPinned === true, hasUnpinned: payload.hasUnpinned === true };
  }
  if (accountIds.length > 1) {
    // Each stored message belongs to one account, so these scopes are disjoint.
    const result: InboxCountBundle = { counts: emptyCounts(), unreadCounts: emptyCounts(), hasPinned: false, hasUnpinned: false };
    for (let offset = 0; offset < accountIds.length; offset += 5) {
      const bundles = await Promise.all(accountIds.slice(offset, offset + 5).map(accountId => getInboxCountBundle(userId, { ...filters, accountIds: undefined, accountId }, db)));
      for (const bundle of bundles) {
        for (const key of Object.keys(result.counts) as Array<keyof InboxViewCounts>) {
          result.counts[key] += bundle.counts[key];
          result.unreadCounts[key] += bundle.unreadCounts[key];
        }
        result.hasPinned ||= bundle.hasPinned;
        result.hasUnpinned ||= bundle.hasUnpinned;
      }
    }
    return result;
  }
  const accountId = accountIds[0];
  const normalizedQuery = filters.query?.trim().replace(/\s+/g, " ").replace(/[%,()]/g, " ").trim().slice(0, 120) || null;
  const labels = filters.label && filters.label.length > 0 ? Array.from(new Set(filters.label)) : [];
  const workflows = storedInboxWorkflows(filters.workflows);
  const { data, error } = await db.rpc(accountId ? "om_account_inbox_count_bundle" : "om_inbox_scoped_count_bundle", {
    ...(accountId ? {p_account_id:accountId} : {}),
    p_user_id: userId,
    p_workflows: workflows,
    p_categories: labels,
    p_priority: filters.priority ?? null,
    p_flag: filters.flag ?? null,
    p_flagged: filters.flagged === true,
    p_query: normalizedQuery,
    p_include_outgoing: filters.includeOutgoing === true
  });
  if (error) throw new Error(error.message);
  const payload = data && typeof data === "object" ? data as Record<string, unknown> : {};
  return {
    counts: normalizeCounts(payload.counts),
    unreadCounts: normalizeCounts(payload.unreadCounts),
    hasPinned: payload.hasPinned === true,
    hasUnpinned: payload.hasUnpinned === true
  };
}
