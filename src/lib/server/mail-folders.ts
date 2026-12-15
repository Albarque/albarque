import { createSupabaseAdmin } from "./supabase-admin";
import { claimMailAccount, loadMailAccount, MailAccountError, releaseMailAccount, requireMailAccounts } from "./mail-accounts";
import { createMailAdapter, type MailFolder } from "./mail-adapters";
import { writeEmailTriage } from "./email-triage-settlement";
import { queueMailboxActions } from "./mail-actions";
type Db = ReturnType<typeof createSupabaseAdmin>;
/** Folders and labels the user can browse and move mail into. */
export const BROWSABLE_FOLDER_ROLES = ["custom", "archive", "label"] as const;
export type MailFolderSummary = {
  id: string;
  accountId: string;
  accountEmail: string;
  /** The account's provider, so the list can say "Gmail labels" or "Outlook folders". */
  provider: string;
  name: string;
  /** Place in the mailbox's tree, parts joined by "/". */
  path: string;
  role: string;
  /** Unread mail filed there. */
  unread: number;
};
/** The provider's own folders (IMAP, Outlook) and labels (Gmail) of the user's enabled accounts. */
export async function listMailFolders(userId: string, db: Db = createSupabaseAdmin()): Promise<MailFolderSummary[]> {
  const accounts = await db.from("email_accounts").select("id,email,provider")
    .eq("user_id", userId).eq("enabled", true).neq("transport", "legacy_smtp").order("created_at");
  if (accounts.error) throw new Error("Unable to list email accounts.");
  const rows = (accounts.data ?? []) as Array<{ id: string; email: string; provider?: string | null }>;
  const emails = new Map(rows.map(a => [a.id, a.email]));
  const providers = new Map(rows.map(a => [a.id, a.provider ?? "imap"]));
  if (!emails.size) return [];
  const [folders, unread] = await Promise.all([
    db.from("email_account_folders").select("id,account_id,name,path,role")
      .eq("user_id", userId).in("account_id", [...emails.keys()]).in("role", [...BROWSABLE_FOLDER_ROLES]).order("name"),
    typeof db.rpc === "function" ? db.rpc("om_mail_folder_unread", { p_user: userId }) : undefined,
  ]);
  if (folders.error) throw new Error("Unable to list mailbox folders.");
  // Counts are a convenience: the list still shows when they can't be read.
  const unreadRows = ((unread && !unread.error ? unread.data : null) ?? []) as Array<{ folder_id: string; unread: number }>;
  const counts = new Map<string, number>(unreadRows.map(row => [row.folder_id, Number(row.unread) || 0]));
  return ((folders.data ?? []) as Array<{ id: string; account_id: string; name: string; path: string | null; role: string }>)
    .map(f => ({ id: f.id, accountId: f.account_id, accountEmail: emails.get(f.account_id) ?? "", provider: providers.get(f.account_id) ?? "imap", name: f.name, path: f.path || f.name, role: f.role, unread: counts.get(f.id) ?? 0 }))
    .sort((a, b) => a.accountEmail.localeCompare(b.accountEmail) || a.path.localeCompare(b.path));
}
/**
 * Points the stored mailbox copy at where the message now is, so the folder lists it before the next
 * sync. Gmail keeps the id and gains the label; IMAP and Outlook copies move when the mailbox said
 * where the message landed. Best effort: the next sync of that folder settles it either way.
 */
async function recordMove(
  userId: string,
  folder: { id: string; account_id: string; provider_id: string; role: string },
  mapping: { provider_id: string; flags: unknown },
  landed: string | void,
  db: Db,
) {
  if (!landed) return;
  const flags = Array.isArray(mapping.flags) ? mapping.flags.filter((flag): flag is string => typeof flag === "string") : [];
  const update = folder.role === "label"
    ? { flags: [...new Set([...flags.filter(flag => flag !== "INBOX"), folder.provider_id])] }
    : { provider_id: landed, folder_id: folder.id };
  try {
    const result = await db.from("email_provider_messages").update(update).eq("user_id", userId)
      .eq("account_id", folder.account_id).eq("provider_id", mapping.provider_id);
    if (result.error) console.warn("[mail-folders] moved copy not recorded; the next sync will", { code: result.error.code });
  } catch {
    // The next sync records it.
  }
}
/**
 * The messages plus the other mail received in their conversations, so a conversation moves as one,
 * as Archive does. Mail the user sent stays where the mailbox keeps it (Sent).
 */
