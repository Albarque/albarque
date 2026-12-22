import { emailCommandForBulkAction, patchForEmailMessageCommand, patchForEmailMessageCommandOn } from "@/lib/email-command-status";
import { accountMailboxMirroringEnabled, mirrorConversationCommand, mirrorMessageCommand, mirrorReadState } from "./mailbox-mirror";
import type { BulkEmailMessageAction, BulkEmailMessageQuerySelection, BulkEmailMessageResult, EmailMessageCommand, EmailTriagePatch, InboxMessageListItem, RoutedEmailMessage } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
import { hydrateEmailLabelsForMessages } from "./email-triage-label-store";
import { normalizeEmailTriagePatch, writeEmailTriage, runUserDraftFreshnessSync } from "./email-triage-settlement";
import { disableSpamRulesForMessage, recordEmailSenderSignal } from "./email-triage-rules";
import { EmailServiceConflictError, EmailServiceNotFoundError } from "./email-service-types";
import type { EmailMessageRow } from "./email-service-types";
import { inboxScopedMessagesQuery, mapEmailMessageRow, mapInboxMessageRows, resolveAttachmentSearchMessageIds } from "./email-inbox-projection";
import { inboxQueryFilters, type InboxQueryFilters } from "@/lib/inbox-query";
export async function applyEmailMessageCommand(
  userId: string,
  messageId: string,
  input: { command: EmailMessageCommand; expectedUpdatedAt?: string; expectedConversationHeadId?: string; conversation?: boolean; until?: string }
): Promise<InboxMessageListItem> {
  const { command, expectedUpdatedAt, expectedConversationHeadId } = input;
  const supabase = createSupabaseAdmin();
  if (command === "snooze" || command === "unsnooze") {
    return applyEmailConversationSnooze(userId, messageId, command === "snooze" ? input.until : undefined, supabase);
  }
  if (command === "mute" || command === "unmute") {
    return applyEmailConversationMute(userId, messageId, command === "mute", supabase);
  }
  let head: EmailMessageRow | undefined;
  if (input.conversation) {
    const result = await supabase.rpc("om_conversation_head_for_message", { p_user: userId, p_message: messageId });
    if (result?.error) throw new Error(result.error.message);
    head = Array.isArray(result?.data) ? result.data[0] as EmailMessageRow | undefined : undefined;
    if (expectedConversationHeadId && (head?.id ?? messageId) !== expectedConversationHeadId) {
      throw new EmailServiceConflictError("Conversation changed. Review the latest status.");
    }
  }

  const targetId = head?.id ?? messageId;
  if (isEmailMessageMarkerCommand(command)) {
    const updated = await applyEmailMessageMarkerCommand(userId, targetId, command);
    return targetId === messageId ? updated : { ...updated, id: messageId, conversationHeadId: targetId };
  }
  if (isEmailMessageWorkQueueCommand(command)) {
    const updated = await applyEmailMessageWorkQueueCommand(userId, targetId, command);
    return targetId === messageId ? updated : { ...updated, id: messageId, conversationHeadId: targetId };
  }

  let current = head;
  if (!current) {
    const { data, error } = await supabase.from("email_messages")
      .select("*").eq("user_id", userId).eq("id", messageId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new EmailServiceNotFoundError("Email message not found.");
    current = data as EmailMessageRow;
  }

  if (expectedUpdatedAt && expectedUpdatedAt !== current.triage_updated_at) {
    throw new EmailServiceConflictError("This message changed. Refresh Inbox and try again.");
  }

  const patch = patchForEmailMessageCommandOn(command, { queue: current.triage_queue, disposition: current.triage_disposition }, { conversation: input.conversation });
  const returningToInbox = patch.disposition === "inbox" && current.triage_disposition !== "inbox";
  const lifecycleCommand = returningToInbox && command !== "not_spam"
    ? current.triage_disposition === "spam" ? "not_spam" : "restore"
    : command;
  await mirrorMessageCommand(userId, current, lifecycleCommand);
  if (head) await mirrorConversationCommand(userId, head, lifecycleCommand);

  let updated: EmailMessageRow;
  if (head) {
    const result = await supabase.rpc("om_restore_conversation_status", {
      p_user: userId,
      p_message: messageId,
      p_expected_head: head.id,
      p_expected_updated: head.triage_updated_at ?? null,
      p_patch: patch,
    });
    if (result.error?.message?.includes("[conflict]")) {
      throw new EmailServiceConflictError("Conversation changed. Review the latest status.");
    }
    if (result.error || !result.data) throw new Error(result.error?.message ?? "Could not update Mail status.");
    updated = result.data as EmailMessageRow;
    await runUserDraftFreshnessSync(userId, targetId, "user", supabase);
  } else {
    updated = await writeEmailTriage(userId, targetId, { ...patch, expectedUpdatedAt }, "user", supabase) as EmailMessageRow;
  }

  try {
    if (lifecycleCommand === "mark_spam") {
      await recordEmailSenderSignal(userId, targetId, "spam", supabase);
    } else if (lifecycleCommand === "not_spam") {
      await recordEmailSenderSignal(userId, targetId, "not_spam", supabase);
      await disableSpamRulesForMessage(userId, targetId, supabase);
    } else if (lifecycleCommand === "archive") {
      await recordEmailSenderSignal(userId, targetId, "done", supabase);
    }
  } catch (signalError) {
    console.error("[email-service] sender signal update failed:", signalError);
  }



  const [item] = await mapInboxMessageRows(userId, [updated], supabase);
  return targetId === messageId ? item : { ...item, id: messageId, conversationHeadId: targetId };
}
/**
 * Snoozes (with `until`) or unsnoozes the whole conversation that holds the
 * message. Snooze stays inside Albarque: nothing is mirrored to Gmail or
 * Outlook (owner decision 2026-12-05).
 */
export async function applyEmailConversationSnooze(
  userId: string,
  messageId: string,
  until: string | undefined,
  supabase = createSupabaseAdmin(),
): Promise<InboxMessageListItem> {
  const result = await supabase.rpc("om_set_email_conversation_snooze", {
    p_user: userId,
    p_message: messageId,
    p_until: until ?? null,
  } as { p_user: string; p_message: string; p_until: string });
  if (result.error) {
    const message = result.error.message ?? "";
    if (message.includes("[not_found]")) throw new EmailServiceNotFoundError("Email message not found.");
    if (message.includes("[pinned]")) throw new EmailServiceConflictError("Unpin this conversation before snoozing it.");
    if (message.includes("[not_inbox]")) throw new EmailServiceConflictError("Only Inbox conversations can be snoozed.");
    if (message.includes("[muted]")) throw new EmailServiceConflictError("Unmute this conversation before snoozing it.");
    if (message.includes("[invalid_snooze]")) throw new EmailServiceConflictError("Choose a snooze time within the next year.");
    throw new Error(message || "Could not update snooze.");
  }
  const rows = (Array.isArray(result.data) ? result.data : result.data ? [result.data] : []) as EmailMessageRow[];
  const head = rows[0];
  if (!head) throw new EmailServiceNotFoundError("Email message not found.");
  const [item] = await mapInboxMessageRows(userId, [head], supabase);
  return head.id === messageId ? item : { ...item, id: messageId, conversationHeadId: head.id };
}
/**
 * Mutes or unmutes the whole conversation that holds the message. Muting an
 * Inbox conversation archives it first through the normal archive path, so the
 * archive reaches Gmail or Outlook only when mailbox actions are on. Later
 * incoming mail then arrives archived (see routeMutedConversationArrival).
 * Unmuting leaves the conversation where it is. Muting also ends a snooze.
 */
export async function applyEmailConversationMute(
  userId: string,
  messageId: string,
  muted: boolean,
  supabase = createSupabaseAdmin(),
): Promise<InboxMessageListItem> {
  if (muted) {
    const current = await supabase.rpc("om_conversation_head_for_message", { p_user: userId, p_message: messageId });
    if (current?.error) throw new Error(current.error.message);
    const head = Array.isArray(current?.data) ? current.data[0] as EmailMessageRow | undefined : undefined;
    if (head?.triage_disposition === "inbox") {
      await applyEmailMessageCommand(userId, messageId, { command: "archive", conversation: true, expectedConversationHeadId: head.id });
    }
  }
  const result = await supabase.rpc("om_set_email_conversation_mute", {
    p_user: userId,
    p_message: messageId,
    p_muted: muted,
  });
  if (result.error) {
    const message = result.error.message ?? "";
    if (message.includes("[not_found]")) throw new EmailServiceNotFoundError("Email message not found.");
    if (message.includes("[not_mutable]")) throw new EmailServiceConflictError("Only Inbox and archived conversations can be muted.");
    throw new Error(message || "Could not update mute.");
  }
  const rows = (Array.isArray(result.data) ? result.data : result.data ? [result.data] : []) as EmailMessageRow[];
  const head = rows[0];
  if (!head) throw new EmailServiceNotFoundError("Email message not found.");
  const [item] = await mapInboxMessageRows(userId, [head], supabase);
  return head.id === messageId ? item : { ...item, id: messageId, conversationHeadId: head.id };
}
type EmailMessageMarkerCommand = Extract<EmailMessageCommand, "flag" | "unflag" | "pin" | "unpin">;
function isEmailMessageMarkerCommand(command: EmailMessageCommand): command is EmailMessageMarkerCommand {
  return command === "flag" || command === "unflag" || command === "pin" || command === "unpin";
}
async function applyEmailMessageMarkerCommand(
  userId: string,
  messageId: string,
  command: EmailMessageMarkerCommand
): Promise<InboxMessageListItem> {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_messages")
    .select("*")
    .eq("user_id", userId)
    .eq("id", messageId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new EmailServiceNotFoundError("Email message not found.");

  const current = data as EmailMessageRow;
  const patch = buildEmailMessageMarkerPatch(current, command);
  // Flags reach the mailbox as Outlook flags, Gmail stars and IMAP \\Flagged; pins stay in Albarque.
  await mirrorMessageCommand(userId, current, command);
  let updated = current;
  if (patch) {
    const result = await supabase
      .from("email_messages")
      .update(patch)
      .eq("user_id", userId)
      .eq("id", messageId)
      .select("*")
      .single();
    if (result.error) throw new Error(result.error.message);
    updated = result.data as EmailMessageRow;
  }

  const [item] = await mapInboxMessageRows(userId, [updated], supabase);
  return item;
}
export function buildEmailMessageMarkerPatch(
  current: Pick<EmailMessageRow, "triage_disposition" | "user_flagged_at" | "user_pinned_at">,
  command: EmailMessageMarkerCommand,
  now = new Date().toISOString()
): Pick<EmailMessageRow, "user_flagged_at"> | Pick<EmailMessageRow, "user_pinned_at"> | null {
  if (command === "pin" && current.triage_disposition !== "inbox") {
    throw new EmailServiceConflictError("Only active Inbox messages can be pinned.");
  }
  if (command === "flag") return current.user_flagged_at ? null : { user_flagged_at: now };
  if (command === "unflag") return current.user_flagged_at ? { user_flagged_at: null } : null;
  if (command === "pin") return current.user_pinned_at ? null : { user_pinned_at: now };
  return current.user_pinned_at ? { user_pinned_at: null } : null;
}
export type EmailMessageWorkQueueCommand = Extract<
  EmailMessageCommand,
  "add_to_work_queue" | "defer_work_queue" | "reactivate_work_queue" | "complete_work_queue" | "remove_from_work_queue"
>;
function isEmailMessageWorkQueueCommand(command: EmailMessageCommand): command is EmailMessageWorkQueueCommand {
  return command === "add_to_work_queue" || command === "defer_work_queue" || command === "reactivate_work_queue"
    || command === "complete_work_queue" || command === "remove_from_work_queue";
}
export function buildEmailMessageWorkQueuePatch(
  current: { work_queue_status: string | null },
  command: EmailMessageWorkQueueCommand,
  now = new Date().toISOString()
): Record<string, string | null> | null {
  switch (command) {
    case "add_to_work_queue":
      if (current.work_queue_status === "active" || current.work_queue_status === "deferred") return null;
      return { work_queue_status: "active", work_queue_added_at: now, work_queue_added_by: "user", work_queue_done_at: null };
    case "defer_work_queue":
      return current.work_queue_status === "active" ? { work_queue_status: "deferred" } : null;
    case "reactivate_work_queue":
      return current.work_queue_status === "deferred" ? { work_queue_status: "active" } : null;
    case "complete_work_queue":
      return current.work_queue_status === "active" || current.work_queue_status === "deferred"
        ? { work_queue_status: "done", work_queue_done_at: now } : null;
    case "remove_from_work_queue":
      return current.work_queue_status
        ? { work_queue_status: null, work_queue_added_at: null, work_queue_added_by: null, work_queue_done_at: null } : null;
  }
}
async function applyEmailMessageWorkQueueCommand(
  _userId: string,
  _messageId: string,
  _command: EmailMessageWorkQueueCommand
): Promise<InboxMessageListItem> {
  throw new EmailServiceConflictError("Email Work Queue is retired. Flag this email to revisit it, or analyze it for proposals.");
}
export async function applyBulkEmailMessageAction(
  userId: string,
  input: { messageIds: string[]; action: BulkEmailMessageAction; until?: string; labelId?: string } | { selection: BulkEmailMessageQuerySelection; action: "mark_read" | "mark_unread" }
): Promise<BulkEmailMessageResult> {
  if ("selection" in input) {
    return applyBulkEmailReadStateToQuery(userId, input.selection, input.action);
  }
  const messageIds = Array.from(new Set(input.messageIds.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim())));
  if (messageIds.length === 0) {
    return { updatedCount: 0, updated: [], skipped: [], errors: [] };
  }
  if (messageIds.length > 100) {
    throw new EmailServiceConflictError("Bulk actions are limited to 100 messages at a time.");
  }

  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_messages")
    .select("id, account_id, triage_disposition, opened_at, user_flagged_at, user_pinned_at")
    .eq("user_id", userId)
    .in("id", messageIds);
  if (error) throw new Error(error.message);

  const owned = new Map(((data ?? []) as Pick<EmailMessageRow, "id" | "account_id" | "triage_disposition" | "opened_at" | "user_flagged_at" | "user_pinned_at">[]).map((row) => [row.id, row]));
  const updated: string[] = [];
  const skipped: string[] = messageIds.filter((id) => !owned.has(id));
  const errors: Array<{ messageId: string; error: string }> = [];

  if (input.action === "mark_read" || input.action === "mark_unread") {
    const changed = Array.from(owned.values())
      .filter((row) => input.action === "mark_read" ? !row.opened_at : Boolean(row.opened_at));
    const outcomes = await mirrorReadState(userId, changed, input.action);
    const changedIds = changed.map((row) => row.id).filter((id) => {
      if (outcomes.get(id) !== "failed") return true;
      errors.push({ messageId: id, error: "Mailbox action failed; local read state was preserved." });
      return false;
    });
    if (changedIds.length > 0) {
      let updateQuery = supabase
        .from("email_messages")
        .update({ opened_at: input.action === "mark_read" ? new Date().toISOString() : null })
        .eq("user_id", userId)
        .in("id", changedIds);
      updateQuery = input.action === "mark_read" ? updateQuery.is("opened_at", null) : updateQuery.not("opened_at", "is", null);
      const result = await updateQuery.select("id");
      if (result.error) throw new Error(result.error.message);
      updated.push(...((result.data ?? []) as Array<{ id?: string }>)
        .map((row) => row.id)
        .filter((id): id is string => Boolean(id)));
    }
    return { updatedCount: updated.length, updated, skipped, errors };
  }

  for (const id of messageIds) {
    const row = owned.get(id);
    if (!row) continue;
    try {
      const statusCommand = emailCommandForBulkAction(input.action);
      if (statusCommand) await applyEmailMessageCommand(userId, id, { command: statusCommand });
      else switch (input.action) {
        case "flag":
        case "unflag":
        case "pin":
        case "unpin":
          await applyEmailMessageMarkerCommand(userId, id, input.action);
          break;
        case "snooze":
          if (!input.until) throw new EmailServiceConflictError("Choose a snooze time within the next year.");
          await applyEmailConversationSnooze(userId, id, input.until, supabase);
          break;
        case "unsnooze":
          await applyEmailConversationSnooze(userId, id, undefined, supabase);
          break;
        case "mute":
        case "unmute":
          await applyEmailConversationMute(userId, id, input.action === "mute", supabase);
          break;
        case "add_to_work_queue":
          await applyEmailMessageWorkQueueCommand(userId, id, input.action);
          break;
        case "add_category":
        case "remove_category":
          if (!input.labelId) throw new EmailServiceConflictError("Choose a category.");
          await updateEmailMessageTriage(userId, id, input.action === "add_category" ? { addLabelIds: [input.labelId] } : { removeLabelIds: [input.labelId] });
          break;
      }
      updated.push(id);
    } catch (error) {
      errors.push({ messageId: id, error: error instanceof Error ? error.message : String(error) });
    }
  }

  return { updatedCount: updated.length, updated, skipped, errors };
}
async function applyBulkEmailReadStateToQuery(
  userId: string,
  selection: BulkEmailMessageQuerySelection,
  action: "mark_read" | "mark_unread"
): Promise<BulkEmailMessageResult> {
  const supabase = createSupabaseAdmin();
  // The list route derives its scope the same way, so the selection is exactly what the list shows.
  const filters = inboxQueryFilters(selection.query);
  const searchMessageIds = filters.query && !filters.conversations
    ? await resolveAttachmentSearchMessageIds(userId, filters.query, supabase)
    : undefined;
  const excluded = Array.from(new Set(selection.excludedMessageIds));
  const excludedSet = new Set(excluded);
  const scopedMessageIds = (await resolveInboxScopedMessageIds(
    userId,
    filters,
    searchMessageIds,
    supabase
  )).filter((messageId) => !excludedSet.has(messageId));
  if (accountMailboxMirroringEnabled() && scopedMessageIds.length) {
    const result: BulkEmailMessageResult = { updatedCount: 0, updated: [], skipped: [], errors: [] };
    for (let offset = 0; offset < scopedMessageIds.length; offset += 100) {
      const batch = await applyBulkEmailMessageAction(userId, { messageIds: scopedMessageIds.slice(offset, offset + 100), action });
      result.updatedCount += batch.updatedCount;
      result.updated.push(...batch.updated);
      result.skipped.push(...batch.skipped);
      result.errors.push(...batch.errors);
    }
    return result;
  }
  if (scopedMessageIds.length === 0) {
    return { updatedCount: 0, updated: [], skipped: [], errors: [] };
  }
  const openedAt = action === "mark_read" ? new Date().toISOString() : null;
  const messageIdChunks = Array.from(
    { length: Math.ceil(scopedMessageIds.length / 100) },
    (_, index) => scopedMessageIds.slice(index * 100, (index + 1) * 100)
  );
  const updatedIds = new Set<string>();

  for (const messageIdChunk of messageIdChunks) {
    let query = supabase
      .from("email_messages")
      .update({ opened_at: openedAt })
      .eq("user_id", userId)
      .in("id", messageIdChunk);
    query = action === "mark_read" ? query.is("opened_at", null) : query.not("opened_at", "is", null);
    const { data, error } = await query.select("id");
    if (error) throw new Error(error.message);
    for (const row of ((data ?? []) as Array<{ id?: string }>)) {
      if (row.id) updatedIds.add(row.id);
    }
  }

  const updated = Array.from(updatedIds);
  return { updatedCount: updated.length, updated, skipped: [], errors: [] };
}
async function resolveInboxScopedMessageIds(
  userId: string,
  filters: InboxQueryFilters,
  searchMessageIds: string[] | undefined,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const pageSize = 1000;
  const ids = new Set<string>();
  for (let offset = 0; ; offset += pageSize) {
    const query = inboxScopedMessagesQuery(userId, filters, db, searchMessageIds);
    const { data, error } = await query
      .select("id")
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Array<{ id?: string }>;
    for (const row of rows) {
      if (row.id) ids.add(row.id);
    }
    if (rows.length < pageSize) break;
  }
  return Array.from(ids);
}
const USER_TRIAGE_PATCH_FIELDS = [
  "queue", "priority", "disposition", "flags", "dueAt", "confidence", "reason",
  "addLabelIds", "removeLabelIds", "clearLabelIds", "suggestLabelIds",
  "acceptSuggestedLabelIds", "dismissSuggestedLabelIds", "clearDismissedLabelIds",
  "resetLockedFields", "expectedUpdatedAt", "triageLabel", "triagePriority",
] as const satisfies readonly (keyof EmailTriagePatch)[];
export async function updateEmailMessageTriage(
  userId: string,
  messageId: string,
  input: EmailTriagePatch
): Promise<RoutedEmailMessage> {
  const supabase = createSupabaseAdmin();
  // Settlement also accepts trusted rule and classifier metadata. Only copy user fields.
  const patch = Object.fromEntries(
    USER_TRIAGE_PATCH_FIELDS.filter(field => input[field] !== undefined).map(field => [field, input[field]]),
  );
  let row;
  if (input.expectedConversationHeadId) {
    const head = await supabase.rpc("om_conversation_head_for_message", { p_user: userId, p_message: messageId });
    const current = Array.isArray(head?.data) ? head.data[0] as EmailMessageRow | undefined : undefined;
    if (head?.error || !current || current.id !== input.expectedConversationHeadId || current.triage_updated_at !== input.expectedUpdatedAt) throw new EmailServiceConflictError("Conversation changed. Review the latest status.");
    let reverse: EmailMessageCommand | undefined;
    if (input.disposition && input.disposition !== current.triage_disposition) {
      reverse = input.disposition === "archived" ? "archive" : input.disposition === "spam" ? "mark_spam" : input.disposition === "trash" ? "mark_trash" : current.triage_disposition === "spam" ? "not_spam" : "restore";
      await mirrorMessageCommand(userId, current, reverse);
    }
    // The restore RPC expects normalized fields, built only from the user-editable copy above.
    const normalized = await normalizeEmailTriagePatch(userId, patch as EmailTriagePatch, supabase);
    const restored = await supabase.rpc("om_restore_conversation_status", {
      p_user: userId, p_message: messageId, p_expected_head: input.expectedConversationHeadId,
      p_expected_updated: input.expectedUpdatedAt ?? null, p_patch: normalized,
    });
    if (restored.error || !restored.data) throw new EmailServiceConflictError(restored.error?.message ?? "Conversation changed.");
    row = restored.data as EmailMessageRow;
    // The conversation action reached the other incoming messages too; once the undo has reverted
    // the conversation here, they follow best effort, as they did then.
    if (reverse) await mirrorConversationCommand(userId, current, reverse);
  } else row = await writeEmailTriage(userId, messageId, patch, "user", supabase);
  const labels = await hydrateEmailLabelsForMessages(userId, [messageId], supabase);
  return mapEmailMessageRow(row as EmailMessageRow, undefined, labels.get(messageId) ?? []);
}
export async function reclassifyRoutedEmailMessage(userId: string, messageId: string): Promise<RoutedEmailMessage> { throw new Error("ASSISTANT_UNAVAILABLE"); }
export { patchForEmailMessageCommand };
