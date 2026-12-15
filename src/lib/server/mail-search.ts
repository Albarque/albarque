import type { InboxMessageListItem } from "@/lib/email-types";
import { createMailAdapter, mailSearchText, type MailAdapter } from "./mail-adapters";
import { claimMailAccount, loadMailAccount, MailAccountError, releaseMailAccount, requireMailAccounts } from "./mail-accounts";
import { importAccountMail, loadExistingProviderMessageIds } from "./mail-sync";
import { SEARCH_IMPORT_SKIPPED_ROLES, searchImportPlacement } from "./email-search-import";
import { mapInboxMessageRows } from "./email-inbox-projection";
import type { EmailMessageRow } from "./email-service-types";
import { createSupabaseAdmin } from "./supabase-admin";
/** Matches returned for one account per click. */
export const MAILBOX_SEARCH_LIMIT = 25;
export const MAILBOX_SEARCH_RATE_LIMITED = "MAIL_SEARCH_RATE_LIMITED";
export const MAILBOX_SEARCH_UNSUPPORTED = "MAIL_SEARCH_UNSUPPORTED";
export type MailboxSearchResult = { messages: InboxMessageListItem[]; imported: number };
function rateLimited(retryAfterMs = 60000) {
  return new MailAccountError("The mailbox is busy. Try again in a moment.", 429, retryAfterMs, MAILBOX_SEARCH_RATE_LIMITED);
}
/**
 * Searches one connected mailbox beyond the import window, when the user asks. The account must
 * belong to `userId`; the search runs under the account lease, so it never overlaps a sync or
 * another search of the same account. Up to 25 matches are imported through the normal import
 * path, deduplicated by provider message ID, in their provider mailbox state and without
 * automatic triage, and returned as Inbox rows. Provider credentials never leave the server.
 */
export async function searchMailAccountMailbox(userId: string, accountId: string, query: string): Promise<MailboxSearchResult> {
  requireMailAccounts();
  const text = mailSearchText(typeof query === "string" ? query : "");
  if (!text) throw new MailAccountError("Enter something to search for.", 400);
  // Ownership: the account is loaded by owner and ID, so another tenant's ID is "not found".
  const current = await loadMailAccount(userId, accountId);
  if (current.transport !== "gmail_api" && current.transport !== "graph" && current.transport !== "imap_smtp")
    throw new MailAccountError("This mailbox can't be searched from Albarque.", 409, undefined, MAILBOX_SEARCH_UNSUPPORTED);
  let claim: Awaited<ReturnType<typeof claimMailAccount>>;
  try {
    claim = await claimMailAccount(userId, accountId);
  } catch (error) {
    // A sync or another search holds the account: ask the user to try again shortly.
    if (error instanceof MailAccountError && error.code === "MAIL_ACCOUNT_LEASE_UNAVAILABLE") throw rateLimited();
    throw error;
  }
  const { account, leaseId } = claim;
  let adapter: MailAdapter | undefined;
  let failure: unknown;
  try {
    requireMailAccounts(account.provider);
    adapter = await createMailAdapter(account);
    if (!adapter.search)
      throw new MailAccountError("This mailbox can't be searched from Albarque.", 409, undefined, MAILBOX_SEARCH_UNSUPPORTED);
    const db = createSupabaseAdmin();
    const matches = (await adapter.search(text, MAILBOX_SEARCH_LIMIT)).slice(0, MAILBOX_SEARCH_LIMIT);
    const { data: folders, error: folderError } = await db.from("email_account_folders")
      .select("id,provider_id,role").eq("user_id", userId).eq("account_id", accountId);
    if (folderError) throw new Error("Unable to load mailbox folders.");
    const folderByProviderId = new Map((folders ?? []).map((folder) => [folder.provider_id as string, folder as { id: string; role: string }]));
    const existing = await loadExistingProviderMessageIds(userId, accountId, matches.map((item) => item.id), db);
    const messageIds: string[] = [];
    const mappings: Array<{ folder_id: string; provider_id: string; message_id: string; flags: string[]; read: boolean | null }> = [];
    let imported = 0;
    for (const item of matches) {
      const folder = folderByProviderId.get(item.folderId);
      const role = folder?.role ?? "custom";
      if (SEARCH_IMPORT_SKIPPED_ROLES.has(role)) continue;
      const known = existing.get(item.id);
      const messageId = known ?? await importAccountMail(account, item, role, {
        searchImport: { placement: searchImportPlacement(account.transport, role, item.flags) },
      });
      if (!messageId) continue;
      if (!known) imported++;
      if (!messageIds.includes(messageId)) messageIds.push(messageId);
      if (folder && !known) mappings.push({ folder_id: folder.id, provider_id: item.id, message_id: messageId, flags: item.flags, read: item.read ?? null });
    }
    if (mappings.length) {
      // Records provider IDs so mailbox actions reach the provider, without moving any sync cursor.
      const { error } = await db.rpc("om_record_mail_search_mappings", {
        p_account_id: accountId,
        p_user_id: userId,
        p_lease_id: leaseId,
        p_generation: account.generation,
        p_mappings: mappings,
      });
      if (error) throw new Error("Mailbox search results could not be recorded.");
    }
    if (!messageIds.length) return { messages: [], imported };
    const { data: rows, error: rowError } = await db.from("email_messages").select("*")
      .eq("user_id", userId).in("id", messageIds);
    if (rowError) throw new Error("Unable to load mailbox search results.");
    const messages = await mapInboxMessageRows(userId, (rows ?? []) as EmailMessageRow[], db, [accountId]);
    messages.sort((a, b) => (Date.parse(b.receivedAt) || 0) - (Date.parse(a.receivedAt) || 0));
    return { messages, imported };
  } catch (error) {
    if (error instanceof MailAccountError && error.providerStatus === 429) {
      failure = error;
      throw rateLimited(error.retryAfterMs);
    }
    // Only a lost sign-in or a provider rate limit affects the account; a failed search doesn't.
    if (error instanceof MailAccountError && error.status === 401) failure = error;
    throw error;
  } finally {
    await adapter?.close();
    await releaseMailAccount(account, leaseId, failure);
  }
}
