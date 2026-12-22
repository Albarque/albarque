/**
 * The mailbox mirror: sends a change made in Albarque to the provider mailbox the message lives in.
 *
 * Callers say "these messages had this Albarque command". This module decides which world each
 * message is in (a mail account behind the adapter seam, the legacy Gmail connector, or Albarque
 * only), maps the command to the provider action in one table, owns the account lease, the queue
 * and its flush, and answers with an outcome: mirrored, queued, local-only or failed.
 *
 * The callers' paths deliver differently, and each keeps its own way as a named policy
 * (MAILBOX_MIRROR_POLICIES): one message leases its account and falls back to the queue, the rest
 * of a conversation is queued then flushed, a bulk read change is batched per account, and opening
 * a message mirrors read after the response.
 */
import { setTimeout as delay } from "node:timers/promises";
import { mailCapabilities, mirrorsMailboxActions } from "@/lib/email-accounts";
import type { EmailMessageCommand } from "@/lib/types";
import { GmailMirrorFailedError, type EmailMessageRow } from "./email-service-types";
import { legacyGmailConnectorAdapter } from "./legacy-gmail-mail-adapter";
import { claimMailAccount, loadMailAccount, MailAccountError, releaseMailAccount, requireMailAccounts } from "./mail-accounts";
import { applyMailboxAction, drainQueuedMailboxActions, loadMailboxMapping, mailboxLeaseUnavailable, queueMailboxActions, transientMailboxFailure } from "./mail-actions";
import { createMailAdapter, type LegacyGmailConnectorAdapter, type MailAction, type MailAdapter, type MailAdapterFactory } from "./mail-adapters";
import { createSupabaseAdmin } from "./supabase-admin";

/**
 * Whether changes reach mail accounts at all. This is the one place the mirror reads the
 * multi-account switch; with it off, every message is in the legacy Gmail world or Albarque's own.
 */
export function accountMailboxMirroringEnabled() {
  return process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true";
}

/** An Albarque command, as the mirror knows it. Read state has no status command of its own. */
export type MailboxMirrorCommand = EmailMessageCommand | "mark_read" | "mark_unread";
/**
 * The provider action for each Albarque command, for every world. Commands left out (pins, Mail
 * statuses such as FYI, snooze, mute) stay in Albarque. Each adapter speaks its own provider's
 * language from here: the legacy Gmail connector turns "flag" into a star, Outlook into a flag.
 */
const PROVIDER_ACTIONS: Partial<Record<MailboxMirrorCommand, MailAction>> = {
  archive: "archive",
  mark_trash: "trash",
  mark_spam: "spam",
  not_spam: "not_spam",
  restore: "restore",
  flag: "flag",
  unflag: "unflag",
  mark_read: "read",
  mark_unread: "unread",
};
export function mailboxActionForCommand(command: MailboxMirrorCommand): MailAction | undefined {
  return PROVIDER_ACTIONS[command];
}

export type MailboxWorld = "account" | "legacy_gmail" | "local";
export type MailboxMirrorMessage = Pick<EmailMessageRow, "id"> & Partial<Pick<EmailMessageRow, "account_id" | "gmail_message_id" | "provider">>;
/** Where a message's mailbox copy lives, so where a change to it goes. */
export function mailboxWorldOf(message: MailboxMirrorMessage): MailboxWorld {
  if (message.account_id && accountMailboxMirroringEnabled()) return "account";
  if (message.gmail_message_id && message.provider === "gmail") return "legacy_gmail";
  return "local";
}

/**
 * How each path delivers a change. The paths have always differed; these keep each one as it was.
 * - message: one message, now. Lease its account and send; queue the change when the account is
 *   busy or the provider fails for now. Any other failure stops the command (it throws), so
 *   Albarque is left unchanged. Reaches accounts and the legacy Gmail connector.
 * - conversation: the other incoming messages of a conversation, best effort. Queue them all, then
 *   flush each account once. Undoing a conversation's status sends the reverse the same way. Reaches
 *   accounts only, so the legacy Gmail connector changes the head alone, both ways.
 * - read: a bulk read change. Batched per account where the provider can, else message by message
 *   as `message` does. A message whose change failed keeps its local read state. Accounts only.
 * - open: opening a message marks it read after the response, as `message` does, unless a newer
 *   change replaced that read state meanwhile; failures are logged. Accounts only.
 */
