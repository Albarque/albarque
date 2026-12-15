import type { SupabaseClient } from "@supabase/supabase-js";
import { isSingleAgentsTitle } from "@/lib/single-agents";
type SupabaseLike = Pick<SupabaseClient, "from">;
// Historical notes and chat-created notes can have the same title, folder and
// trust state. Keep legacy content in its own note for the owner to review.
export async function ensureSingleAgentsNote(userId: string, db: SupabaseLike) {
  const rootNotes = await checkedArray<{ id: string; title: string }>(
    db
      .from("notes")
      .select("id,title")
      .eq("user_id", userId)
      .in("folder_path", ["", "OpenClaw"])
      .neq("trust_state", "archived")
      .neq("trust_state", "rejected")
  );
  const agentsNote = rootNotes.find((note) => isSingleAgentsTitle(note.title));
  if (agentsNote) await ensureAgentsSettings(userId, agentsNote.id, db);
  return { agentsNoteId: agentsNote?.id };
}
async function ensureAgentsSettings(userId: string, noteId: string, db: SupabaseLike) {
  await checked(
    db.from("workspace_settings").upsert(
      {
        user_id: userId,
        agents_note_id: noteId,
        identity_note_id: null,
        soul_note_id: null,
        updated_at: new Date().toISOString()
      },
      { onConflict: "user_id" }
    )
  );
}
async function checked<T>(result: PromiseLike<{ data?: T | null; error?: { message?: string } | null }> | { data?: T | null; error?: { message?: string } | null }) {
  const resolved = await result;
  if (resolved.error) throw new Error(resolved.error.message ?? "Supabase request failed.");
  return resolved.data;
}
async function checkedArray<T>(result: PromiseLike<{ data?: T[] | null; error?: { message?: string } | null }>) {
  return (await checked(result)) ?? [];
}
