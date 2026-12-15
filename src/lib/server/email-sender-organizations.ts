import { normalizeRecipientAddress } from "./email-recipient-matching";
import type { EmailPolicyMessage } from "./email-policy-engine";
import type { createSupabaseAdmin } from "./supabase-admin";
type Db = ReturnType<typeof createSupabaseAdmin>;
function organizationNames(labels: string[]) {
  const names = labels.map(label => label.replace(/\s+/g, " ").trim().slice(0, 120)).filter(Boolean);
  return names.length ? [...new Set(names)].sort().slice(0, 8) : undefined;
}
/** Only saved sender organizations are relevant here. Never attach a contact record or infer identity by name. */
export async function senderOrganizations(userId: string, message: EmailPolicyMessage, db: Db) {
  const address = normalizeRecipientAddress(message.normalizedFromEmail || message.sender);
  if (!address) return;
  const [primary, alias] = await Promise.all([
    db.from("workspace_contacts").select("id,organization,organization_contact_id")
      .eq("user_id", userId).eq("entity_type", "person").neq("status", "archived")
      .eq("primary_email_normalized", address).limit(2),
    db.from("workspace_contact_identities").select("contact_id,source,verified")
      .eq("user_id", userId).eq("identity_type", "email").eq("identity_value", address).limit(2)
  ]);
  if (primary.error || alias.error || primary.data.length > 1 || alias.data.length > 1) return;
  const identity = alias.data[0];
  let person = primary.data[0];
  if (identity && person && identity.contact_id !== person.id) return;
  if (!person && identity && (identity.verified || identity.source === "user_explicit")) {
    const contact = await db.from("workspace_contacts").select("id,organization,organization_contact_id")
      .eq("user_id", userId).eq("entity_type", "person").neq("status", "archived")
      .eq("id", identity.contact_id).limit(1);
    if (contact.error) return;
    person = contact.data[0];
  }
  if (!person) return;

  // A former relationship supersedes the legacy free-text organization field.
  const affiliations = await db.from("workspace_relationship_affiliations").select("organization_id,status")
    .eq("user_id", userId).eq("person_id", person.id)
    .order("status").order("is_primary", { ascending: false }).order("organization_id").limit(4);
  if (affiliations.error) return;
  const ids = affiliations.data.filter(row => row.status === "current").map(row => row.organization_id);
  if (!affiliations.data.length) {
    if (person.organization_contact_id) ids.push(person.organization_contact_id);
    else if (person.organization) return organizationNames([person.organization]);
  }
  if (!ids.length) return;

  const organizations = (keys: string[]) => db.from("workspace_contacts").select("label,parent_organization_id")
    .eq("user_id", userId).eq("entity_type", "organization").neq("status", "archived").in("id", keys).limit(4);
  const direct = await organizations(ids);
  if (direct.error) return;
  const labels = direct.data.map(row => row.label);
  const parents = direct.data.flatMap(row => row.parent_organization_id ? [row.parent_organization_id] : []);
  if (parents.length) {
    const parentRows = await organizations(parents);
    if (parentRows.data) labels.push(...parentRows.data.map(row => row.label));
  }
  return organizationNames(labels);
}