export const MAILBOX_MIRROR_POLICIES = {
  message: { worlds: ["account", "legacy_gmail"] },
  conversation: { worlds: ["account"] },
  read: { worlds: ["account"] },
  open: { worlds: ["account"] },
} as const satisfies Record<string, { worlds: readonly MailboxWorld[] }>;
export type MailboxMirrorPolicy = keyof typeof MAILBOX_MIRROR_POLICIES;
function worldFor(message: MailboxMirrorMessage, policy: MailboxMirrorPolicy): MailboxWorld {
  const world = mailboxWorldOf(message);
  return (MAILBOX_MIRROR_POLICIES[policy].worlds as readonly MailboxWorld[]).includes(world) ? world : "local";
}

export type MailboxMirrorOutcome = "mirrored" | "queued" | "local-only" | "failed";
/** The adapters behind the seam: mail accounts' mailboxes, and the legacy Gmail connector. Tests pass fakes. */
export type MailboxMirrorAdapters = { createAdapter?: MailAdapterFactory; legacyGmail?: LegacyGmailConnectorAdapter };

/** Policy `message`: mirrors one message's command now. Throws when the mailbox refuses it. */
export async function mirrorMessageCommand(
  userId: string,
  message: MailboxMirrorMessage,
  command: MailboxMirrorCommand,
  adapters: MailboxMirrorAdapters = {},
): Promise<MailboxMirrorOutcome> {
  const world = worldFor(message, "message");
  if (world === "local") return "local-only";
  const action = mailboxActionForCommand(command);
  if (!action) return "local-only";
  if (world === "account") return accountOutcome(await mirrorToAccount(userId, message.id, action, undefined, adapters.createAdapter));
  const legacy = adapters.legacyGmail ?? legacyGmailConnectorAdapter;
  if (!await legacy.mirrorsActions(userId)) return "local-only";
  try {
    const mutation = await legacy.action(userId, action, [{ emailMessageId: message.id, gmailMessageId: message.gmail_message_id! }]);
    if (mutation.failed.length > 0) throw new GmailMirrorFailedError(mutation.failed[0]?.error);
  } catch (error) {
    if (error instanceof GmailMirrorFailedError) throw error;
    throw new GmailMirrorFailedError(error instanceof Error ? error.message : undefined);
  }
  return "mirrored";
}

/**
 * Policy `conversation`: a conversation action reaches every incoming message of the conversation
 * in the mailbox, not only its newest, so the thread leaves the provider's Inbox as a whole. The
 * head goes through `mirrorMessageCommand`, which surfaces its failure; the others are best effort.
 * Undoing the conversation's status calls this again with the reverse command, after the undo has
 * reverted the conversation in Albarque.
 */
