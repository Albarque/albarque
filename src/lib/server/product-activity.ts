import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "./supabase-admin";
/**
 * First-run measurement (plan: day-one payoff). Records event names, the user and the time only,
 * never mail content. Recording never fails the action that triggered it.
 */
export type ProductEventKind = "account_created" | "mailbox_connected" | "recent_sort_requested";
type Db = Pick<SupabaseClient, "rpc">;
/** Once-per-account events; repeats are ignored by the database. */
export async function recordProductEvent(userId: string, kind: ProductEventKind, db: Db = createSupabaseAdmin()) {
  try {
    const { error } = await db.rpc("om_record_product_event", { p_user: userId, p_kind: kind });
    if (error) throw new Error(error.message);
  } catch (error) {
    console.warn("[product-activity] could not record event", { kind, message: error instanceof Error ? error.message : String(error) });
  }
}
/** One row per user per UTC day; keeps the first time that day Today showed mail rows. */
export async function recordTodayVisit(userId: string, mailRows: boolean, db: Db = createSupabaseAdmin()) {
  const { error } = await db.rpc("om_record_today_visit", { p_user: userId, p_mail_rows: mailRows });
  if (error) throw new Error(error.message);
}
