import { createHash } from "node:crypto";
import type { ProposedWorkspaceMutation } from "@/lib/types";
import { createSupabaseAdmin } from "./supabase-admin";
/**
 * Suggested edits to existing notes (Phase 4f-iv). The Manager's update_note
 * replaces whole fields, so an edit approved after the user changed the note
 * would overwrite that change. Each suggestion records a digest of the note
 * as the Manager read it, and approval refuses the edit when the note no
 * longer matches.
 */
type DB = ReturnType<typeof createSupabaseAdmin>;
type NoteRow = { id: string; title: string; folder_path: string; note_type: string; body_md: string };
export class NoteChangedError extends Error {
  constructor(readonly noteId: string) {
    super("NOTE_CHANGED_SINCE_SUGGESTION");
    this.name = "NoteChangedError";
  }
}
export function noteDigest(row: Omit<NoteRow, "id">) {
  return createHash("sha256").update(JSON.stringify([row.title, row.folder_path, row.note_type, row.body_md])).digest("hex");
}
async function readNotes(userId: string, ids: string[], db: DB) {
  if (!ids.length) return new Map<string, NoteRow>();
  const { data, error } = await db.from("notes").select("id,title,folder_path,note_type,body_md")
    .eq("user_id", userId).in("id", [...new Set(ids)]).neq("trust_state", "archived");
  if (error) throw new Error("NOTE_CONTEXT_UNAVAILABLE");
  return new Map(((data ?? []) as NoteRow[]).map((row) => [row.id, row]));
}
const noteIds = (mutations: readonly ProposedWorkspaceMutation[]) =>
  mutations.flatMap((mutation) => mutation.kind === "update_note" ? [mutation.noteId] : []);
/** Throws NoteChangedError when a note was changed or removed after the edit was suggested. */
export async function assertNoteSnapshotsCurrent(userId: string, mutations: readonly ProposedWorkspaceMutation[], db: DB = createSupabaseAdmin()) {
  const edits = mutations.filter((mutation) => mutation.kind === "update_note" && mutation.targetSnapshot);
  const notes = await readNotes(userId, noteIds(edits), db);
  for (const mutation of edits) {
    if (mutation.kind !== "update_note") continue;
    const note = notes.get(mutation.noteId);
    if (!note || noteDigest(note) !== mutation.targetSnapshot!.digest) throw new NoteChangedError(mutation.noteId);
  }
}
/** The notes that pending edits target, for showing the change before approval. */
export async function currentNotesFor(userId: string, mutations: readonly ProposedWorkspaceMutation[], db: DB = createSupabaseAdmin()) {
  const ids = noteIds(mutations);
  if (!ids.length) return [];
  const { data, error } = await db.from("notes").select("id,title,folder_path,note_type,body_md,updated_at")
    .eq("user_id", userId).in("id", [...new Set(ids)]);
  if (error) throw new Error("NOTE_CONTEXT_UNAVAILABLE");
  return ((data ?? []) as Array<NoteRow & { updated_at: string }>).map((row) => ({
    id: row.id, title: row.title, folderPath: row.folder_path, noteType: row.note_type, bodyMd: row.body_md, updatedAt: row.updated_at,
    changed: mutations.some((mutation) => mutation.kind === "update_note" && mutation.noteId === row.id && mutation.targetSnapshot !== undefined && mutation.targetSnapshot.digest !== noteDigest(row)),
  }));
}