export async function mirrorConversationCommand(
  userId: string,
  head: Pick<EmailMessageRow, "id">,
  command: MailboxMirrorCommand,
  adapters: MailboxMirrorAdapters = {},
  db = createSupabaseAdmin(),
): Promise<{ mirrored: number; failed: number }> {
  if (!accountMailboxMirroringEnabled()) return { mirrored: 0, failed: 0 };
  const action = mailboxActionForCommand(command);
  if (!action) return { mirrored: 0, failed: 0 };
  const membership = await db.from("email_conversation_members").select("conversation_id")
    .eq("user_id", userId).eq("message_id", head.id).maybeSingle();
  if (membership.error || !membership.data) return { mirrored: 0, failed: 0 };
  const members = await db.from("email_conversation_members").select("message_id")
    .eq("user_id", userId).eq("conversation_id", (membership.data as { conversation_id: string }).conversation_id).limit(500);
  if (members.error) return { mirrored: 0, failed: 0 };
  const ids = ((members.data ?? []) as Array<{ message_id: string }>).map(row => row.message_id).filter(id => id !== head.id);
  if (!ids.length) return { mirrored: 0, failed: 0 };
  const rows = await db.from("email_messages").select("id,account_id")
    .eq("user_id", userId).in("id", ids).eq("direction", "incoming").not("account_id", "is", null);
  if (rows.error) return { mirrored: 0, failed: 0 };
  // One queue entry per message, then one lease and one mailbox connection per account for all of
  // them, instead of a sign-in per message. A busy account sends them with its next sync.
  const incoming = (rows.data ?? []) as Array<{ id: string; account_id: string }>;
  const accounts = new Map<string, boolean>();
  for (const accountId of new Set(incoming.map(row => row.account_id))) {
    try {
      const account = await loadMailAccount(userId, accountId);
      accounts.set(accountId, mirrorsMailboxActions(account));
    } catch {
      accounts.set(accountId, false);
    }
  }
  const queued = incoming.filter(row => accounts.get(row.account_id));
  if (!queued.length) return { mirrored: 0, failed: 0 };
  try {
    await queueMailboxActions(userId, queued.map(row => ({ accountId: row.account_id, messageId: row.id, action })), db);
  } catch {
    console.warn("[email-commands] conversation mailbox changes were not queued", { count: queued.length });
    return { mirrored: 0, failed: queued.length };
  }
  let mirrored = 0, failed = 0;
  for (const accountId of new Set(queued.map(row => row.account_id))) {
    const result = await flushQueuedMailboxActions(userId, accountId, adapters.createAdapter);
    mirrored += result.sent;
    failed += result.failed;
  }
  if (failed) console.warn("[email-commands] some conversation messages will reach the mailbox later", { failed });
  return { mirrored, failed };
}

/**
 * Policy `read`: mirrors a bulk read change. Every message gets an outcome; the caller keeps the
 * local read state of each one that "failed".
 */
export async function mirrorReadState(
  userId: string,
  messages: MailboxMirrorMessage[],
  command: "mark_read" | "mark_unread",
  adapters: MailboxMirrorAdapters = {},
): Promise<Map<string, MailboxMirrorOutcome>> {
  const action = mailboxActionForCommand(command) as ReadAction;
  const createAdapter = adapters.createAdapter ?? createMailAdapter;
  const outcomes = new Map<string, MailboxMirrorOutcome>();
  const byAccount = new Map<string, string[]>();
  for (const message of messages) {
    if (worldFor(message, "read") !== "account") {
      outcomes.set(message.id, "local-only");
      continue;
    }
    const ids = byAccount.get(message.account_id!) ?? [];
    ids.push(message.id);
    byAccount.set(message.account_id!, ids);
  }

  for (const [accountId, ids] of byAccount) {
    try {
      const account = await loadMailAccount(userId, accountId);
      if (!mirrorsMailboxActions(account)) {
        for (const id of ids) outcomes.set(id, "local-only");
      } else if (mailCapabilities(account.transport).batchReadMirror && ids.length > 1) {
        requireMailAccounts(account.provider);
        for (const [id, outcome] of await mirrorBatchReadState(userId, accountId, ids, action, createAdapter)) outcomes.set(id, outcome);
      } else {
        for (const id of ids) {
          try {
            outcomes.set(id, accountOutcome(await mirrorToAccount(userId, id, action, undefined, createAdapter)));
          } catch {
            // The caller reports unsuccessful IDs and leaves their local state intact.
          }
        }
      }
    } catch {
      // Other accounts in the selection can still be updated.
    }
  }

  for (const message of messages) if (!outcomes.has(message.id)) outcomes.set(message.id, "failed");
  return outcomes;
}

/**
 * Policy `open`: after a message is opened, marks it read in its mailbox once the response is out.
 * `schedule` runs the work after the response (the route's `after`).
 */
