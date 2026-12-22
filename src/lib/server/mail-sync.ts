import { mailSyncFailureMetadata, mailSyncFailureReason, type MailSyncPhase } from "./mail-sync-diagnostics";
import { accountSendReceipt, mailCapabilities, nativeSendId, type MailCapabilities, type MailTransport } from "@/lib/email-accounts";
import type { MailAdapterFactory } from "./mail-adapters";
import { mailingListHeaders } from "./mailing-list-headers";
import PostalMime from "postal-mime";
import { originalRecipientHints } from "./mail-recipient-hints";
import { createHash } from "node:crypto";
import { createSupabaseAdmin } from "./supabase-admin";
import { ensureEmailRoute } from "./email-connectors";
import { routeInboundEmail } from "./email-inbound-routing";
import { gmailProviderPlacement } from "./provider-placement";
import { closeMailRemovedFromProviderInbox, reopenMailBackInProviderInbox } from "./email-gmail-archive";
import { notifyNewMail, type ArrivedMail } from "./mail-notifications";
import { drainQueuedMailboxActions } from "./mail-actions";
import { createMailAdapter, type MailItem } from "./mail-adapters";
import { imapSyncSignal } from "./mail-imap-connection";
import { syncImportPlacement } from "./email-search-import";
import { claimMailAccount, releaseMailAccount, requireMailAccounts, MailAccountError, type StoredMailAccount } from "./mail-accounts";
import { MAX_INBOUND_ATTACHMENTS, decodeMimeAttachmentHeaderFilename, isDegradedAttachmentFilename, resolveAttachmentFilename } from "@/lib/email-attachments";
import type { EmailAttachmentSummary } from "@/lib/types";
type RawMimeAttachmentHeader = { filename: string; mimeType?: string };
function extractRawMimeAttachmentHeaders(raw: Buffer): RawMimeAttachmentHeader[] {
  const text = raw.toString("utf8");
  const headerBlocks: string[] = [];
  const firstBreak = text.search(/\r?\n\r?\n/);
  headerBlocks.push(firstBreak >= 0 ? text.slice(0, firstBreak) : text);

  const boundaryRegex = /\r?\n--[^\r\n]+\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = boundaryRegex.exec(text)) !== null) {
    if (/--\r?\n$/.test(match[0])) continue;
    const start = match.index + match[0].length;
    const endRel = text.slice(start, start + 16_384).search(/\r?\n\r?\n/);
    if (endRel >= 0) {
      headerBlocks.push(text.slice(start, start + endRel));
    }
  }

  const results: RawMimeAttachmentHeader[] = [];
  for (const block of headerBlocks) {
    const unfolded = block.replace(/\r?\n([ \t]+)/g, " ");
    let dispositionLine: string | undefined;
    let contentTypeLine: string | undefined;
    for (const line of unfolded.split(/\r?\n/)) {
      const colon = line.indexOf(":");
      if (colon <= 0) continue;
      const name = line.slice(0, colon).trim().toLowerCase();
      const value = line.slice(colon + 1).trim();
      if (name === "content-disposition") dispositionLine = value;
      else if (name === "content-type") contentTypeLine = value;
    }
    if (!dispositionLine && !contentTypeLine) continue;
    const dispName = decodeMimeAttachmentHeaderFilename(dispositionLine, ["filename", "name"]);
    const ctName = decodeMimeAttachmentHeaderFilename(contentTypeLine, ["name", "filename"]);
    if (!dispName && !ctName) continue;
    const mimeType = contentTypeLine?.split(";", 1)[0]?.trim().toLowerCase() || undefined;
    results.push({ filename: resolveAttachmentFilename(dispName, ctName), mimeType });
  }
  return results;
}
function filenameExtension(name: string | null | undefined): string | null {
  if (!name) return null;
  const match = name.trim().match(/(\.[a-z0-9]{1,10})$/i);
  return match ? match[1].toLowerCase() : null;
}
function takeMatchingRawFilename(
  remaining: RawMimeAttachmentHeader[],
  rawName: string | null | undefined,
  mimeType: string | null | undefined,
): string | undefined {
  if (remaining.length === 0) return undefined;
  const ext = filenameExtension(rawName);
  const mime = mimeType?.toLowerCase();
  const findClean = (predicate: (h: RawMimeAttachmentHeader) => boolean) =>
    remaining.findIndex((h) => !isDegradedAttachmentFilename(h.filename) && predicate(h));

  let matchIdx = -1;
  if (ext && mime) {
    matchIdx = findClean((h) => h.mimeType === mime && filenameExtension(h.filename) === ext);
  }
  if (matchIdx < 0 && ext) {
    matchIdx = findClean((h) => filenameExtension(h.filename) === ext);
  }
  if (matchIdx < 0 && mime && !ext) {
    matchIdx = findClean((h) => h.mimeType === mime);
  }
  if (matchIdx < 0 && !ext && !mime) {
    matchIdx = findClean(() => true);
  }
  return matchIdx >= 0 ? remaining.splice(matchIdx, 1)[0].filename : undefined;
}
function addresses(
  values:
    | Array<{
        address?: string;
        name?: string;
        group?: Array<{ address?: string; name?: string }>;
      }>
    | undefined,
): string[] {
  return (values ?? []).flatMap((value) =>
    value.group
      ? addresses(value.group)
      : value.address
        ? [value.name ? `${value.name} <${value.address}>` : value.address]
        : [],
  );
}
function isOutgoingMail(capabilities: MailCapabilities, role: string, item: MailItem) {
  // IMAP flags can include custom keywords; only a mailbox kept in system labels supplies SENT.
  return role === "sent" || (capabilities.stateFromLabels && item.flags.includes("SENT"));
}
export async function importAccountMail(
  account: StoredMailAccount,
  item: MailItem,
  role: string,
  /** Older mail fetched by a whole-mailbox search: stored in its provider mailbox state and never triaged. */
  importOptions: { searchImport?: { placement: "inbox" | "archived" } } = {},
) {
  let phase: MailSyncPhase = "import_route_lookup";
  try {
    const db = createSupabaseAdmin(),
      route = await ensureEmailRoute(account.user_id);
    phase = "mime_parse";
    if (!item.raw) throw new Error("Message MIME missing.");
    // Inline RFC822 parts would start fresh parsers that reset the MIME depth limit.
    const parsed = await PostalMime.parse(item.raw, { forceRfc822Attachments: true });
    const bytes = new Map<string, Buffer>();
    const parsedAttachments = (parsed.attachments ?? []).slice(0, MAX_INBOUND_ATTACHMENTS);
    const hasDegradedFilename = parsedAttachments.some((a) =>
      isDegradedAttachmentFilename(a.filename),
    );
    const remainingRawHeaders = hasDegradedFilename
      ? extractRawMimeAttachmentHeaders(item.raw)
      : [];
    if (hasDegradedFilename) {
      for (const a of parsedAttachments) {
        if (isDegradedAttachmentFilename(a.filename)) continue;
        const resolved = resolveAttachmentFilename(a.filename);
        const claimedIdx = remainingRawHeaders.findIndex((h) => h.filename === resolved);
        if (claimedIdx >= 0) remainingRawHeaders.splice(claimedIdx, 1);
      }
    }
    const attachments: EmailAttachmentSummary[] = parsedAttachments.map(
      (a, index) => {
        const id = createHash("sha256")
          .update(item.id + ":" + index)
          .digest("hex");
        const content = Buffer.from(a.content as ArrayBuffer);
        bytes.set(id, content);
        const fallbackFilename = isDegradedAttachmentFilename(a.filename)
          ? takeMatchingRawFilename(remainingRawHeaders, a.filename, a.mimeType)
          : undefined;
        return {
          id,
          filename: resolveAttachmentFilename(a.filename, fallbackFilename),
          contentType: a.mimeType,
          size: content.length,
          contentId: a.contentId,
          disposition: a.disposition ?? undefined,
          // postal-mime reads the Content-Type method of a calendar part; routing parses the invite.
          ...(a.method ? { calendarMethod: a.method.toUpperCase() } : {}),
        };
      },
    );
    const capabilities = mailCapabilities(account.transport);
    const direction = isOutgoingMail(capabilities, role, item) ? "outgoing" : "incoming";
    let key =
      account.legacy_connector_id && account.provider === "gmail"
        ? `gmail:${item.id}`
        : `account:${account.id}:${(capabilities.folderScopedIds
            ? // Disambiguate byte-identical IMAP copies whose inferred direction differs by folder (e.g. Sent vs Archive).
              createHash("sha256").update(`${direction}:`).update(item.raw)
            : createHash("sha256").update(item.id)
          ).digest("hex")}`;
    if (capabilities.folderScopedIds && !(account.legacy_connector_id && account.provider === "gmail")) {
      // Mail imported before the direction prefix used the raw-byte hash. Keep that key when a stored
      // copy with the same direction exists, so moved or re-validated messages are not imported twice.
      const legacyKey = `account:${account.id}:${createHash("sha256").update(item.raw).digest("hex")}`;
      const { data: legacyCopy, error: legacyError } = await db
        .from("email_messages")
        .select("resend_email_id")
        .eq("user_id", account.user_id)
        .eq("account_id", account.id)
        .eq("direction", direction)
        .eq("resend_email_id", legacyKey)
        .limit(1)
        .maybeSingle();
      if (legacyError) throw new Error("Unable to check earlier imports.");
      if (legacyCopy) key = legacyKey;
    }
    if (direction === "outgoing") {
      phase = "sent_lineage";
      const receiptKeys = [`account-sent:${account.id}:${accountSendReceipt(account.id, item.id)}`];
      if (parsed.messageId) {
        receiptKeys.push(`account-sent:${account.id}:${accountSendReceipt(account.id, parsed.messageId)}`);
      }
      const { data: sentSnapshot, error: snapshotError } = await db
        .from("email_messages")
        .select("resend_email_id")
        .eq("user_id", account.user_id)
        .eq("account_id", account.id)
        .eq("direction", "outgoing")
        .in("resend_email_id", receiptKeys)
        .limit(1)
        .maybeSingle();
      if (snapshotError) throw new Error("Unable to check sent-mail lineage.");
      if (sentSnapshot) key = sentSnapshot.resend_email_id;
    }
    phase = "mail_routing";
    const routed = await routeInboundEmail(
      {
        routeKey: route.route_key,
        resendEmailId: key,
        from: addresses(parsed.from ? [parsed.from] : [])[0] ?? "unknown",
        to: addresses(parsed.to),
        cc: addresses(parsed.cc),
        bcc: addresses(parsed.bcc),
        originalRecipientHints: originalRecipientHints(parsed.headers),
        ...(() => {
          const metadata=mailingListHeaders(parsed.headers,account.transport);
          return {listId:metadata.listId ?? undefined,listUnsubscribe:metadata.unsubscribe ?? undefined,mailingListMetadata:metadata};
        })(),
        subject: parsed.subject ?? "",
        text: parsed.text ?? "",
        html: parsed.html ?? undefined,
        messageId:
          parsed.messageId ??
          `<${createHash("sha256").update(key).digest("hex")}@import.albarque.invalid>`,
        references: (parsed.references ?? "").split(/\s+/).filter(Boolean),
        inReplyTo: parsed.inReplyTo,
        receivedAt: item.receivedAt ?? parsed.date ?? new Date().toISOString(),
        // Every account takes the provider's read state when a message is first stored.
        ...(item.read !== undefined ? { providerRead: item.read } : {}),
        attachments,
        direction,
        ...(account.provider === "gmail"
          ? {
              gmailMessageId: item.id,
              gmailThreadId: item.threadId ?? null,
              gmailLabels: item.flags,
              providerPlacement: gmailProviderPlacement(item.flags),
            }
          : {}),
      },
      {
        attachmentBytesById: bytes,
        ...(importOptions.searchImport ? { searchImport: importOptions.searchImport } : {}),
        account: {
          id: account.id,
          userId: account.user_id,
          provider: account.provider,
          generation: account.generation,
          leaseId: account.lease_id!,
        },
      },
    );
    if (routed?.excluded === "support_verification") return null;
    phase = "persistence_lookup";
    const { data, error } = await db
      .from("email_messages")
      .select("id")
      .eq("user_id", account.user_id)
      .eq("resend_email_id", key)
      .single();
    if (!error) return data.id as string;
    // Admission takes a Gmail message this mailbox already stored under another import key (for
    // example Albarque's own sent copy) as a duplicate of that copy, so map the item to it.
    if (routed?.duplicate && account.provider === "gmail") {
      const { data: copy, error: copyError } = await db
        .from("email_messages")
        .select("id")
        .eq("user_id", account.user_id)
        .eq("account_id", account.id)
        .eq("gmail_message_id", item.id)
        .maybeSingle();
      if (!copyError && copy) return copy.id as string;
    }
    throw new Error("Imported message was not persisted.");
  } catch (error) {
    console.error("[mail-import] failed", { accountId: account.id, ...mailSyncFailureMetadata(phase, error) });
    throw error;
  }
}
/** Batch existing IDs without changing provider import ordering or cursor ownership. */
export async function loadExistingProviderMessageIds(userId: string, accountId: string, providerIds: string[], db = createSupabaseAdmin()) {
  const ids = [...new Set(providerIds)];
  const existing = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (let start = 0; start < ids.length; start += 100) {
    const batch = ids.slice(start, start + 100);
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await db.from("email_provider_messages").select("provider_id,message_id")
        .eq("user_id", userId).eq("account_id", accountId).in("provider_id", batch)
        .order("id").range(offset, offset + 999);
      if (error) throw new Error("Unable to load existing mailbox messages.");
      for (const row of data ?? []) {
        if (existing.has(row.provider_id) && existing.get(row.provider_id) !== row.message_id) ambiguous.add(row.provider_id);
        if (!existing.has(row.provider_id)) existing.set(row.provider_id, row.message_id);
      }
      if ((data?.length ?? 0) < 1000) break;
    }
  }
  // Legacy folder copies can disagree. Preserve the original single-ID lookup
  // semantics for those exceptional IDs rather than choosing a different copy.
  for (const providerId of ambiguous) {
    const { data, error } = await db.from("email_provider_messages").select("message_id")
      .eq("user_id", userId).eq("account_id", accountId).eq("provider_id", providerId).limit(1).maybeSingle();
    if (error) throw new Error("Unable to resolve existing mailbox message.");
    if (data?.message_id) existing.set(providerId, data.message_id); else existing.delete(providerId);
  }
  return existing;
}
/** A pass ends its extra batches here, well inside the 90-second mailbox lease. */
const SYNC_TIME_BUDGET_MS = 40_000;
/** Batches in a row for one folder while it still has mail waiting (a first import, a burst). */
const MAX_BATCHES_PER_FOLDER = 5;
/** Errors that concern the whole account, not one folder: sign-in, a lost lease, a limit. */
function accountWideFailure(error: unknown) {
  if (error instanceof MailAccountError && [401, 403, 429].includes(error.status)) return true;
  if (typeof error === "object" && error !== null && "authenticationFailed" in error && error.authenticationFailed === true) return true;
  return error instanceof Error && error.message === "Mailbox batch commit rejected.";
}
/** Mail already stored that the provider says is no longer in its Inbox. */
function leftProviderInbox(capabilities: MailCapabilities, role: string, item: MailItem) {
  if (capabilities.stateFromLabels) return item.removed === true || !item.flags.includes("INBOX");
  return role === "inbox" && item.removed === true;
}
/**
 * Incoming mail found outside the provider's Inbox (archived, or filed in a folder or label) is
 * stored where it is instead of being sorted into Needs action as new mail. Sent mail is unchanged.
 */
