import { createSupabaseAdmin } from "./supabase-admin";
import type { ApprovalList } from "@/lib/approval-inbox";
type Db = ReturnType<typeof createSupabaseAdmin>;
const views = new Set(["attention", "suggestions", "suggested", "later", "history"]);
class ApprovalInputError extends Error {}
export async function listApprovalInbox(
  userId: string,
  params: URLSearchParams,
  db: Db = createSupabaseAdmin(),
): Promise<ApprovalList> {
  const view = params.get("view") ?? "attention";
  const cursor = params.get("cursor") ?? "0";
  if (!views.has(view) || !/^\d{1,8}$/.test(cursor))
    throw new ApprovalInputError("Invalid approval view or cursor.");
  const search = params.get("search") ?? "";
  const type = params.get("type") ?? "";
  if (search.length > 200 || type.length > 80)
    throw new ApprovalInputError("Filter is too long.");
  const destination = params.get("destination");
  if (destination && !["relationships", "work", "knowledge", "inbox"].includes(destination)) throw new ApprovalInputError("Invalid review destination.");
  const { data, error } = await db.rpc(destination ? "om_contextual_review_list" : "om_approval_list", {
    ...(destination ? { p_destination: destination } : {}),
    p_user_id: userId,
    p_view: view,
    p_search: search,
    p_type: type,
    p_offset: Number(cursor),
    p_limit: 30,
  });
  if (error) throw new Error(error.message);
  const result = data as Omit<ApprovalList, "nextCursor">;
  return {
    ...result,
    nextCursor:
      Number(cursor) + result.items.length < result.total
        ? String(Number(cursor) + result.items.length)
        : null,
  };
}
