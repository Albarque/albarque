import { createSupabaseAdmin } from "./supabase-admin";
import { MailAccountError, type StoredMailAccount } from "./mail-accounts";
import type { MailAction, MailActionHint, MailAdapter, MailFolder, MailLanding } from "./mail-adapters";
type Db = ReturnType<typeof createSupabaseAdmin>;
/** A queued change: a mailbox action, or a move into one of the account's folders. */
export type QueuedMailboxAction = MailAction | "move";
/** Changes of one group replace each other: the newest wins. */
export function mailboxActionGroup(action: QueuedMailboxAction): "location" | "read" | "flag" {
  if (action === "read" || action === "unread") return "read";
  if (action === "flag" || action === "unflag") return "flag";
  return "location";
}
/**
 * How long a change keeps being retried through temporary failures (an offline network, a busy
 * or failing provider). Older changes are given up; the next sync settles the message from the
 * mailbox. A count of tries would give up within a few hours of a provider outage.
 */
export const QUEUED_CHANGE_RETRY_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** The account is busy: a sync or another change holds its lease. */
export function mailboxLeaseUnavailable(error: unknown) {
  return error instanceof MailAccountError && error.code === "MAIL_ACCOUNT_LEASE_UNAVAILABLE";
}
/** A failure worth trying again later: the network, a timeout, a limit, the provider's own trouble. */
export function transientMailboxFailure(error: unknown) {
  if (mailboxLeaseUnavailable(error)) return true;
  if (error instanceof MailAccountError) return error.status === 429 || error.status === 503 || error.status === 502 || (error.providerStatus ?? 0) >= 500 || error.providerStatus === 429;
  return true;
}
/** Whether a queued change that just failed should be tried again later. */
export function retryQueuedMailboxChange(failure: unknown, createdAt: string | null | undefined, now = Date.now()) {
  if (!transientMailboxFailure(failure)) return false;
  const queuedAt = createdAt ? Date.parse(createdAt) : Number.NaN;
  return !Number.isFinite(queuedAt) || now - queuedAt < QUEUED_CHANGE_RETRY_WINDOW_MS;
}
/**
 * Records a change that already applies in Albarque so it reaches the mailbox later: on the
 * account's next sync pass, or with its next mailbox action. A newer change of the same kind
 * replaces an older one.
 */