export function filedImportOptions(transport: MailTransport, role: string, item: MailItem) {
  if (isOutgoingMail(mailCapabilities(transport), role, item)) return {};
  return syncImportPlacement(transport, role, item.flags) === "archived"
    ? { searchImport: { placement: "archived" as const, origin: "filed" as const } }
    : {};
}
/** Stored or new mail the provider has in its Inbox. */
function inProviderInbox(capabilities: MailCapabilities, role: string, item: MailItem) {
  if (capabilities.stateFromLabels) return item.flags.includes("INBOX");
  return role === "inbox";
}
export async function syncMailAccount(userId: string, id: string, createAdapter: MailAdapterFactory = createMailAdapter) {
  requireMailAccounts();
  const { account, leaseId } = await claimMailAccount(userId, id);
  const imapSignal = imapSyncSignal(account.transport);
  let adapter: Awaited<ReturnType<MailAdapterFactory>> | undefined;
  let failure: unknown;
  let phase: MailSyncPhase = "authorization";
  try {
    requireMailAccounts(account.provider);
    if (!mailCapabilities(account.transport).sync)
      throw new MailAccountError(
        "Reconnect with OAuth for direct synchronization.",
        409,
      );
    adapter = await createAdapter(account, account.email, imapSignal);
    const capabilities = adapter.capabilities;
    const db = createSupabaseAdmin();
    // Changes made in Albarque while the account was busy go to the mailbox before it is read again.
    phase = "queued_actions";
    if (account.sync_actions) await drainQueuedMailboxActions(account, adapter, db, undefined, imapSignal);
    phase = "folders";
    const folders = await adapter.folders();
    imapSignal?.throwIfAborted();
    phase = "folder_storage";
    const { data: knownFolders, error: folderReadError } = await db
      .from("email_account_folders")
      .select("id,provider_id")
      .eq("user_id", userId)
      .eq("account_id", id);
    if (folderReadError)
      throw new Error("Unable to reconcile mailbox folders.");
    const discoveredIds = new Set(folders.map((folder) => folder.id));
    const removedFolderIds = (knownFolders ?? [])
      .filter((folder) => !discoveredIds.has(folder.provider_id))
      .map((folder) => folder.id);
    if (removedFolderIds.length) {
      const { error } = await db
        .from("email_account_folders")
        .update({ role: "removed" })
        .eq("user_id", userId)
        .eq("account_id", id)
        .in("id", removedFolderIds);
      if (error) throw new Error("Unable to retain removed folder metadata.");
      const { error: mappingError } = await db
        .from("email_provider_messages")
        .update({ removed: true })
        .eq("user_id", userId)
        .eq("account_id", id)
        .in("folder_id", removedFolderIds);
      if (mappingError)
        throw new Error("Unable to reconcile removed folder memberships.");
    }

    if (folders.length) {
      const { error } = await db.from("email_account_folders").upsert(
        folders.map((folder) => ({
          user_id: userId,
          account_id: id,
          provider_id: folder.id,
          name: folder.name,
          path: folder.path ?? folder.name,
          role: folder.role,
        })),
        { onConflict: "account_id,provider_id" },
      );
      if (error) throw new Error("Unable to store folders.");
    }
    const { data: stored, error } = await db
      .from("email_account_folders")
      .select("*")
      .eq("user_id", userId)
      .eq("account_id", id)
      .not("role", "in", "(trash,junk,spam,drafts,removed,label)")
      .order("last_sync_at", { ascending: true, nullsFirst: true });
    if (error) throw new Error("Unable to load folders.");
    // The Inbox is read on every pass; the other folders take turns behind it.
    // Gmail reads all mail through one "all" folder. An IMAP "All Mail" folder (\All) is not the Inbox.
    const isInbox = (folder: { role: string }) =>
      folder.role === "inbox" || (folder.role === "all" && capabilities.stateFromLabels);
    const plan = [
      ...(stored ?? []).filter(isInbox),
      ...(stored ?? []).filter((folder) => !isInbox(folder)).slice(0, 1),
    ];
    const deadline = Date.now() + SYNC_TIME_BUDGET_MS;
    const knownIds = async (providerIds: string[]) =>
      new Set((await loadExistingProviderMessageIds(userId, id, providerIds, db)).keys());
    let imported = 0;
    // Mail still waiting when the pass ran out of time or batches: the account is due again at once.
    let more = false;
    const arrived: ArrivedMail[] = [];
    for (const folder of plan) {
      try {
        let cursor = folder.cursor as Record<string, unknown>;
        for (let round = 0; round < MAX_BATCHES_PER_FOLDER; round++) {
          phase = "batch_read";
          const batch = await adapter.batch(
            { id: folder.provider_id, name: folder.name, role: folder.role },
            cursor ?? {},
            account.import_since,
            knownIds,
          );
          imapSignal?.throwIfAborted();
          // The message stays in the provider mailbox; say so instead of stalling the folder on it.
          if (batch.oversized) console.warn("[mail-sync] oversized messages skipped", { accountId: id, count: batch.oversized });
          phase = "message_lookup";
          const existing = await loadExistingProviderMessageIds(userId, id, batch.items.map(item => item.id), db);
          const mappings = [];
          const leftInbox: string[] = [];
          const placements = new Map<string, "trash" | "spam">();
          const backInInbox: string[] = [];
          for (const item of batch.items) {
            phase = "message_import";
            const old = existing.get(item.id);
            // Flag-only items carry no message; one that was never imported has nothing to update.
            const messageId = item.removed || !item.raw
              ? old
              : (old ?? (await importAccountMail(account, item, folder.role, filedImportOptions(account.transport, folder.role, item))));
            if (!messageId) continue;
            existing.set(item.id, messageId);
            mappings.push({
              provider_id: item.id,
              message_id: messageId,
              flags: item.flags,
              // om_commit_mail_batch follows later read changes for accounts with mailbox actions on.
              read: item.removed ? null : (item.read ?? null),
              removed: item.removed ?? false,
            });
            if (!old && !item.removed) {
              imported++;
              if (isInbox(folder) && (folder.role !== "all" || item.flags.includes("INBOX")))
                arrived.push({ messageId, receivedAt: item.receivedAt });
            }
            if (old && leftProviderInbox(capabilities, folder.role, item)) {
              leftInbox.push(messageId);
              if (item.flags.includes("TRASH")) placements.set(messageId, "trash");
              else if (item.flags.includes("SPAM")) placements.set(messageId, "spam");
            } else if (!item.removed && inProviderInbox(capabilities, folder.role, item)) backInInbox.push(messageId);
          }
          phase = "batch_commit";
          const { error: commitError } = await db.rpc("om_commit_mail_batch", {
            p_account_id: id,
            p_user_id: userId,
            p_lease_id: leaseId,
            p_generation: account.generation,
            p_folder_id: folder.id,
            p_cursor: batch.cursor,
            p_mappings: mappings,
          });
          if (commitError) throw new Error("Mailbox batch commit rejected.");
          cursor = batch.cursor;
          if (leftInbox.length) {
            // Mail archived, deleted or junked in the provider's own apps is handled; it leaves Needs action here too.
            try { await closeMailRemovedFromProviderInbox(userId, account.transport, leftInbox, db, placements); }
            catch { console.error("[mail-sync] provider inbox removals were not closed", { accountId: id }); }
          }
          if (backInInbox.length) {
            // Mail moved back into the Inbox in the provider's own apps returns to the Inbox here.
            try { await reopenMailBackInProviderInbox(userId, account.transport, backInInbox, db); }
            catch { console.error("[mail-sync] mail back in the provider inbox was not reopened", { accountId: id }); }
          }
          if (!batch.more) break;
          if (round === MAX_BATCHES_PER_FOLDER - 1 || Date.now() > deadline) { more = true; break; }
        }
      } catch (error) {
        imapSignal?.throwIfAborted();
        // One folder the server will not open must not stop the Inbox or the account.
        if (isInbox(folder) || accountWideFailure(error)) throw error;
        console.warn("[mail-sync] folder skipped", { accountId: id, ...mailSyncFailureMetadata(phase, error) });
        await db.from("email_account_folders").update({ last_sync_at: new Date().toISOString() })
          .eq("id", folder.id).eq("account_id", id).eq("user_id", userId);
      }
      if (Date.now() > deadline) break;
    }
    if (arrived.length) {
      try { await notifyNewMail(userId, account, arrived, db); }
      catch { console.warn("[mail-sync] new-mail notification failed", { accountId: id }); }
    }
    phase = "sent_reconciliation";
    if (adapter.confirmSent) {
      const { data: attempts, error } = await db
        .from("email_send_attempts")
        .select("id,provider_message_id")
        .eq("user_id", userId)
        .eq("account_id", id)
        .eq("status", "unknown")
        .not("provider_message_id", "is", null)
        .limit(5);
      if (error) throw new Error("Unable to reconcile accepted sends.");
      for (const attempt of attempts ?? [])
        if (
          nativeSendId(id, attempt.provider_message_id) &&
          (await adapter.confirmSent(
            nativeSendId(id, attempt.provider_message_id)!,
          ))
        ) {
          const { error } = await db.rpc("om_confirm_account_send", {
            p_user_id: userId,
            p_account_id: id,
            p_lease_id: leaseId,
            p_generation: account.generation,
            p_attempt_id: attempt.id,
            p_provider_id: attempt.provider_message_id,
          });
          if (error)
            throw new Error("Sent confirmation could not be recorded.");
        }
    }
    return { imported, folders: folders.length, more };
  } catch (error) {
    failure = imapSignal?.aborted ? imapSignal.reason : error;
    console.error("[mail-sync] failed", { accountId: id, ...mailSyncFailureMetadata(phase, failure) });
    throw failure;
  } finally {
    // A connection that fails to close must not keep the account leased or hide the sync's own outcome.
    try { await adapter?.close(); } catch { console.warn("[mail-sync] adapter close failed", { accountId: id }); }
    await releaseMailAccount(account, leaseId, failure, true, failure === undefined ? undefined : mailSyncFailureReason(phase, failure));
  }
}