export function mirrorOpenedMessage(
  userId: string,
  messageId: string,
  opened: { openedAt: string; changed: boolean },
  schedule: (task: () => Promise<void>) => void,
) {
  if (!opened.changed || !accountMailboxMirroringEnabled()) return;
  schedule(async () => {
    try {
      await mirrorToAccount(userId, messageId, "read", { expectedOpenedAt: opened.openedAt });
    } catch (error) {
      console.warn("[email-open] Could not sync read to mailbox", {
        messageId,
        errorName: error instanceof Error ? error.name : typeof error,
      });
    }
  });
}

type AccountResult = { localOnly: boolean; queued?: boolean };
function accountOutcome(result: AccountResult): MailboxMirrorOutcome {
  return result.queued ? "queued" : result.localOnly ? "local-only" : "mirrored";
}
async function claimForMessageAction(userId: string, accountId: string, action: MailAction) {
  // Opening mail retries briefly; other changes are queued at once when the account is busy.
  const retryDelays = action === "read" || action === "unread" ? [200, 400, 800] : [];
  for (const retryDelay of retryDelays) {
    try {
      return await claimMailAccount(userId, accountId);
    } catch (error) {
      if (!mailboxLeaseUnavailable(error)) throw error;
      await delay(retryDelay);
    }
  }
  return claimMailAccount(userId, accountId);
}
/**
 * Sends a change made in Albarque to the message's account mailbox. When the account is busy (a
 * sync holds it) or the provider can't be reached, the change is queued instead and the call
 * succeeds: Albarque applies it now and the mailbox catches up on the next pass.
 */
