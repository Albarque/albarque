import type { SupabaseClient } from "@supabase/supabase-js";
import type { ProposedWorkspaceMutation } from "@/lib/types";
type Db = Pick<SupabaseClient, "from">;
async function exists(query: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return Boolean(data);
}
async function invalidApproval(message: string) {
  const { ReviewPacketValidationError } = await import("./review-store");
  return new ReviewPacketValidationError(message);
}
/** Recheck model-originated tag membership immediately before canonical approval. */
export async function validateContactTagApprovals(
  userId: string,
  mutations: ProposedWorkspaceMutation[],
  db: Db,
) {
  for (const mutation of mutations) {
    if (mutation.kind !== "add_contact_tag") continue;
    const { contactId, tagId, sourceMessageId } = mutation.contactTag;
    const [contact, tag, membership, source] = await Promise.all([
      exists(db.from("workspace_contacts").select("id").eq("user_id", userId).eq("id", contactId).eq("entity_type", "person").neq("status", "archived").maybeSingle()),
      exists(db.from("workspace_relationship_tags").select("id").eq("user_id", userId).eq("id", tagId).maybeSingle()),
      exists(db.from("workspace_contact_tag_memberships").select("id").eq("user_id", userId).eq("contact_id", contactId).eq("tag_id", tagId).maybeSingle()),
      exists(db.from("email_messages").select("id").eq("user_id", userId).eq("id", sourceMessageId).maybeSingle()),
    ]);
    if (!contact || !tag || !source) throw await invalidApproval("The person, tag, or source email changed. Refresh this suggestion.");
    if (membership) throw await invalidApproval("This tag is already saved for the person. Refresh the review.");
    const { data: email, error } = await db.from("email_messages").select("subject,text_body").eq("user_id", userId).eq("id", sourceMessageId).maybeSingle();
    if (error) throw new Error(error.message);
    const sourceText = `${email?.subject ?? ""}\n${email?.text_body ?? ""}`;
    const evidence = (mutation.evidence ?? []).map(quote => quote.trim()).filter(Boolean);
    if (!evidence.length || evidence.some(quote => !sourceText.includes(quote))) {
      throw await invalidApproval("The source email no longer contains the supporting evidence. Refresh this suggestion.");
    }
  }
}