export async function withConversationMembers(userId: string, messageIds: string[], db: Db = createSupabaseAdmin()) {
  const membership = await db.from("email_conversation_members").select("conversation_id")
    .eq("user_id", userId).in("message_id", messageIds);
  if (membership.error) throw new Error("Unable to load conversations.");
  const conversations = [...new Set(((membership.data ?? []) as Array<{ conversation_id: string }>).map(row => row.conversation_id))];
  if (!conversations.length) return messageIds;
  const members = await db.from("email_conversation_members").select("message_id")
    .eq("user_id", userId).in("conversation_id", conversations).limit(1000);
  if (members.error) throw new Error("Unable to load conversations.");
  const others = ((members.data ?? []) as Array<{ message_id: string }>).map(row => row.message_id).filter(id => !messageIds.includes(id));
  if (!others.length) return messageIds;
  const incoming = await db.from("email_messages").select("id").eq("user_id", userId).in("id", others).eq("direction", "incoming");
  if (incoming.error) throw new Error("Unable to load conversations.");
  return [...messageIds, ...((incoming.data ?? []) as Array<{ id: string }>).map(row => row.id)];
}
/** Takes moved messages out of the Inbox here, as after Archive. */
async function fileMovedMessages(userId: string, messageIds: string[], folderName: string, db: Db) {
  for (const messageId of messageIds) {
    try {
      await writeEmailTriage(userId, messageId, { disposition: "archived", reason: `Moved to ${folderName}.` }, "user", db);
    } catch {
      // Changed meanwhile; the next sync settles it from the mailbox.
    }
  }
}
/**
 * Moves messages into one of their account's folders or labels in the mailbox itself, then takes
 * them out of the Inbox here (they are filed, as after Archive). The provider move happens first:
 * if the mailbox refuses, nothing changes in Albarque. Messages of another account are refused.
 */
export async function moveMessagesToFolder(userId: string, messageIds: string[], folderId: string, db: Db = createSupabaseAdmin()) {
  const target = await db.from("email_account_folders").select("id,account_id,provider_id,name,role")
    .eq("user_id", userId).eq("id", folderId).maybeSingle();
  if (target.error) throw new Error("Unable to load the folder.");
  const folder = target.data as { id: string; account_id: string; provider_id: string; name: string; role: string } | null;
  if (!folder || !(BROWSABLE_FOLDER_ROLES as readonly string[]).includes(folder.role))
    throw new MailAccountError("Choose one of this account's folders.", 404);
  const ids = await withConversationMembers(userId, [...new Set(messageIds)].slice(0, 200), db);
  const mappings = await db.from("email_provider_messages")
    .select("message_id,provider_id,removed,flags,email_account_folders!inner(provider_id,name,role)")
    .eq("user_id", userId).eq("account_id", folder.account_id).in("message_id", ids)
    .order("removed", { ascending: true });
  if (mappings.error) throw new Error("Unable to load mailbox copies.");
  const byMessage = new Map<string, { provider_id: string; flags: unknown; source: MailFolder }>();
  for (const row of (mappings.data ?? []) as Array<{ message_id: string; provider_id: string; removed: boolean; flags: unknown; email_account_folders: unknown }>) {
    if (row.removed || byMessage.has(row.message_id)) continue;
    const f = row.email_account_folders as { provider_id: string; name: string; role: string };
    byMessage.set(row.message_id, { provider_id: row.provider_id, flags: row.flags, source: { id: f.provider_id, name: f.name, role: f.role } });
  }
  if (!byMessage.size) throw new MailAccountError("These messages are not in this account's mailbox yet. Sync the account, then try again.", 409);

  const account = await loadMailAccount(userId, folder.account_id);
  requireMailAccounts(account.provider);
  const moved: string[] = [];
  let leased: Awaited<ReturnType<typeof claimMailAccount>>;
  try {
    leased = await claimMailAccount(userId, account.id);
  } catch (error) {
    // A sync holds the account: the move is queued for its next pass and applies here now.
    if (!(error instanceof MailAccountError) || error.code !== "MAIL_ACCOUNT_LEASE_UNAVAILABLE") throw error;
    await queueMailboxActions(userId, [...byMessage.keys()].map(messageId => ({ accountId: account.id, messageId, action: "move" as const, folderId: folder.id })), db);
    moved.push(...byMessage.keys());
    await fileMovedMessages(userId, moved, folder.name, db);
    return { moved: moved.length, skipped: ids.length - moved.length, folder: { id: folder.id, name: folder.name }, queued: true };
  }
  let adapter: Awaited<ReturnType<typeof createMailAdapter>> | undefined;
  try {
    adapter = await createMailAdapter(leased.account);
    if (!adapter.moveToFolder) throw new MailAccountError("This mailbox can't move mail to folders.", 409);
    const destination: MailFolder = { id: folder.provider_id, name: folder.name, role: folder.role };
    for (const [messageId, mapping] of byMessage) {
      const landed = await adapter.moveToFolder(mapping.source, mapping.provider_id, destination);
      moved.push(messageId);
      await recordMove(userId, folder, mapping, landed, db);
    }
  } finally {
    try { await adapter?.close(); } finally { await releaseMailAccount(leased.account, leased.leaseId); }
  }
  await fileMovedMessages(userId, moved, folder.name, db);
  return { moved: moved.length, skipped: ids.length - moved.length, folder: { id: folder.id, name: folder.name } };
}
/** Folders the user may delete: their own folders and labels, not the mailbox's Archive. */
const DELETABLE_FOLDER_ROLES = ["custom", "label"];
/**
 * Deletes one of the user's own folders or labels in the mailbox, then forgets it here (and, for
 * Outlook, the subfolders that went with it). The mailbox goes first: if it refuses, nothing changes
 * here. Mail filed there is not deleted here; the next sync finds it wherever the mailbox kept it.
 */
