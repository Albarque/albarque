import type { ExtensionManifest } from "@/lib/extensions/manifest";
import { downloadPickedPhoto, GooglePhotosError, listPickedPhotos, type PickedPhoto } from "@/lib/server/google-photos";
import { saveMedia } from "./media";
/** As many as one diary entry holds. */
export const PICK_LIMIT = 12;
type Deps = {
  list: typeof listPickedPhotos;
  download: (token: string, photo: PickedPhoto) => Promise<Uint8Array>;
  save: (userId: string, manifest: ExtensionManifest, bytes: Uint8Array) => Promise<{ id: string }>;
};
const defaults: Deps = { list: listPickedPhotos, download: downloadPickedPhoto, save: (userId, manifest, bytes) => saveMedia(userId, manifest, bytes) };
export async function importPickedPhotos(userId: string, manifest: ExtensionManifest, token: string, sessionId: string, max = PICK_LIMIT, deps: Deps = defaults) {
  const { photos, skipped: videos } = await deps.list(token, sessionId);
  const media: { id: string; takenAt: string | null }[] = [];
  let failed = 0;
  for (const photo of photos.slice(0, max)) {
    try {
      const saved = await deps.save(userId, manifest, await deps.download(token, photo));
      media.push({ id: saved.id, takenAt: photo.createTime });
    } catch (error) {
      if (error instanceof GooglePhotosError && error.code === "reauth") throw error;
      failed++;
    }
  }
  return { media, skipped: videos + Math.max(0, photos.length - max), failed };
}
