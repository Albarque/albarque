import type { EmailMessageRow } from "./email-service-types";
import { createSupabaseAdmin } from "./supabase-admin";
/** What happened to a newly stored message because of a conversation mute. */
export type MuteArrivalOutcome = "muted" | "unmuted" | "none";
type MuteArrivalMessage = Pick<EmailMessageRow, "id"> & Partial<Pick<EmailMessageRow, "direction">>;
/**
 * Applies the mute rule to a message the importer has just stored, before any
 * rule, triage, work extraction or Updates step.
 *
 * - In a muted conversation the message is stored archived and its queued
 *   Updates event is closed ("muted"). The caller then skips the rest of
 *   routing. The archive reaches Gmail or Outlook only when mailbox actions are
 *   on, like any archive.
 * - When the user is newly on To (and was not on To of the previous incoming
 *   message), the conversation is unmuted and the message is routed as usual
 *   ("unmuted").
 *
 * Mute never costs mail: if the check itself fails, the message is routed as
 * usual and the failure is logged.
 */
export async function routeMutedConversationArrival(
  userId: string,
  message: MuteArrivalMessage,
  db = createSupabaseAdmin(),
): Promise<MuteArrivalOutcome> {
  if (message.direction === "outgoing") return "none";
  let outcome: MuteArrivalOutcome;
  try {
    const result = await db.rpc("om_route_email_mute_on_arrival", { p_user: userId, p_message: message.id });
    if (result.error) throw new Error(result.error.message);
    outcome = result.data === "muted" || result.data === "unmuted" ? result.data : "none";
  } catch (error) {
    console.error("[email-mute] arrival check failed; routing as usual:", error instanceof Error ? error.message : String(error));
    return "none";
  }
  if (outcome === "muted") {
    try {
      const archived = await db.from("email_messages").select("*").eq("user_id", userId).eq("id", message.id).maybeSingle();
      if (archived.error) throw new Error(archived.error.message);
      if (archived.data) {
        const { mirrorEmailMessageCommandToGmail } = await import("./email-commands");
        await mirrorEmailMessageCommandToGmail(userId, archived.data as EmailMessageRow, "archive");
      }
    } catch (error) {
      // The message is already archived here; the provider copy stays in its inbox.
      console.error("[email-mute] provider archive failed:", error instanceof Error ? error.message : String(error));
    }
  }
  return outcome;
}