export async function deleteMailFolder(userId: string, folderId: string, db: Db = createSupabaseAdmin()) {
  const target = await db.from("email_account_folders").select("id,account_id,provider_id,name,path,role")
    .eq("user_id", userId).eq("id", folderId).maybeSingle();
  if (target.error) throw new Error("Unable to load the folder.");
  const folder = target.data as { id: string; account_id: string; provider_id: string; name: string; path: string | null; role: string } | null;
  if (!folder || !DELETABLE_FOLDER_ROLES.includes(folder.role))
    throw new MailAccountError("Only your own folders and labels can be deleted.", 404);
  const account = await loadMailAccount(userId, folder.account_id);
  requireMailAccounts(account.provider);
  let leased: Awaited<ReturnType<typeof claimMailAccount>>;
  try {
    leased = await claimMailAccount(userId, account.id);
  } catch (error) {
    if (error instanceof MailAccountError && error.code === "MAIL_ACCOUNT_LEASE_UNAVAILABLE")
      throw new MailAccountError("This account is syncing. Try again in a moment.", 409);
    throw error;
  }
  let adapter: Awaited<ReturnType<typeof createMailAdapter>> | undefined;
  try {
    adapter = await createMailAdapter(leased.account);
    if (!adapter.deleteFolder) throw new MailAccountError("This mailbox can't delete folders.", 409);
    try {
      await adapter.deleteFolder({ id: folder.provider_id, name: folder.name, role: folder.role });
    } catch (error) {
      // Already gone in the mailbox: forget it here too.
      if (!(error instanceof MailAccountError && error.status === 404)) throw error;
    }
  } finally {
    try { await adapter?.close(); } finally { await releaseMailAccount(leased.account, leased.leaseId); }
  }
  // Outlook deletes subfolders with their parent; Gmail labels and IMAP folders go one at a time.
  const path = folder.path || folder.name;
  let ids = [folder.id];
  if (account.transport === "graph") {
    const all = await db.from("email_account_folders").select("id,path").eq("user_id", userId).eq("account_id", folder.account_id);
    if (!all.error) ids = [folder.id, ...((all.data ?? []) as Array<{ id: string; path: string | null }>)
      .filter(row => row.path?.startsWith(`${path}/`)).map(row => row.id)];
  }
  // Kept as "removed", as sync does for folders that disappear, so the mail records stay valid.
  const removed = await db.from("email_account_folders").update({ role: "removed" })
    .eq("user_id", userId).eq("account_id", folder.account_id).in("id", ids);
  if (removed.error) throw new Error("The folder was deleted in the mailbox, but Albarque could not update its list. Sync the account.");
  await db.from("email_provider_messages").update({ removed: true })
    .eq("user_id", userId).eq("account_id", folder.account_id).in("folder_id", ids);
  return { deleted: { id: folder.id, name: folder.name }, removed: ids.length };
}
