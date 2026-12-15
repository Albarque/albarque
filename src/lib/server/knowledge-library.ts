import { isDailyNoteDate } from "@/lib/notes";
import { isLibraryNote, libraryState, type LibraryChange, type LibraryResult, type LibraryState } from "@/lib/knowledge-library";
import type { Note } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
import { sourceReader, type StoredRef } from "./creation-sources";
export function parseLibraryChange(input: unknown): LibraryChange | undefined {
  if (!input || typeof input !== "object") return;
  const { kind, id, revision, action, value } = input as Record<string, unknown>;
  if ((kind !== "note" && kind !== "file" && kind !== "creation") || typeof id !== "string" ||
    !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) ||
    typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return;
  if (action === "pin" || action === "unpin" || action === "archive" || action === "restore")
    return { kind, id, revision, action };
  if (typeof value !== "string") return;
  if (action === "date" && (value === "" || (isDailyNoteDate(value) && !value.startsWith("0000"))))
    return { kind, id, revision, action, value };
  if ((action === "add" || action === "remove") && value.trim() && value.length <= 80 && !/[\u0000-\u001f]/u.test(value))
    return { kind, id, revision, action, value: value.trim() };
}
function changes(state: LibraryState, change: LibraryChange) {
  if (state.revision !== change.revision || state.archived !== (change.action === "restore")) return;
  const revision = { library_revision: state.revision + 1 };
  switch (change.action) {
    case "pin":
    case "unpin": return { ...revision, library_pinned: change.action === "pin" };
    case "date": return { ...revision, library_date: change.value || null };
    case "add": {
      const names = [...new Set([...state.collections, change.value])];
      if (names.length <= 40) return { ...revision, library_collections: names };
      return;
    }
    case "remove": return { ...revision, library_collections: state.collections.filter(name => name !== change.value) };
    default: return revision;
  }
}
const fields = "library_revision,library_date,library_collections,library_pinned";
// Fetch authority and prior trust from the owner row. Stale, missing, deleted
// and foreign targets all return the same conflict without revealing content.
export async function changeLibraryItem(userId: string, change: LibraryChange, db = createSupabaseAdmin()): Promise<LibraryResult | undefined> {
  const { id, revision, action } = change;
  if (change.kind === "creation") {
    const select = `${fields},library_archived` as const;
    const { data, error } = await db.from("knowledge_creations").select(`${select},sources`)
      .eq("user_id", userId).eq("id", id).maybeSingle();
    if (error) throw error;
    if (!data) return;
    const patch = changes(libraryState(data), change);
    if (!patch) return;
    try { await sourceReader(userId, db)(data.sources as StoredRef[], true); } catch { return; }
    const saved = await db.from("knowledge_creations").update({ ...patch, library_archived: action === "archive" })
      .eq("user_id", userId).eq("id", id).eq("library_revision", revision).select(select).maybeSingle();
    if (saved.error) throw saved.error;
    return saved.data ? { library: libraryState(saved.data) } : undefined;
  }
  if (change.kind === "file") {
    const select = `${fields},library_archived` as const;
    const { data: file, error } = await db.from("knowledge_files").select(select).eq("user_id", userId).eq("id", id).maybeSingle();
    if (error) throw error;
    const patch = file && changes(libraryState(file), change);
    if (!patch) return;
    const saved = await db.from("knowledge_files").update({ ...patch, library_archived: action === "archive" })
      .eq("user_id", userId).eq("id", id).eq("library_revision", revision).select(select).maybeSingle();
    if (saved.error) throw saved.error;
    return saved.data ? { library: libraryState(saved.data) } : undefined;
  }

  const select = `${fields},library_archived_from,trust_state` as const;
  const { data: note, error } = await db.from("notes")
    .select(`${select},title,folder_path,note_type,updated_at,frontmatter_json` as const)
    .eq("user_id", userId).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!note) return;
  const library = libraryState(note);
  if (!isLibraryNote({ library, title: note.title, folderPath: note.folder_path, noteType: note.note_type as Note["noteType"], trustState: note.trust_state })) return;
  const patch = changes(library, change);
  if (!patch) return;
  const prior = note.library_archived_from;
  if (action === "restore" && prior !== "approved" && prior !== "working") return;
  const trust = action === "archive" ? "archived"
    : action === "restore" && (prior === "approved" || prior === "working") ? prior : undefined;
  const saved = await db.from("notes").update({
    ...patch,
    ...(trust && {
      trust_state: trust,
      library_archived_from: action === "archive" ? note.trust_state : null,
      frontmatter_json: { ...(note.frontmatter_json as Record<string, string>), trustState: trust },
    }),
  }).eq("user_id", userId).eq("id", id).eq("library_revision", revision)
    .eq("trust_state", note.trust_state).eq("updated_at", note.updated_at).select(select).maybeSingle();
  if (saved.error) throw saved.error;
  return saved.data ? { library: libraryState(saved.data), trustState: saved.data.trust_state } : undefined;
}
