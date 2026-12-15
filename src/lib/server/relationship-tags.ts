import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeRelationshipTagLabel, relationshipTagLabel } from "@/lib/relationship-tags";
import type { RelationshipTag, RelationshipTagSuggestion } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
export type RelationshipTagDb = Pick<SupabaseClient, "from">;
type TagRow = { id: string; label: string; created_at: string; updated_at: string };
type MembershipRow = { id: string; contact_id: string; tag_id: string; created_at: string };
type PendingTagRow = { id: string; proposal_batch_id: string; updated_at: string; payload: unknown };
async function readRows<T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}
async function readOne<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T | null> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function write(query: PromiseLike<{ error: { message: string } | null }>): Promise<void> {
  const { error } = await query;
  if (error) throw new Error(error.message);
}
async function assertContact(userId: string, contactId: string, db: RelationshipTagDb) {
  const contact = await readOne<{ id: string }>(db.from("workspace_contacts").select("id").eq("user_id", userId).eq("id", contactId).eq("entity_type", "person").neq("status", "archived").maybeSingle());
  if (!contact) throw new Error("Person not found.");
}
async function assertTag(userId: string, tagId: string, db: RelationshipTagDb) {
  const tag = await readOne<{ id: string }>(db.from("workspace_relationship_tags").select("id").eq("user_id", userId).eq("id", tagId).maybeSingle());
  if (!tag) throw new Error("Relationship tag not found.");
}
export async function listRelationshipTags(userId: string, db: RelationshipTagDb = createSupabaseAdmin()): Promise<{ tags: RelationshipTag[]; suggestions: RelationshipTagSuggestion[] }> {
  const [tagRows, membershipRows, pendingRows] = await Promise.all([
    readRows<TagRow>(db.from("workspace_relationship_tags").select("id,label,created_at,updated_at").eq("user_id", userId).order("label")),
    readRows<MembershipRow>(db.from("workspace_contact_tag_memberships").select("id,contact_id,tag_id,created_at").eq("user_id", userId)),
    readRows<PendingTagRow>(db.from("pending_workspace_mutations").select("id,proposal_batch_id,updated_at,payload").eq("user_id", userId).eq("kind", "add_contact_tag").order("updated_at", { ascending: false }).limit(100)),
  ]);
  const membershipsByTag = new Map<string, string[]>();
  for (const membership of membershipRows) membershipsByTag.set(membership.tag_id, [...membershipsByTag.get(membership.tag_id) ?? [], membership.contact_id]);
  const tags = tagRows.map(tag => ({
    id: tag.id,
    label: tag.label,
    contactIds: membershipsByTag.get(tag.id) ?? [],
    createdAt: tag.created_at,
    updatedAt: tag.updated_at,
  }));
  const batches = pendingRows.length ? await readRows<{ id: string; updated_at: string }>(db.from("workspace_proposal_batches").select("id,updated_at").eq("user_id", userId).in("id", [...new Set(pendingRows.map(row => row.proposal_batch_id))])) : [];
  const batchDates = new Map(batches.map(batch => [batch.id, batch.updated_at]));
  const tagById = new Map(tags.map(tag => [tag.id, tag]));
  const suggestions = pendingRows.flatMap(row => {
    if (!row.payload || typeof row.payload !== "object") return [];
    const value = "contactTag" in row.payload ? row.payload.contactTag : undefined;
    if (!value || typeof value !== "object") return [];
    const { contactId, tagId } = value as { contactId?: unknown; tagId?: unknown };
    const tag = typeof tagId === "string" ? tagById.get(tagId) : undefined;
    if (typeof contactId !== "string" || !tag || tag.contactIds.includes(contactId)) return [];
    const payload = row.payload as { evidence?: unknown; reason?: unknown };
    return [{
      id: row.id,
      proposalId: row.proposal_batch_id,
      contactId,
      tagId: tag.id,
      tagLabel: tag.label,
      reason: typeof payload.reason === "string" ? payload.reason : "Suggested from email evidence.",
      evidence: Array.isArray(payload.evidence) ? payload.evidence.filter((item): item is string => typeof item === "string") : [],
      updatedAt: batchDates.get(row.proposal_batch_id) ?? row.updated_at,
    }];
  });
  return { tags, suggestions };
}
export async function addRelationshipTagToContact(userId: string, contactId: string, tagId: string, db: RelationshipTagDb = createSupabaseAdmin()) {
  await Promise.all([assertContact(userId, contactId, db), assertTag(userId, tagId, db)]);
  await write(db.from("workspace_contact_tag_memberships").upsert({
    id: randomUUID(), user_id: userId, contact_id: contactId, tag_id: tagId, created_at: new Date().toISOString(),
  }, { onConflict: "user_id,contact_id,tag_id", ignoreDuplicates: true }));
}
export async function removeRelationshipTagFromContact(userId: string, contactId: string, tagId: string, db: RelationshipTagDb = createSupabaseAdmin()) {
  await assertContact(userId, contactId, db);
  await write(db.from("workspace_contact_tag_memberships").delete().eq("user_id", userId).eq("contact_id", contactId).eq("tag_id", tagId));
}
export async function createRelationshipTag(userId: string, input: unknown, contactId: string | undefined, db: RelationshipTagDb = createSupabaseAdmin()) {
  const label = relationshipTagLabel(input);
  const normalizedLabel = normalizeRelationshipTagLabel(label);
  if (contactId) await assertContact(userId, contactId, db);
  let tag = await readOne<TagRow>(db.from("workspace_relationship_tags").select("id,label,created_at,updated_at").eq("user_id", userId).eq("normalized_label", normalizedLabel).maybeSingle());
  if (!tag) {
    tag = await readOne<TagRow>(db.from("workspace_relationship_tags").insert({
      id: randomUUID(), user_id: userId, label, normalized_label: normalizedLabel, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).select("id,label,created_at,updated_at").single());
  }
  if (!tag) throw new Error("Could not save relationship tag.");
  if (contactId) await addRelationshipTagToContact(userId, contactId, tag.id, db);
  return tag;
}