export async function queueMailboxActions(
  userId: string,
  rows: Array<{ accountId: string; messageId: string; action: QueuedMailboxAction; folderId?: string | null }>,
  db: Db = createSupabaseAdmin(),
) {
  if (!rows.length) return;
  const now = new Date().toISOString();
  const { error } = await db.from("email_mailbox_actions").upsert(
    rows.map((row) => ({
      user_id: userId,
      account_id: row.accountId,
      message_id: row.messageId,
      action_group: mailboxActionGroup(row.action),
      action: row.action,
      folder_id: row.folderId ?? null,
      attempts: 0,
      last_error: null,
      next_attempt_at: now,
      updated_at: now,
    })),
    { onConflict: "account_id,message_id,action_group" },
  );
  if (error) throw new Error("Unable to save the mailbox change for later.");
}
type Mapping = { provider_id: string; removed: boolean; folder: MailFolder };
/** Where the account holds the message: its provider id, its folder, and whether the provider removed it. */
export async function loadMailboxMapping(db: Db, userId: string, accountId: string, messageId: string): Promise<Mapping | null> {
  const { data, error } = await db
    .from("email_provider_messages")
    .select("provider_id,removed,email_account_folders!inner(provider_id,name,role)")
    .eq("user_id", userId)
    .eq("account_id", accountId)
    .eq("message_id", messageId)
    .order("removed", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw new MailAccountError("Synchronize this account before applying mailbox actions.", 409);
  if (!data) return null;
  const folder = data.email_account_folders as unknown as { provider_id: string; name: string; role: string };
  return { provider_id: data.provider_id, removed: Boolean(data.removed), folder: { id: folder.provider_id, name: folder.name, role: folder.role } };
}
/** Points the stored copy at the folder a move put it in, when the mailbox gave it a new id. */
async function recordLanding(db: Db, userId: string, accountId: string, previousProviderId: string, landing: MailLanding) {
  try {
    const folder = await db.from("email_account_folders").select("id").eq("user_id", userId)
      .eq("account_id", accountId).eq("provider_id", landing.folderId).maybeSingle();
    if (folder.error || !folder.data) return;
    await db.from("email_provider_messages").update({ provider_id: landing.id, folder_id: (folder.data as { id: string }).id, removed: false })
      .eq("user_id", userId).eq("account_id", accountId).eq("provider_id", previousProviderId);
  } catch {
    // The next sync of that folder records it.
  }
}
/**
 * Sends one change to the mailbox with an adapter that already holds the account's lease.
 * Returns "local" when there is nothing in the mailbox to change.
 */
export async function applyMailboxAction(
  db: Db,
  account: Pick<StoredMailAccount, "id" | "user_id">,
  adapter: MailAdapter,
  messageId: string,
  action: QueuedMailboxAction,
  folderId?: string | null,
): Promise<"done" | "local"> {
  const userId = account.user_id;
  const mapping = await loadMailboxMapping(db, userId, account.id, messageId);
  if (!mapping) {
    // A flag is Albarque's own marker first; with no mailbox copy to mirror, it stays local.
    if (action === "flag" || action === "unflag") return "local";
    throw new MailAccountError("Synchronize this account before applying mailbox actions.", 409);
  }
  if (action === "move") {
    if (!folderId || !adapter.moveToFolder) return "local";
    const target = await db.from("email_account_folders").select("provider_id,name,role").eq("user_id", userId).eq("id", folderId).maybeSingle();
    if (target.error || !target.data || mapping.removed) return "local";
    const destination = target.data as { provider_id: string; name: string; role: string };
    const landed = await adapter.moveToFolder(mapping.folder, mapping.provider_id, { id: destination.provider_id, name: destination.name, role: destination.role });
    if (landed && destination.role !== "label") await recordLanding(db, userId, account.id, mapping.provider_id, { id: landed, folderId: destination.provider_id });
    return "done";
  }
  // A provider tombstone keeps the saved copy, but there is no remote message left to update.
  if (mapping.removed && (action === "read" || action === "unread" || action === "flag" || action === "unflag")) return "local";
  const returning = action === "restore" || action === "not_spam";
  if (mapping.removed && !returning)
    throw new MailAccountError("Synchronize this account before applying mailbox actions.", 409);
  const hint: MailActionHint = { removed: mapping.removed };
  if (returning && adapter.capabilities.folderScopedIds) {
    const row = await db.from("email_messages").select("message_id,resend_email_id").eq("user_id", userId)
      .eq("account_id", account.id).eq("id", messageId).maybeSingle();
    hint.messageIdHeader = row.data?.message_id;
    hint.imapSourceHash = imapImportSourceHash(account.id, row.data?.resend_email_id);
  }
  try {
    const landed = await adapter.action(mapping.folder, mapping.provider_id, action, hint);
    if (landed) await recordLanding(db, userId, account.id, mapping.provider_id, landed);
  } catch (error) {
    // The message is gone from the mailbox; returning it to the Inbox can only happen here.
    if (mapping.removed && error instanceof MailAccountError && error.status === 404) return "local";
    if (returning && error instanceof MailAccountError && error.status === 404) return "local";
    throw error;
  }
  return "done";
}
/** IMAP imports use an account-scoped SHA-256 of the raw MIME as their deduplication key. */
export function imapImportSourceHash(accountId: string, key?: string | null) {
  const prefix = `account:${accountId}:`;
  const hash = key?.startsWith(prefix) ? key.slice(prefix.length) : "";
  return /^[a-f0-9]{64}$/.test(hash) ? hash : null;
}
type QueuedRow = {
  id: string; message_id: string | null; action: QueuedMailboxAction; folder_id: string | null; attempts: number; created_at?: string | null;
  provider_id?: string | null; provider_folder?: string | null; message_header?: string | null; imap_source_hash?: string | null;
};
async function applyQueuedRow(db: Db, account: Pick<StoredMailAccount, "id" | "user_id">, adapter: MailAdapter, row: QueuedRow) {
  // A deletion outlives Albarque's copy, so it carries the mailbox's own ids.
  if (row.action === "delete" && row.provider_id && row.provider_folder) {
    const folder = await db.from("email_account_folders").select("provider_id,name,role").eq("user_id", account.user_id)
      .eq("account_id", account.id).eq("provider_id", row.provider_folder).maybeSingle();
    const known = folder.data as { provider_id: string; name: string; role: string } | null;
    await adapter.action({ id: row.provider_folder, name: known?.name ?? row.provider_folder, role: known?.role ?? "custom" }, row.provider_id, "delete", { messageIdHeader: row.message_header ?? null, imapSourceHash: row.imap_source_hash ?? null });
    return "done" as const;
  }
  // Albarque's copy was deleted since: there is nothing left to mirror.
  if (!row.message_id) return "local" as const;
  return applyMailboxAction(db, account, adapter, row.message_id, row.action, row.folder_id);
}
/**
 * Sends the account's queued changes to the mailbox, oldest first, with an adapter holding the
 * lease (the sync pass, or a user action). A change that fails for good, or keeps failing for a
 * week, is given up; the next sync then settles the message from the mailbox.
 */
export async function drainQueuedMailboxActions(
  account: Pick<StoredMailAccount, "id" | "user_id">,
  adapter: MailAdapter,
  db: Db = createSupabaseAdmin(),
  limit = 100,
  signal?: AbortSignal,
) {
  const { data, error } = await db.from("email_mailbox_actions")
    .select("id,message_id,action,folder_id,attempts,created_at,provider_id,provider_folder,message_header,imap_source_hash")
    .eq("user_id", account.user_id).eq("account_id", account.id)
    .lte("next_attempt_at", new Date().toISOString())
    .order("created_at", { ascending: true })
    .limit(limit);
  if (error) return { sent: 0, failed: 0 };
  let sent = 0, failed = 0;
  for (const row of (data ?? []) as QueuedRow[]) {
    signal?.throwIfAborted();
    try {
      if (await applyQueuedRow(db, account, adapter, row) === "done") sent++;
      await db.from("email_mailbox_actions").delete().eq("id", row.id).eq("user_id", account.user_id);
    } catch (failure) {
      signal?.throwIfAborted();
      // A lost sign-in or a lost lease stops the whole queue; the rows wait for the next pass.
      if (failure instanceof MailAccountError && failure.status === 401) throw failure;
      failed++;
      const attempts = row.attempts + 1;
      if (!retryQueuedMailboxChange(failure, row.created_at)) {
        console.warn("[mail-actions] queued mailbox change dropped", { accountId: account.id, action: row.action, attempts });
        await db.from("email_mailbox_actions").delete().eq("id", row.id).eq("user_id", account.user_id);
      } else {
        const wait = Math.min(60 * 60_000, 30_000 * 2 ** attempts);
        await db.from("email_mailbox_actions").update({
          attempts,
          last_error: failure instanceof MailAccountError ? `status_${failure.status}` : "network",
          next_attempt_at: new Date(Date.now() + wait).toISOString(),
          updated_at: new Date().toISOString(),
        }).eq("id", row.id).eq("user_id", account.user_id);
      }
    }
  }
  return { sent, failed };
}
