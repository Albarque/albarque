import { processMailingListScan } from "./mailing-lists";
import { syncMailAccount } from "./mail-sync";
import { createSupabaseAdmin } from "./supabase-admin";
/**
 * The one mail-sync drain (ADR-0004). The protected `/api/internal/mail-sync`
 * route runs a single step; the host Background drain runs steps until the queue
 * is empty. Selection, the rollout gates and the mailing-list scan fallback live
 * here so the two callers cannot diverge.
 */
const DUE_AFTER_MS = 60_000;
/** Concurrent due mailboxes synced per drain step on the host. */
export const MAIL_SYNC_BATCH_SIZE = 10;
export type MailSyncStepResult = { id: string; error?: "retry_or_reconnect" } & Record<string, unknown>;
export type MailSyncStep = { enabled: false } | { enabled: true; results: MailSyncStepResult[] };
type Env = Record<string, string | undefined>;
/**
 * Syncs the most overdue connected mailboxes (up to `batchSize`, default 1 for
 * single-step route calls), or, when none is due, advances one queued mailing-list
 * scan. A mailbox failure is reported in its result and its stored retry or reconnect
 * state controls recovery; only a failed selection throws.
 */
export async function runMailSyncStep(env: Env = process.env, now: () => number = Date.now, batchSize = 1): Promise<MailSyncStep> {
  if (env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true") return { enabled: false };
  const limit = Number.isFinite(batchSize) ? Math.min(Math.max(Math.floor(batchSize), 1), 50) : 1;
  let due = createSupabaseAdmin()
    .from("email_accounts")
    .select("id,user_id")
    .eq("status", "connected").eq("enabled", true)
    .or(`last_sync_at.is.null,last_sync_at.lte.${new Date(now() - DUE_AFTER_MS).toISOString()}`)
    .neq("transport", "legacy_smtp")
    .or(`retry_at.is.null,retry_at.lte.${new Date(now()).toISOString()}`)
    .order("last_sync_at", { ascending: true, nullsFirst: true })
    .limit(limit);
  if (env.ALBARQUE_ADDITIONAL_EMAIL_PROVIDERS !== "true") due = due.eq("provider", "gmail");
  const { data, error } = await due;
  if (error) throw new Error("MAIL_SYNC_SELECTION_UNAVAILABLE");

  // Keep normal receiving ahead of optional historical discovery.
  if (!data?.length) {
    const { data: scan } = await createSupabaseAdmin().from("email_mailing_list_scans").select("user_id,account_id")
      .in("status", ["queued", "running"]).order("updated_at").limit(1).maybeSingle();
    if (!scan) return { enabled: true, results: [] };
    try {
      return { enabled: true, results: [{ id: scan.account_id, ...(await processMailingListScan(scan.user_id, scan.account_id)) }] };
    } catch {
      return { enabled: true, results: [{ id: scan.account_id, error: "retry_or_reconnect" }] };
    }
  }

  const results = await Promise.all(data.map(async (account): Promise<MailSyncStepResult> => {
    try {
      const result = await syncMailAccount(account.user_id, account.id);
      // A first import or a burst: keep going at once instead of waiting for the next turn.
      // Back-dating the pass by the due interval makes it due again while the panel still
      // shows that a sync succeeded; clearing it read as "Not recorded" for the whole import.
      if (result.more) {
        await createSupabaseAdmin().from("email_accounts").update({ last_sync_at: new Date(now() - DUE_AFTER_MS).toISOString() })
          .eq("id", account.id).eq("user_id", account.user_id).eq("status", "connected");
      }
      return { id: account.id, ...result };
    } catch {
      return { id: account.id, error: "retry_or_reconnect" };
    }
  }));
  return { enabled: true, results };
}
/**
 * Runs steps until no mailbox or scan is due, `maxSteps` is reached, or the
 * signal aborts. A failed mailbox does not hold up the others, but the drain
 * ends as soon as a mailbox comes round a second time: that means its failure
 * left it due (a busy lease, say), and retrying it in a tight loop helps nobody.
 */
export async function drainMailSync(
  signal?: AbortSignal,
  step: () => Promise<MailSyncStep> = () => runMailSyncStep(process.env, Date.now, MAIL_SYNC_BATCH_SIZE),
  maxSteps = Number.POSITIVE_INFINITY,
): Promise<{ processed: number; failed: number }> {
  let processed = 0, failed = 0;
  const failedIds = new Set<string>();
  for (let index = 0; index < maxSteps && !signal?.aborted; index++) {
    const outcome = await step();
    if (!outcome.enabled) throw new Error("MAIL_SYNC_DISABLED");
    if (!outcome.results.length) break;
    if (outcome.results.some((result) => failedIds.has(result.id))) break;
    processed += outcome.results.length;
    for (const result of outcome.results) if (result.error) { failed++; failedIds.add(result.id); }
  }
  return { processed, failed };
}
