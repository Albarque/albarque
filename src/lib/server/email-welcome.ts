import { randomUUID } from "crypto";
import { buildEmailCardPreview } from "@/lib/email-card-preview";
import type { EmailProvider, PendingEmailDraft } from "@/lib/types";
import { EmailServiceConfigError, getResendFromEmail, welcomeEmailMode } from "./email-config";
import { createResendClient } from "./resend-inbound";
import { createSupabaseAdmin } from "./supabase-admin";
import { isEditableDraftState, inboundDraftState, redactEmails } from "./email-draft-lifecycle";
import { recordDraftFailureEvent } from "./draft-failure-telemetry";
import { triageInsertFields } from "./email-triage-settlement";
import type { EmailDraftRow, EmailMessageRow, EmailSendAttemptRow, WelcomeEmailDeliveryResult } from "./email-service-types";
import { getFirstConfiguredConnector } from "./email-connectors";
import { mapDraftRow } from "./email-drafts";
import { sendAttemptErrorPayload } from "./email-send-workflow";
const WELCOME_RESEND_ID_PREFIX = "welcome-";
const WELCOME_SUBJECT = "Your Albarque is ready";
const WELCOME_SUMMARY = "Welcome to Albarque";
function buildWelcomeSuggestedReply(to: string, fromName: string) {
  return [
    `Hi ${to},`,
    "",
    `Your Albarque is ready. ${fromName} will help you triage inbound mail, draft replies, and remember the work that matters — all from one place.`,
    "",
    "When you forward an email to your Albarque address, it shows up in the Inbox with priority, a suggested reply, and the next step. Approve, revise, or reject before anything leaves your outbox.",
    "",
    "If you ever need a hand, just ask in chat.",
    "",
    `— ${fromName}`
  ].join("\n");
}
export async function createWelcomeDraft(
  userId: string,
  options: { to?: string; fromName?: string } = {}
): Promise<PendingEmailDraft> {
  const supabase = createSupabaseAdmin();
  const to = options.to?.trim();
  if (!to) {
    throw new EmailServiceConfigError(
      "Welcome drafts require a recipient. Set NEXT_PUBLIC_USER_EMAIL or pass `to`."
    );
  }
  const fromName = options.fromName?.trim() || "Albarque";
  const resendEmailId = `${WELCOME_RESEND_ID_PREFIX}${userId}`;
  const agentSender = getResendFromEmail();

  const { data: existingMessage, error: existingMessageError } = await supabase
    .from("email_messages")
    .select("*")
    .eq("user_id", userId)
    .eq("resend_email_id", resendEmailId)
    .maybeSingle();

  if (existingMessageError) {
    throw new Error(existingMessageError.message);
  }

  let message = existingMessage as EmailMessageRow | null;
  if (!message) {
    const receivedAt = new Date().toISOString();
    const triage = triageInsertFields({
      queue: "fyi",
      priority: "low",
      disposition: "inbox",
      flags: [],
      reason: "System welcome draft.",
      source: "system",
      summary: WELCOME_SUMMARY,
      suggestedAction: "Edit and send the welcome draft below.",
      labelSlugs: []
    }, receivedAt);
    const card = buildEmailCardPreview({
      subject: WELCOME_SUBJECT,
      textBody: buildWelcomeSuggestedReply(to, fromName)
    });
    const { data: inserted, error: insertError } = await supabase
      .from("email_messages")
      .insert({
        user_id: userId,
        route_key: "system",
        resend_email_id: resendEmailId,
        provider: "gmail",
        sender: agentSender,
        recipients: [to],
        cc: [],
        bcc: [],
        subject: WELCOME_SUBJECT,
        text_body: buildWelcomeSuggestedReply(to, fromName),
        html_body: null,
        message_id: `<${resendEmailId}@albarque.local>`,
        references_header: [],
        attachment_summaries: [],
        verification_matched: false,
        ...triage,
        card_preview: card.preview,
        card_content_flags: card.flags,
        card_updated_at: receivedAt,
        received_at: receivedAt
      })
      .select("*")
      .single();

    if (insertError || !inserted) {
      throw new Error(insertError?.message ?? "Could not create welcome message.");
    }
    message = inserted as EmailMessageRow;
  }

  const { data: existingDraft, error: existingDraftError } = await supabase
    .from("email_drafts")
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .eq("user_id", userId)
    .eq("message_id", message.id)
    .maybeSingle();

  if (existingDraftError) {
    throw new Error(existingDraftError.message);
  }

  if (existingDraft) {
    return mapDraftRow(existingDraft as EmailDraftRow);
  }

  const connector = await getFirstConfiguredConnector(userId);
  const fromEmail = connector?.from_email ?? to;
  const provider = (connector?.provider ?? "gmail") as EmailProvider;
  const suggestedReply = buildWelcomeSuggestedReply(to, fromName);

  const { data: insertedDraft, error: draftInsertError } = await supabase
    .from("email_drafts")
    .insert({
      user_id: userId,
      message_id: message.id,
      provider,
      to_email: to,
      from_email: fromEmail,
      subject: WELCOME_SUBJECT,
      summary: WELCOME_SUMMARY,
      suggested_reply: suggestedReply,
      action_items: ["Edit and send the welcome draft."],
      state: inboundDraftState,
      updated_at: new Date().toISOString()
    })
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .single();

  if (draftInsertError || !insertedDraft) {
    throw new Error(draftInsertError?.message ?? "Could not create welcome draft.");
  }

  return mapDraftRow(insertedDraft as EmailDraftRow);
}
export async function sendWelcomeEmailIfEnabled(
  userId: string,
  draft: Pick<PendingEmailDraft, "id">,
  env = process.env
): Promise<WelcomeEmailDeliveryResult> {
  const mode = welcomeEmailMode(env);
  if (mode === "draft") {
    return { mode, status: "skipped" };
  }

  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_drafts")
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .eq("user_id", userId)
    .eq("id", draft.id)
    .maybeSingle();

  if (error) {
    return { mode, status: "failed", error: redactEmails(error.message) };
  }
  if (!data) {
    return { mode, status: "failed", error: "Welcome draft not found." };
  }

  const row = data as EmailDraftRow;
  if ((row.state === "sent" || row.state === "delivered") && row.sent_message_id) {
    return { mode, status: "already_sent", sentMessageId: row.sent_message_id };
  }
  if (!isEditableDraftState(row.state)) {
    return { mode, status: "failed", error: `Welcome draft is ${row.state} and cannot be sent.` };
  }
  if (!row.message_id) {
    return { mode, status: "failed", error: "Welcome draft has no source message." };
  }

  let attempt: EmailSendAttemptRow | null;
  try {
    attempt = await insertWelcomeSendAttempt(userId, row, supabase);
  } catch (error) {
    return {
      mode,
      status: "failed",
      error: sendAttemptErrorPayload(error).errorMessage
    };
  }
  if (!attempt) {
    const refreshed = await getDraftSendState(userId, draft.id, supabase);
    if (refreshed?.state === "sent" || refreshed?.state === "delivered") {
      return { mode, status: "already_sent", sentMessageId: refreshed.sent_message_id ?? undefined };
    }
    return { mode, status: "delivery_unknown", error: "A welcome send attempt is already in progress." };
  }

  let sentMessageId: string;
  try {
    sentMessageId = await sendWelcomeResendMessage(row);
  } catch (error) {
    await markWelcomeSendFailed(userId, attempt.id, row, error, supabase);
    await recordDraftFailureEvent({
      userId,
      messageId: row.message_id,
      draftId: row.id,
      stage: "draft_send",
      error
    });
    return {
      mode,
      status: "failed",
      error: sendAttemptErrorPayload(error).errorMessage
    };
  }

  try {
    await finalizeWelcomeSend(userId, attempt.id, row, sentMessageId, supabase);
    return { mode, status: "sent", sentMessageId };
  } catch (error) {
    await markWelcomeSendUnknown(userId, attempt.id, row, sentMessageId, error, supabase);
    await recordDraftFailureEvent({
      userId,
      messageId: row.message_id,
      draftId: row.id,
      stage: "draft_send",
      error
    });
    return {
      mode,
      status: "delivery_unknown",
      sentMessageId,
      error: sendAttemptErrorPayload(error).errorMessage
    };
  }
}
async function insertWelcomeSendAttempt(
  userId: string,
  draft: EmailDraftRow,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const { data, error } = await db
    .from("email_send_attempts")
    .insert({
      user_id: userId,
      draft_id: draft.id,
      message_id: draft.message_id,
      provider: draft.provider,
      send_method: "resend",
      status: "sending",
      after_send: "done",
      idempotency_key: randomUUID(),
      provider_called_at: new Date().toISOString()
    })
    .select("*")
    .single();

  if (error) {
    if (/duplicate key|unique/i.test(error.message)) {
      return null;
    }
    throw new Error(error.message);
  }
  return data as EmailSendAttemptRow;
}
async function sendWelcomeResendMessage(draft: EmailDraftRow) {
  const response = await createResendClient().emails.send({
    from: getResendFromEmail(),
    to: draft.to_email,
    subject: draft.subject,
    text: draft.suggested_reply
  });

  if (response.error || !response.data) {
    throw new Error(response.error?.message ?? "Unable to send welcome email through Resend.");
  }

  return response.data.id;
}
async function finalizeWelcomeSend(
  userId: string,
  attemptId: string,
  draft: EmailDraftRow,
  sentMessageId: string,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const now = new Date().toISOString();
  const draftUpdate = await db
    .from("email_drafts")
    .update({
      state: "sent",
      sent_message_id: sentMessageId,
      send_method: "resend",
      last_error: null,
      updated_at: now
    })
    .eq("user_id", userId)
    .eq("id", draft.id);
  if (draftUpdate.error) throw new Error(draftUpdate.error.message);

  const attemptUpdate = await db
    .from("email_send_attempts")
    .update({
      status: "succeeded",
      provider_message_id: sentMessageId,
      completed_at: now,
      updated_at: now
    })
    .eq("id", attemptId);
  if (attemptUpdate.error) throw new Error(attemptUpdate.error.message);
}
async function markWelcomeSendFailed(
  userId: string,
  attemptId: string,
  draft: EmailDraftRow,
  error: unknown,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const payload = sendAttemptErrorPayload(error);
  const now = new Date().toISOString();
  await db
    .from("email_drafts")
    .update({
      state: "failed",
      last_error: payload.errorMessage,
      updated_at: now
    })
    .eq("user_id", userId)
    .eq("id", draft.id);
  await db
    .from("email_send_attempts")
    .update({
      status: "failed",
      error_class: payload.errorClass,
      error_message: payload.errorMessage,
      completed_at: now,
      updated_at: now
    })
    .eq("id", attemptId);
}
async function markWelcomeSendUnknown(
  userId: string,
  attemptId: string,
  draft: EmailDraftRow,
  sentMessageId: string,
  error: unknown,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const payload = sendAttemptErrorPayload(error);
  const now = new Date().toISOString();
  await db
    .from("email_drafts")
    .update({
      state: "delivery_unknown",
      sent_message_id: sentMessageId,
      send_method: "resend",
      last_error: payload.errorMessage,
      updated_at: now
    })
    .eq("user_id", userId)
    .eq("id", draft.id);
  await db
    .from("email_send_attempts")
    .update({
      status: "unknown",
      provider_message_id: sentMessageId,
      error_class: payload.errorClass,
      error_message: payload.errorMessage,
      completed_at: now,
      updated_at: now
    })
    .eq("id", attemptId);
}
async function getDraftSendState(
  userId: string,
  draftId: string,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const { data } = await db
    .from("email_drafts")
    .select("state,sent_message_id")
    .eq("user_id", userId)
    .eq("id", draftId)
    .maybeSingle();
  return data as Pick<EmailDraftRow, "state" | "sent_message_id"> | null;
}
