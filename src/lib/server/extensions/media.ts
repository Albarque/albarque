import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { imageTypeOf, MEDIA_EXTENSION, MEDIA_ID, mediaIds } from "@/lib/extensions/journal";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import type { RecordData } from "@/lib/extensions/records";
import { ExtensionError } from "./store";
export const MEDIA_BUCKET = "extension-media";
export const MEDIA_MAX_BYTES = 10 * 1024 * 1024;
type Storage = Pick<SupabaseClient, "storage">;
function mediaPath(userId: string, extensionId: string, id: string) {
  if (!MEDIA_ID.test(id)) throw new ExtensionError("not_found");
  return `${userId}/${extensionId}/${id}`;
}
export function hasMediaPermission(manifest: ExtensionManifest) {
  return manifest.permissions.includes("media");
}
/** Keep an uploaded image and return its id. Only PNG, JPEG and WebP, checked by their bytes. */
export async function saveMedia(userId: string, manifest: ExtensionManifest, bytes: Uint8Array, db: Storage = createSupabaseAdmin()) {
  if (!hasMediaPermission(manifest)) throw new ExtensionError("needs_consent");
  if (!bytes.length || bytes.length > MEDIA_MAX_BYTES) throw new ExtensionError("invalid", ["images must be under 10 MB"]);
  const type = imageTypeOf(bytes);
  if (!type) throw new ExtensionError("invalid", ["only PNG, JPEG and WebP images can be added"]);
  const id = `m_${randomBytes(12).toString("hex")}.${MEDIA_EXTENSION[type]}`;
  const { error } = await db.storage.from(MEDIA_BUCKET).upload(mediaPath(userId, manifest.id, id), Buffer.from(bytes), { contentType: type, upsert: false });
  if (error) throw new ExtensionError("unavailable");
  return { id, type };
}
export async function readMedia(userId: string, manifest: ExtensionManifest, id: string, db: Storage = createSupabaseAdmin()) {
  const { data, error } = await db.storage.from(MEDIA_BUCKET).download(mediaPath(userId, manifest.id, id));
  if (error || !data) throw new ExtensionError("not_found");
  const bytes = new Uint8Array(await data.arrayBuffer());
  const type = imageTypeOf(bytes);
  if (!type) throw new ExtensionError("not_found");
  return { bytes, type };
}
/** Delete files by id. Missing files are fine: the goal is that they are gone. */
export async function removeMedia(userId: string, extensionId: string, ids: string[], db: Storage = createSupabaseAdmin()) {
  const paths = [...new Set(ids.filter((id) => MEDIA_ID.test(id)))].map((id) => mediaPath(userId, extensionId, id));
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await db.storage.from(MEDIA_BUCKET).remove(paths.slice(i, i + 100));
    if (error) throw new ExtensionError("unavailable");
  }
}
/** Retire only unreferenced IDs before removing their files. */
export async function removeUnusedMedia(userId: string, extensionId: string, ids: string[], db: SupabaseClient) {
  if (!ids.length) return;
  // A future media collection needs its own database reference check before it can delete files.
  if (extensionId !== diaryExtension.id) throw new ExtensionError("unavailable");
  const candidates = [...new Set(ids)];
  for (let i = 0; i < candidates.length; i += 100) {
    const { data, error } = await db.rpc("om_claim_diary_media_cleanup", { p_user_id: userId, p_ids: candidates.slice(i, i + 100) });
    if (error || !Array.isArray(data)) throw new ExtensionError("unavailable");
    await removeMedia(userId, extensionId, data, db);
  }
}
/** Every media id a record holds, across its collection's media fields. */
export function recordMedia(manifest: ExtensionManifest, collection: string, data: RecordData | undefined) {
  if (!data) return [];
  const fields = manifest.collections.find((c) => c.id === collection)?.fields.filter((f) => f.type === "media") ?? [];
  return fields.flatMap((f) => mediaIds(data[f.name]));
}
