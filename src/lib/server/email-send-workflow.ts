import { recordDraftFailureEvent } from "./draft-failure-telemetry";
import { EmailServiceConfigError } from "./email-config";
import { redactEmails } from "./email-draft-lifecycle";
import { EmailServiceConflictError, EmailServiceDeliveryError, EmailServiceNotFoundError, type EmailDraftStateRow, type EmailSendAfter, type EmailSendAttemptRow, type EmailSendClaimRow, type EmailSendMethod } from "./email-service-types";
import { MailAccountError } from "./mail-accounts";
import { OutboundSendFailure, type OutboundMessage, type OutboundReceipt, type OutboundSender } from "./outbound-sender";
import type { createSupabaseAdmin } from "./supabase-admin";
type Db = ReturnType<typeof createSupabaseAdmin>;
/**
 * The send attempt lifecycle for a draft: claim it, mark the attempt sending, hand the message to one
 * outbound sender, then record the receipt, the failure or the unknown outcome.
 *
 * A claim is the idempotency guard. The claim functions refuse a draft that is already sending, sent
 * or delivery_unknown, so one draft reaches a provider at most once per successful claim. An attempt
 * ends in exactly one state: succeeded (finalized with a receipt), failed (nothing was sent; the draft
 * can be sent again) or unknown (it may have been sent; nothing resends it until sync or the user
 * resolves it).
 */

/** Claims the draft for one send attempt, or explains why it cannot be sent. */
export async function claimDraftSend(
  userId: string,
  draftId: string,
  afterSend: EmailSendAfter,
  db: Db,
  expectedUpdatedAt?: string,
  independentSmtp = false
) {
  const claimFunction = independentSmtp ? "om_claim_independent_smtp_send" : expectedUpdatedAt ? "om_approval_claim_send" : "om_claim_email_draft_send";
  const { data, error } = await db.rpc(claimFunction, {
    ...(independentSmtp || expectedUpdatedAt ? { p_expected: expectedUpdatedAt ?? null } : {}),
    p_user_id: userId,
    p_draft_id: draftId,
    p_after_send: afterSend
  });
  if (error) {
    if (error.message.includes("OUTREACH_POLICY_BLOCKED")) {
      const reason = error.message.split("OUTREACH_POLICY_BLOCKED:")[1]?.split("\n")[0]?.trim();
      throw new EmailServiceConflictError(reason || "Outreach policy blocked this send.");
    }
    throw new Error(error.message);
  }

  const claim = firstRpcRow<EmailSendClaimRow>(data);
  if (claim) return claim;

  const { data: current, error: currentError } = await db
    .from("email_drafts")
    .select("id,state")
    .eq("user_id", userId)
    .eq("id", draftId)
    .maybeSingle();
  if (currentError) throw new Error(currentError.message);
  if (!current) throw new EmailServiceNotFoundError("Draft not found.");

  const state = (current as EmailDraftStateRow).state;
  throw new EmailServiceConflictError(`Draft is ${state} and cannot be sent.`);
}
/**
 * Sends a claimed draft through its sender and records the outcome on the attempt.
 *
 * `beforeContact` runs just before the attempt is marked sending; a failure there fails the attempt
 * like any other failure before the provider is contacted. On success the attempt is finalized with
 * the receipt. When the provider accepted the message but finalizing fails, the attempt is left
 * unknown and the caller is told not to resend. Rejects with the error to show the caller.
 */
