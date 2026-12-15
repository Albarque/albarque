import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { relationshipAvatarImageType } from "@/lib/relationship-avatars";
import { accountCredentials, mailAccessToken, type StoredMailAccount } from "./mail-accounts";
import { createSupabaseAdmin } from "./supabase-admin";
const BUCKET = "relationship-avatars";
const AUTOMATIC_RETRY_MS = 24 * 60 * 60 * 1000;
type Db = Pick<SupabaseClient, "from" | "storage">;
type ContactAvatarRow = {
  id: string;
  email: string | null;
  primary_email_normalized: string | null;
  avatar_mode: "auto" | "manual" | "initials" | null;
  avatar_manual_path: string | null;
  avatar_automatic_path: string | null;
  avatar_automatic_checked_at: string | null;
};
async function one<T>(query: PromiseLike<{ data: T | null; error: { message: string } | null }>): Promise<T | null> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}
async function many<T>(query: PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as T[];
}
async function write(query: PromiseLike<{ error: { message: string } | null }>) {
  const { error } = await query;
  if (error) throw new Error(error.message);
}
async function contactAvatar(userId: string, contactId: string, db: Db) {
  const contact = await one<ContactAvatarRow>(db.from("workspace_contacts").select("id,email,primary_email_normalized,avatar_mode,avatar_manual_path,avatar_automatic_path,avatar_automatic_checked_at").eq("user_id", userId).eq("id", contactId).eq("entity_type", "person").neq("status", "archived").maybeSingle());
  if (!contact) throw new Error("Person not found.");
  return contact;
}
function ownedAvatarPath(path: string | null, userId: string, contactId: string, mode: "manual" | "automatic") {
  if (!path) return null;
  const [owner, contact, filename, ...rest] = path.split("/");
  if (owner !== userId || contact !== contactId || !filename || rest.length) return null;
  const name = /^(manual|automatic)-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|jpg|webp)$/.exec(filename);
  return name?.[1] === mode ? path : null;
}
async function downloadImage(response: Response): Promise<{ bytes: Buffer; contentType: "image/png" | "image/jpeg" | "image/webp" } | null> {
  if (!response.ok) return null;
  const size = Number(response.headers.get("content-length") ?? 0);
  if (size > 2 * 1024 * 1024) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  const contentType = relationshipAvatarImageType(bytes);
  return contentType ? { bytes, contentType } : null;
}
async function googleContactPhoto(account: StoredMailAccount, email: string) {
  const credentials = accountCredentials(account);
  if (!(credentials.scopes ?? "").includes("contacts.readonly")) return null;
  const token = await mailAccessToken(account);
  const search = await fetch(`https://people.googleapis.com/v1/people:searchContacts?query=${encodeURIComponent(email)}&readMask=photos,emailAddresses&pageSize=5`, {
    headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000), redirect: "error",
  });
  if (!search.ok) return null;
  const payload = await search.json() as { results?: Array<{ person?: { emailAddresses?: Array<{ value?: string }>; photos?: Array<{ url?: string; default?: boolean }> } }> };
  for (const result of payload.results ?? []) {
    const person = result.person;
    if (!person?.emailAddresses?.some(address => address.value?.toLowerCase() === email)) continue;
    for (const photo of person.photos ?? []) {
      if (!photo.url || photo.default === true) continue;
      const url = new URL(photo.url);
      if (url.protocol !== "https:" || !(url.hostname === "googleusercontent.com" || url.hostname.endsWith(".googleusercontent.com"))) continue;
      const image = await downloadImage(await fetch(url, { signal: AbortSignal.timeout(20000), redirect: "error" }));
      if (image) return image;
    }
  }
  return null;
}
async function outlookContactPhoto(account: StoredMailAccount, email: string) {
  const credentials = accountCredentials(account);
  if (!/contacts\.read(?:write)?/i.test(credentials.scopes ?? "")) return null;
  const token = await mailAccessToken(account);
  const filter = `emailAddresses/any(a:a/address eq '${email.replaceAll("'", "''")}')`;
  const search = await fetch(`https://graph.microsoft.com/v1.0/me/contacts?$filter=${encodeURIComponent(filter)}&$select=id,emailAddresses`, {
    headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000), redirect: "error",
  });
  if (!search.ok) return null;
  const payload = await search.json() as { value?: Array<{ id?: string; emailAddresses?: Array<{ address?: string }> }> };
  for (const contact of payload.value ?? []) {
    if (!contact.id || !contact.emailAddresses?.some(address => address.address?.toLowerCase() === email)) continue;
    const image = await downloadImage(await fetch(`https://graph.microsoft.com/v1.0/me/contacts/${encodeURIComponent(contact.id)}/photo/$value`, {
      headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000), redirect: "error",
    }));
    if (image) return image;
  }
  return null;
}
async function importAutomaticAvatar(userId: string, contact: ContactAvatarRow, db: Db) {
  const email = (contact.primary_email_normalized ?? contact.email)?.trim().toLowerCase();
  if (!email) return null;
  const accounts = await many<StoredMailAccount>(db.from("email_accounts").select("*").eq("user_id", userId).eq("status", "connected").eq("enabled", true).in("provider", ["gmail", "outlook"]).limit(20));
  for (const account of accounts) {
    try {
      const image = account.provider === "gmail" ? await googleContactPhoto(account, email) : account.provider === "outlook" ? await outlookContactPhoto(account, email) : null;
      if (!image) continue;
      const extension = image.contentType === "image/png" ? "png" : image.contentType === "image/webp" ? "webp" : "jpg";
      const path = `${userId}/${contact.id}/automatic-${randomUUID()}.${extension}`;
      const uploaded = await db.storage.from(BUCKET).upload(path, image.bytes, { contentType: image.contentType, upsert: false });
      if (uploaded.error) throw new Error(uploaded.error.message);
      try {
        await write(db.from("workspace_contacts").update({ avatar_automatic_path: path, avatar_automatic_checked_at: new Date().toISOString(), avatar_updated_at: new Date().toISOString() }).eq("user_id", userId).eq("id", contact.id));
      } catch (error) {
        await db.storage.from(BUCKET).remove([path]).catch(() => undefined);
        throw error;
      }
      return path;
    } catch {
      // Provider-specific unavailability falls back to initials without exposing contact data.
    }
  }
  await write(db.from("workspace_contacts").update({ avatar_automatic_checked_at: new Date().toISOString() }).eq("user_id", userId).eq("id", contact.id));
  return null;
}
export async function readRelationshipAvatar(userId: string, contactId: string, db: Db = createSupabaseAdmin()) {
  const contact = await contactAvatar(userId, contactId, db);
  const mode = contact.avatar_mode ?? "auto";
  if (mode === "initials") return null;
  let path = mode === "manual"
    ? ownedAvatarPath(contact.avatar_manual_path, userId, contact.id, "manual")
    : ownedAvatarPath(contact.avatar_automatic_path, userId, contact.id, "automatic");
  if (mode === "auto" && !path) {
    const checked = Date.parse(contact.avatar_automatic_checked_at ?? "");
    if (Number.isFinite(checked) && Date.now() - checked < AUTOMATIC_RETRY_MS) return null;
    path = await importAutomaticAvatar(userId, contact, db);
  }
  if (!path) return null;
  const downloaded = await db.storage.from(BUCKET).download(path);
  if (downloaded.error || !downloaded.data) return null;
  const bytes = Buffer.from(await downloaded.data.arrayBuffer());
  const contentType = relationshipAvatarImageType(bytes);
  return contentType ? { bytes, contentType } : null;
}
export async function saveManualRelationshipAvatar(userId: string, contactId: string, bytes: Buffer, db: Db = createSupabaseAdmin()) {
  const contact = await contactAvatar(userId, contactId, db);
  const contentType = relationshipAvatarImageType(bytes);
  if (!contentType) throw new Error("Choose a PNG, JPEG, or WebP image up to 2 MB.");
  const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
  const path = `${userId}/${contact.id}/manual-${randomUUID()}.${extension}`;
  const uploaded = await db.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: false });
  if (uploaded.error) throw new Error(uploaded.error.message);
  try {
    await write(db.from("workspace_contacts").update({ avatar_mode: "manual", avatar_manual_path: path, avatar_updated_at: new Date().toISOString() }).eq("user_id", userId).eq("id", contactId));
  } catch (error) {
    await db.storage.from(BUCKET).remove([path]).catch(() => undefined);
    throw error;
  }
  const previousPath = ownedAvatarPath(contact.avatar_manual_path, userId, contact.id, "manual");
  if (previousPath && previousPath !== path) await db.storage.from(BUCKET).remove([previousPath]).catch(() => undefined);
}
export async function setRelationshipAvatarMode(userId: string, contactId: string, mode: "auto" | "initials", db: Db = createSupabaseAdmin()) {
  const contact = await contactAvatar(userId, contactId, db);
  await write(db.from("workspace_contacts").update({ avatar_mode: mode, avatar_updated_at: new Date().toISOString() }).eq("user_id", userId).eq("id", contactId));
  if (mode === "initials") return false;
  if (ownedAvatarPath(contact.avatar_automatic_path, userId, contact.id, "automatic")) return true;
  return Boolean(await importAutomaticAvatar(userId, { ...contact, avatar_mode: "auto" }, db));
}
