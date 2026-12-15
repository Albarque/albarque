import type { SupabaseClient } from "@supabase/supabase-js";
import type { SuggestionDuplicateGroup } from "@/lib/suggestion-identity";
type Db = Pick<SupabaseClient, "from"> & Partial<Pick<SupabaseClient, "rpc">>;
export async function canonicalSuggestionId(userId: string, id: string, db: Db) {
  if (!db.rpc) return id;
  const result = await db.rpc("om_suggestion_canonical", {p_user_id: userId, p_id: id});
  if (result?.error) throw new Error(result.error.message);
  return typeof result?.data === "string" && /^[0-9a-f-]{36}$/i.test(result.data) ? result.data : id;
}
export async function suggestionReviewGroups(userId: string, ids: string[], db: Db) {
  const groups = new Map<string, SuggestionDuplicateGroup>();
  if (!db.rpc || !ids.length) return groups;
  const result = await db.rpc("om_suggestion_review_groups", {p_user_id: userId, p_ids: ids});
  if (result?.error) throw new Error(result.error.message);
  for (const row of result?.data ?? []) {
    if (row.group) groups.set(row.proposalId, row.group);
  }
  return groups;
}
