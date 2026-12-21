import { createSupabaseAdmin } from "./supabase-admin";
import { claimMailAccount, loadMailAccount, MailAccountError, releaseMailAccount, requireMailAccounts } from "./mail-accounts";
import { createMailAdapter, type MailAdapter, type MailAdapterFactory } from "./mail-adapters";
import { imapImportSourceHash, transientMailboxFailure } from "./mail-actions";
import { accountMailboxMirroringEnabled } from "./mailbox-mirror";
import { mailCapabilities, mirrorsMailboxActions } from "@/lib/email-accounts";
type Db = ReturnType<typeof createSupabaseAdmin>;
/** Only mail already in Trash or Spam can be deleted for good. */
const DELETABLE = ["trash", "spam"];
const PAGE = 200;
type Target = { id: string; account_id: string | null; message_id: string | null; resend_email_id: string | null };
type Mapping = { message_id: string; provider_id: string; removed: boolean; email_account_folders: { provider_id: string; name: string; role: string } };
async function claimWithRetry(userId: string, accountId: string) {
  for (const wait of [300, 600, 1200]) {
    try {
      return await claimMailAccount(userId, accountId);
    } catch (error) {
      if (!(error instanceof MailAccountError && error.code === "MAIL_ACCOUNT_LEASE_UNAVAILABLE")) throw error;
      await new Promise(resolve => setTimeout(resolve, wait));
    }
  }
  return null;
}
async function loadMappings(db: Db, userId: string, accountId: string, ids: string[]) {
  const { data, error } = await db.from("email_provider_messages")
    .select("message_id,provider_id,removed,email_account_folders!inner(provider_id,name,role)")
    .eq("user_id", userId).eq("account_id", accountId).in("message_id", ids)
    .order("removed", { ascending: true });
  if (error) throw new Error("Unable to read the mailbox copies.");
  // One copy per message: one still in its folder when there is one.
  const byMessage = new Map<string, Mapping>();
  for (const row of (data ?? []) as unknown as Mapping[]) if (!byMessage.has(row.message_id)) byMessage.set(row.message_id, row);
  return byMessage;
}
/**
 * Deletes the mailbox copies of one account's messages: now when the account is free, otherwise
 * queued with the mailbox's own ids for the account's next sync.
 */
