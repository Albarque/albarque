import { createHash } from "node:crypto";
import type { Choice, Reference, SourceInfo } from "@/lib/creations";
import { mediaIds } from "@/lib/extensions/journal";
import { isLibraryNote } from "@/lib/knowledge-library";
import { isDailyNoteDate } from "@/lib/notes";
import type { Note } from "@/lib/types";
import { updateData } from "./connected-update-source";
import { canReadCreationSource, isOwnerEntry, ownerText } from "./extensions/discovery";
import { readMedia } from "./extensions/media";
import { pinsOf } from "./extensions/places";
import { openExtension, type ExtensionContext } from "./extensions/runtime";
import { ExtensionError, type StoredRecord } from "./extensions/store";
import type { createSupabaseAdmin } from "./supabase-admin";
export type CreationDB = ReturnType<typeof createSupabaseAdmin>;
export type StoredRef = Reference & { grant: string; media?: string };
export class CreationChanged extends Error {}
export class PhotoLimit extends Error {}
type Candidate = Choice & { grant: string; media?: string; extension?: ExtensionContext };
type NoteRow = { id: string; title: string; body_md: string; note_type: Note["noteType"]; trust_state: Note["trustState"];
  folder_path: string; library_date: string | null; created_at: string };
const hash = (...values: unknown[]) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
const columns = "id,title,body_md,note_type,trust_state,folder_path,library_date,created_at";
function noteSource(owner: string, note: NoteRow): Candidate | undefined {
  if (!isLibraryNote({ title: note.title, folderPath: note.folder_path, noteType: note.note_type, trustState: note.trust_state })) return;
  const grant = hash(owner, "note", note.id, note.created_at);
  const text = note.body_md.slice(0, 8000);
  const date = note.library_date ?? "";
  return { grant, title: note.title.slice(0, 140), date, text, hasPhoto: false,
    ref: { provider: "note", id: note.id, stamp: hash(grant, note.title, text, date), photo: false } };
}
function entrySource(ctx: ExtensionContext, row: StoredRecord): Candidate | undefined {
  const mapping = ctx.manifest.companion!;
  const field = ctx.records.collection(mapping.collection).dateField;
  const date = field && row.data[field];
  if (!isOwnerEntry(mapping, row.data) || !isDailyNoteDate(date)) return;
  const text = ownerText(mapping, row.data);
  const photoField = ctx.manifest.discovery!.today!.photoField;
  const media = photoField ? mediaIds(row.data[photoField])[0] : undefined;
  if (!text && !media) return;
  const provider = ctx.manifest.id;
  const grant = hash(ctx.records.userId, provider, mapping.collection, ctx.install.installedAt, row.id, row.createdAt);
  return { grant, title: ctx.manifest.name.en.slice(0, 120) + " · " + date, date, text, media, extension: ctx, hasPhoto: !!media,
    ref: { provider, id: row.id, stamp: hash(grant, text, date, media), photo: false } };
}
async function extension(owner: string, provider: string, db: CreationDB) {
  const ctx = await openExtension(owner, provider, {}, db).catch(error => {
    if (error instanceof ExtensionError && error.code !== "unavailable") throw new CreationChanged();
    throw error;
  });
  if (!ctx.manifest.discovery?.creations || !await canReadCreationSource(ctx)) {
    throw new CreationChanged();
  }
  return ctx;
}
function choice({ title, date, text, ref, hasPhoto }: Candidate): Choice {
  return { title, date, text, ref, hasPhoto };
}
// Reuse lookups only within one list request. Never carry authority into a later preview or export.
function candidateReader(owner: string, db: CreationDB) {
  const contexts = new Map<string, Promise<ExtensionContext>>();
  return async function fetchRecord({ provider, id }: Pick<Reference, "provider" | "id">) {
    if (provider === "note") {
      const row = await updateData<NoteRow>(db.from("notes").select(columns).eq("user_id", owner).eq("id", id).maybeSingle());
      return row ? noteSource(owner, row) : undefined;
    }
    if (!contexts.has(provider)) contexts.set(provider, extension(owner, provider, db));
    const context = await contexts.get(provider)!;
    const row = await context.records.get(context.manifest.companion!.collection, id);
    return row && entrySource(context, row);
  };
}
export function sourceReader(owner: string, db: CreationDB) {
  const fetchRecord = candidateReader(owner, db);
  const records = new Map<string, Promise<Candidate | undefined>>();
  return async (refs: Reference[], saved: boolean, preview: boolean | "metadata" = false) => {
    const sources: SourceInfo[] = [], choices: Choice[] = [], stored: StoredRef[] = [];
    let bytes = 0;
    for (const ref of refs) {
      const key = ref.provider + "/" + ref.id;
      if (!records.has(key)) records.set(key, fetchRecord(ref));
      const item = await records.get(key)!;
      const prior = ref as StoredRef;
      if (!item || (saved ? prior.grant !== item.grant : ref.stamp !== item.ref.stamp) ||
          (ref.photo && (!item.media || (saved && prior.media !== item.media)))) throw new CreationChanged();
      choices.push(choice(item));
      stored.push({ ...item.ref, photo: ref.photo, grant: item.grant, ...(ref.photo && { media: item.media }) });
      const info: SourceInfo = { title: item.title, changed: item.ref.stamp !== ref.stamp, pins: [] };
      const ctx = item.extension;
      if (preview && ctx) {
        if (preview === true && ref.photo && item.media) {
          const image = await readMedia(owner, ctx.manifest, item.media, db);
          bytes += image.bytes.length;
          if (bytes > 8 * 1024 * 1024) throw new PhotoLimit();
          info.image = "data:" + image.type + ";base64," + Buffer.from(image.bytes).toString("base64");
        }
        if (ctx.manifest.permissions.includes("maps") && ctx.install.settings.companion?.placeLookups) {
          const rows = await ctx.records.list(ctx.manifest.companion!.mentions, { match: { field: "entry", values: [ref.id] }, limit: 100 });
          info.pins = pinsOf(rows, new Set([ref.id])).slice(0, 12).map(({ label, lat, lon }) => ({ label, lat, lon }));
        }
      }
      sources.push(info);
    }
    return { choices, stored, sources };
  };
}