export async function deliverClaimedSend(input: {
  userId: string;
  claim: EmailSendClaimRow;
  sender: OutboundSender;
  message: OutboundMessage;
  db: Db;
  beforeContact?: () => Promise<void>;
}): Promise<{ receipt: OutboundReceipt; sentAt?: string; providerAcceptedAt: number }> {
  const { userId, claim, sender, message, db } = input;
  const accountId = sender.accountId;
  let receipt: OutboundReceipt;
  try {
    receipt = await sender.send(message, {
      beforeContact: async () => {
        await input.beforeContact?.();
        await markEmailSendAttemptSending(claim.attempt_id, sender.sendMethod, db);
      },
      ...(accountId ? {
        onPrepared: async (providerMessageId: string) => {
          const { error } = await db.from("email_send_attempts").update({ provider_message_id: providerMessageId })
            .eq("id", claim.attempt_id).eq("user_id", userId).eq("account_id", accountId);
          if (error) throw new Error("Unable to record provider draft identity.");
        },
      } : {}),
    });
  } catch (error) {
    // A sender rejects only with an OutboundSendFailure. Anything else is treated as possibly sent.
    const failure = error instanceof OutboundSendFailure
      ? error
      : OutboundSendFailure.unknown(error, new EmailServiceDeliveryError("Delivery could not be confirmed. Check Sent before sending again.", false));
    if (failure.delivery === "not_sent") await failClaimedEmailSend(claim, failure.recordedError, db);
    else await markClaimedEmailSendUnknown(claim, failure.providerMessageId ?? "", sender.sendMethod, failure.recordedError, db);
    throw failure.userError;
  }
  const providerAcceptedAt = performance.now();

  try {
    const finalized = receipt.submission
      ? await rpcRequired<EmailSendAttemptRow>(db, "om_finalize_independent_smtp_send", {
          p_user_id: userId, p_attempt_id: claim.attempt_id, p_provider_message_id: receipt.providerMessageId, p_snapshot: receipt.submission
        }, "Could not record the accepted SMTP message.")
      : await rpcRequired<EmailSendAttemptRow>(db, "om_finalize_email_draft_send", {
          p_attempt_id: claim.attempt_id, p_provider_message_id: receipt.providerMessageId, p_send_method: sender.sendMethod
        }, "Could not finalize email send.");
    return { receipt, sentAt: finalized.completed_at ?? undefined, providerAcceptedAt };
  } catch (error) {
    await markClaimedEmailSendUnknown(claim, receipt.providerMessageId, sender.sendMethod, error, db);
    if (claim.message_id) {
      await recordDraftFailureEvent({ userId, messageId: claim.message_id, draftId: claim.draft_id, stage: "draft_send", error });
    }
    throw new EmailServiceDeliveryError(
      "The email provider accepted the message, but Albarque could not confirm its status. Do not resend; check your Sent folder.",
      false
    );
  }
}
async function markEmailSendAttemptSending(attemptId: string, sendMethod: EmailSendMethod, db: Db) {
  await rpcRequired<EmailSendAttemptRow>(
    db,
    "om_mark_email_send_attempt_sending",
    { p_attempt_id: attemptId, p_send_method: sendMethod },
    "Could not mark send attempt as sending."
  );
}
/** Fails the attempt, so the draft can be sent again. Never throws. */
export async function failClaimedEmailSend(claim: EmailSendClaimRow, error: unknown, db: Db) {
  const payload = sendAttemptErrorPayload(error);
  await rpcRequired<EmailSendAttemptRow>(
    db,
    "om_fail_email_draft_send",
    {
      p_attempt_id: claim.attempt_id,
      p_error_class: payload.errorClass,
      p_error_message: payload.errorMessage
    },
    "Could not fail email send attempt."
  ).catch((failError) => {
    console.error("[email-service] failed to record send failure:", failError instanceof Error ? failError.message : String(failError));
  });
  if (claim.message_id) {
    await recordDraftFailureEvent({ userId: claim.user_id, messageId: claim.message_id, draftId: claim.draft_id, stage: "draft_send", error });
  }
}
/** Leaves the attempt unknown, keeping any receipt id sync can confirm later. Never throws. */
async function markClaimedEmailSendUnknown(
  claim: EmailSendClaimRow,
  providerMessageId: string,
  sendMethod: EmailSendMethod,
  error: unknown,
  db: Db
) {
  const payload = sendAttemptErrorPayload(error);
  await rpcRequired<EmailSendAttemptRow>(
    db,
    "om_mark_email_draft_send_unknown",
    {
      p_attempt_id: claim.attempt_id,
      p_provider_message_id: providerMessageId,
      p_send_method: sendMethod,
      p_error_class: payload.errorClass,
      p_error_message: payload.errorMessage
    },
    "Could not mark email send outcome as unknown."
  ).catch((unknownError) => {
    console.error("[email-service] failed to record unknown send outcome:", unknownError instanceof Error ? unknownError.message : String(unknownError));
  });
}
/** The error class and redacted message stored on a failed or unknown attempt. */
export function sendAttemptErrorPayload(error: unknown) {
  if (error instanceof Error) {
    return {
      errorClass: error.name === "Error" ? "Error" : error.name,
      errorMessage: redactEmails(error.message)
    };
  }

  return {
    errorClass: "UnknownError",
    errorMessage: redactEmails(String(error))
  };
}
/** Maps an error from the send workflow to one the caller can show; unexpected errors become a generic retry. */
export function emailSendWorkflowError(error: unknown) {
  if (error instanceof MailAccountError) return new EmailServiceConflictError(error.message);
  if (
    error instanceof EmailServiceConfigError ||
    error instanceof EmailServiceNotFoundError ||
    error instanceof EmailServiceConflictError ||
    error instanceof EmailServiceDeliveryError
  ) {
    return error;
  }

  console.error("[email-service] email send workflow failed:", error instanceof Error ? error.message : String(error));
  return new EmailServiceDeliveryError("Email sending is temporarily unavailable. Please refresh and try again.");
}
async function rpcRequired<T>(db: Db, name: string, args: Record<string, unknown>, emptyMessage: string) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(error.message);
  const row = firstRpcRow<T>(data);
  if (!row) throw new Error(emptyMessage);
  return row;
}
function firstRpcRow<T>(data: unknown): T | null {
  if (Array.isArray(data)) {
    return (data[0] as T | undefined) ?? null;
  }
  return (data as T | null | undefined) ?? null;
}
