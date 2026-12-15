import type { WorkspaceContact } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
export async function hydrateContactEmails(userId: string, contacts: WorkspaceContact[], db: Pick<ReturnType<typeof createSupabaseAdmin>, "from">) {
  if (!contacts.length) return contacts;
  const { data, error } = await db.from("workspace_contact_identities").select("*").eq("user_id", userId).eq("identity_type", "email");
  if (error) throw new Error(error.message);
  const byContact = new Map<string, NonNullable<WorkspaceContact["identities"]>>();
  for (const row of data ?? []) {
    const contactId = row.contact_id;
    const identities = byContact.get(contactId) ?? [];
    identities.push({ id: row.id, contactId, type: "email", value: row.identity_value,
      source: row.source as "user_explicit" | "email_extraction" | "system", verified: row.verified,
      createdFromMessageId: row.created_from_message_id ?? undefined, lastSeenAt: row.last_seen_at ?? undefined });
    byContact.set(contactId, identities);
  }
  return contacts.map(contact => ({ ...contact, identities: [
    ...(contact.identities ?? []).filter(identity => identity.type !== "email"),
    ...(byContact.get(contact.id) ?? []),
  ] }));
}