async function deleteFromMailbox(db: Db, userId: string, accountId: string, targets: Target[], createAdapter: MailAdapterFactory) {
  const account = await loadMailAccount(userId, accountId);
  if (!mirrorsMailboxActions(account)) return;
  requireMailAccounts(account.provider);
  const mappings = await loadMappings(db, userId, accountId, targets.map(target => target.id));
  const { folderScopedIds } = mailCapabilities(account.transport);
  const pending = targets.flatMap(target => {
    const mapping = mappings.get(target.id);
    const imapSourceHash = folderScopedIds ? imapImportSourceHash(accountId, target.resend_email_id) : null;
    return mapping ? [{ target, mapping, imapSourceHash }] : [];
  });
  if (!pending.length) return;
  const queue = async (rows: typeof pending) => {
    if (!rows.length) return;
    const now = new Date().toISOString();
    const { error } = await db.from("email_mailbox_actions").insert(rows.map(({ target, mapping, imapSourceHash }) => ({
      user_id: userId, account_id: accountId, message_id: null, action_group: "location", action: "delete",
      provider_id: mapping.provider_id, provider_folder: mapping.email_account_folders.provider_id,
      message_header: target.message_id, imap_source_hash: imapSourceHash, next_attempt_at: now, updated_at: now,
    })));
    if (error) throw new Error("Unable to save the deletion for the mailbox.");
  };
  const leased = await claimWithRetry(userId, accountId);
  if (!leased) return queue(pending);
  let adapter: MailAdapter | undefined;
  let failure: unknown;
  const later: typeof pending = [];
  try {
    adapter = await createAdapter(leased.account);
    for (const entry of pending) {
      try {
        await adapter.action(
          { id: entry.mapping.email_account_folders.provider_id, name: entry.mapping.email_account_folders.name, role: entry.mapping.email_account_folders.role },
          entry.mapping.provider_id, "delete",
          { removed: entry.mapping.removed, messageIdHeader: entry.target.message_id, imapSourceHash: entry.imapSourceHash },
        );
      } catch (error) {
        if (error instanceof MailAccountError && error.status === 401) { failure = error; later.push(...pending.slice(pending.indexOf(entry))); break; }
        // A message the mailbox no longer has needs nothing more.
        if (transientMailboxFailure(error)) later.push(entry);
      }
    }
  } finally {
    try { await adapter?.close(); } finally { await releaseMailAccount(leased.account, leased.leaseId, failure); }
  }
  await queue(later);
}
async function removeLocalCopies(db: Db, userId: string, ids: string[]) {
  const files = await db.from("email_attachments").select("storage_bucket,storage_path").eq("user_id", userId).in("message_id", ids);
  const { error: mappingError } = await db.from("email_provider_messages").delete().eq("user_id", userId).in("message_id", ids);
  if (mappingError) throw new Error("Unable to delete the mail.");
  const { error } = await db.from("email_messages").delete().eq("user_id", userId).in("id", ids);
  if (error) throw new Error("Unable to delete the mail.");
  // Attachment files go last and best effort: the rows that pointed at them are gone already.
  const byBucket = new Map<string, string[]>();
  for (const file of (files.data ?? []) as Array<{ storage_bucket: string | null; storage_path: string | null }>) {
    if (!file.storage_bucket || !file.storage_path?.startsWith(`${userId}/`)) continue;
    byBucket.set(file.storage_bucket, [...(byBucket.get(file.storage_bucket) ?? []), file.storage_path]);
  }
  for (const [bucket, paths] of byBucket) {
    try { await db.storage.from(bucket).remove(paths); } catch { /* Orphaned files are harmless and private. */ }
  }
}
/**
 * Deletes mail for good, here and in its mailbox. Only mail in Trash or Spam qualifies; other ids
 * are skipped. With `emptyTrash`, every message in Trash goes.
 */
export async function deleteMailForever(
  userId: string,
  input: { messageIds?: string[]; emptyTrash?: boolean },
  db: Db = createSupabaseAdmin(),
  createAdapter: MailAdapterFactory = createMailAdapter,
) {
  let deleted = 0;
  let skipped = 0;
  const requested = [...new Set(input.messageIds ?? [])];
  for (let round = 0; round < 1000; round++) {
    let query = db.from("email_messages").select("id,account_id,message_id,resend_email_id,triage_disposition").eq("user_id", userId);
    if (input.emptyTrash) query = query.eq("triage_disposition", "trash").limit(PAGE);
    else {
      const ids = requested.slice(round * PAGE, (round + 1) * PAGE);
      if (!ids.length) break;
      query = query.in("id", ids);
    }
    const { data, error } = await query;
    if (error) throw new Error("Unable to load the mail to delete.");
    const rows = (data ?? []) as Array<Target & { triage_disposition: string | null }>;
    const targets = rows.filter(row => DELETABLE.includes(row.triage_disposition ?? ""));
    if (!input.emptyTrash) skipped += Math.min(PAGE, requested.length - round * PAGE) - targets.length;
    if (!targets.length) { if (input.emptyTrash) break; continue; }
    const byAccount = new Map<string, Target[]>();
    for (const target of targets) if (target.account_id) byAccount.set(target.account_id, [...(byAccount.get(target.account_id) ?? []), target]);
    if (accountMailboxMirroringEnabled()) {
      for (const [accountId, accountTargets] of byAccount) {
        try {
          await deleteFromMailbox(db, userId, accountId, accountTargets, createAdapter);
        } catch (error) {
          // The mailbox keeps its copy in Trash, which the provider empties on its own schedule.
          console.warn("[mail-delete] mailbox copies not deleted", { accountId, error: error instanceof Error ? error.message : String(error) });
        }
      }
    }
    await removeLocalCopies(db, userId, targets.map(target => target.id));
    deleted += targets.length;
    if (input.emptyTrash && rows.length < PAGE) break;
  }
  return { deleted, skipped };
}
