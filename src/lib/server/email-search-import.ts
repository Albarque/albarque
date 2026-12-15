import { createSupabaseAdmin } from "./supabase-admin";
import { triageInsertFields } from "./email-triage-settlement";
/** Where older mail fetched by a whole-mailbox search lands: its mailbox in the provider. */
export type SearchImportPlacement = "inbox" | "archived";
/**
 * `origin` "filed": mail a sync found outside the provider's Inbox (archived, or in one of the
 * user's folders or labels). It is stored where it is, as search imports are, not sorted as news.
 */
export type SearchImport = { placement: SearchImportPlacement; origin?: "search" | "filed" };
/** The provider folders whose mail a whole-mailbox search never imports. */
export const SEARCH_IMPORT_SKIPPED_ROLES = new Set(["trash", "junk", "spam", "drafts", "removed"]);
/**
 * The provider mailbox state of a search match. Gmail has one folder for all mail, so its
 * INBOX label decides; other providers use the folder role the match was found in.
 */
export function searchImportPlacement(transport: string, folderRole: string, flags: string[]): SearchImportPlacement {
  if (transport === "gmail_api") return flags.includes("INBOX") ? "inbox" : "archived";
  return folderRole === "inbox" ? "inbox" : "archived";
}
/**
 * Insert fields that replace automatic classification for older mail fetched by search. The
 * message keeps its provider mailbox (Inbox or Archive), is filed as FYI with no due date, flags
 * or labels, and is marked so Updates (om_proactive_mailbox_fence, om_queue_connected_update)
 * and the connected-Updates scan leave it alone. Routing stops after storing it, so rules,
 * triage, work extraction and Today never see it.
 */
/**
 * Where a sync stores newly found incoming mail: "inbox" (sorted as usual) when the provider has
 * it in its Inbox, else "archived" (filed as it is). Gmail decides by the INBOX label; other
 * providers by the folder it was found in.
 */
export function syncImportPlacement(transport: string, folderRole: string, flags: string[]): SearchImportPlacement {
  if (transport === "gmail_api") return flags.includes("INBOX") ? "inbox" : "archived";
  return folderRole === "inbox" ? "inbox" : "archived";
}
export function searchImportInsertFields(
  event: { direction?: "incoming" | "outgoing"; subject: string },
  searchImport: SearchImport,
  now: string,
) {
  const reason = searchImport.origin === "filed"
    ? "Already filed outside the Inbox in the mailbox. It was not sorted automatically."
    : "Older mail found by mailbox search. It was not sorted automatically.";
  return {
    search_imported_at: now,
    classifier_source: "system",
    llm_called: false,
    triage_decision_evidence: {
      source: "system",
      reason,
      searchImport: true,
      skippedLlm: true,
      skipReason: searchImport.origin === "filed" ? "mailbox_filed_import" : "mailbox_search_import",
      needsLlmConfirmation: false,
    },
    ...(event.direction === "outgoing" ? {} : triageInsertFields({
      queue: "fyi",
      priority: "low",
      disposition: searchImport.placement,
      flags: [],
      dueAt: null,
      confidence: null,
      reason,
      source: "system",
      summary: event.subject,
      suggestedAction: "",
      labelSlugs: [],
      systemReason: null,
    }, now)),
  };
}
/**
 * Prepares the conversation display (pin and flag carry-over, sent mail read) for a message
 * imported by search, without admitting it to automatic conversation triage.
 */
export async function finishSearchImport(userId: string, messageId: string, db = createSupabaseAdmin()) {
  const prepared = await db.rpc("om_prepare_conversation_presentation", { p_user: userId, p_message: messageId });
  if (prepared?.error) throw new Error(prepared.error.message);
}