async function mirrorToAccount(
  userId: string,
  messageId: string,
  action: MailAction,
  options?: { expectedOpenedAt: string },
  createAdapter: MailAdapterFactory = createMailAdapter,
): Promise<AccountResult> {
  if (!accountMailboxMirroringEnabled())
    return { localOnly: true };
  const db = createSupabaseAdmin();
  const { data: message, error } = await db
    .from("email_messages")
    .select("account_id")
    .eq("user_id", userId)
    .eq("id", messageId)
    .maybeSingle();
  if (error || !message) throw new MailAccountError("Message not found.", 404);
  if (!message.account_id) return { localOnly: true };
  const account = await loadMailAccount(userId, message.account_id);
  if (!mirrorsMailboxActions(account))
    return { localOnly: true };
  requireMailAccounts(account.provider);
  const mapping = await loadMailboxMapping(db, userId, account.id, messageId);
  // A flag is Albarque's own marker first; with no mailbox copy to mirror, it stays local.
  if (!mapping && (action === "flag" || action === "unflag")) return { localOnly: true };
  if (!mapping)
    throw new MailAccountError("Synchronize this account before applying mailbox actions.", 409);
  if (mapping.removed) {
    if (action === "read" || action === "unread" || action === "flag" || action === "unflag") return { localOnly: true };
    if (action !== "restore" && action !== "not_spam")
      throw new MailAccountError("Synchronize this account before applying mailbox actions.", 409);
  }
  let leased: Awaited<ReturnType<typeof claimMailAccount>>;
  try {
    leased = await claimForMessageAction(userId, account.id, action);
  } catch (claimError) {
    if (!mailboxLeaseUnavailable(claimError)) throw claimError;
    await queueMailboxActions(userId, [{ accountId: account.id, messageId, action }], db);
    return { localOnly: false, queued: true };
  }
  let adapter: MailAdapter | undefined;
  let failure: unknown;
  try {
    // A delayed automatic read may have been superseded by a newer action.
    if (options) {
      const { data: current, error: readError } = await db.from("email_messages")
        .select("id")
        .eq("user_id", userId)
        .eq("id", messageId)
        .eq("opened_at", options.expectedOpenedAt)
        .maybeSingle();
      if (readError) throw new Error(readError.message);
      if (!current) return { localOnly: true };
    }
    adapter = await createAdapter(leased.account);
    let result: "done" | "local";
    try {
      result = await applyMailboxAction(db, leased.account, adapter, messageId, action);
    } catch (actionError) {
      if (actionError instanceof MailAccountError && actionError.status === 401) { failure = actionError; throw actionError; }
      if (!transientMailboxFailure(actionError)) throw actionError;
      await queueMailboxActions(userId, [{ accountId: account.id, messageId, action }], db);
      return { localOnly: false, queued: true };
    }
    // Changes queued earlier for this account go out with this one.
    try { await drainQueuedMailboxActions(leased.account, adapter, db); } catch { /* The next sync sends them. */ }
    return { localOnly: result === "local" };
  } finally {
    try {
      await adapter?.close();
    } finally {
      await releaseMailAccount(leased.account, leased.leaseId, failure);
    }
  }
}
/** Sends an account's queued changes now if the account is free; otherwise its next sync will. */
async function flushQueuedMailboxActions(userId: string, accountId: string, createAdapter: MailAdapterFactory = createMailAdapter) {
  let leased: Awaited<ReturnType<typeof claimMailAccount>>;
  try {
    leased = await claimMailAccount(userId, accountId);
  } catch {
    return { sent: 0, failed: 0 };
  }
  let adapter: MailAdapter | undefined;
  let failure: unknown;
  try {
    requireMailAccounts(leased.account.provider);
    adapter = await createAdapter(leased.account);
    return await drainQueuedMailboxActions(leased.account, adapter);
  } catch (error) {
    if (error instanceof MailAccountError && error.status === 401) failure = error;
    return { sent: 0, failed: 0 };
  } finally {
    try { await adapter?.close(); } finally { await releaseMailAccount(leased.account, leased.leaseId, failure); }
  }
}
type ReadAction = Extract<MailAction, "read" | "unread">;
/** One provider request for many messages of an account; messages it cannot reach get no outcome. */
async function mirrorBatchReadState(userId: string, accountId: string, ids: string[], action: ReadAction, createAdapter: MailAdapterFactory) {
  const db = createSupabaseAdmin();
  const mappings = new Map<string, { provider_id: string; removed: boolean }>();
  const pageSize = 500;
  // Prefer active folder memberships, as the single-message action does.
  for (let offset = 0; mappings.size < ids.length; offset += pageSize) {
    const { data, error } = await db
      .from("email_provider_messages")
      .select("message_id,provider_id,removed")
      .eq("user_id", userId)
      .eq("account_id", accountId)
      .in("message_id", ids)
      .order("removed", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    for (const mapping of data ?? []) {
      if (!mappings.has(mapping.message_id)) mappings.set(mapping.message_id, mapping);
    }
    if (!data || data.length < pageSize) break;
  }

  const retained = new Map<string, MailboxMirrorOutcome>();
  const providerIds = new Set<string>();
  const pending: string[] = [];
  // A provider tombstone keeps the saved copy, but there is no remote message left to update.
  for (const [id, mapping] of mappings) {
    if (mapping.removed) retained.set(id, "local-only");
    else { providerIds.add(mapping.provider_id); pending.push(id); }
  }
  if (providerIds.size === 0) return retained;
  const withPending = (outcome: MailboxMirrorOutcome) => new Map([...retained, ...pending.map((id) => [id, outcome] as const)]);

  try {
    const leased = await claimForMessageAction(userId, accountId, action);
    let adapter: MailAdapter | undefined;
    try {
      if (!leased.account.sync_actions) return new Map(ids.map((id) => [id, "local-only" as const]));
      adapter = await createAdapter(leased.account);
      if (!adapter.batchReadState) throw new Error("Mailbox adapter does not support batch read updates.");
      await adapter.batchReadState([...providerIds], action);
      return withPending("mirrored");
    } finally {
      try {
        await adapter?.close();
      } finally {
        await releaseMailAccount(leased.account, leased.leaseId);
      }
    }
  } catch (error) {
    if (!transientMailboxFailure(error)) return retained;
    // Busy or unreachable: the change applies here now and reaches the mailbox with the next sync.
    try {
      await queueMailboxActions(userId, pending.map((messageId) => ({ accountId, messageId, action })));
      return withPending("queued");
    } catch {
      return retained;
    }
  }
}
