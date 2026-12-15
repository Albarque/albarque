import { createSupabaseAdmin } from "./supabase-admin";
export class TaskNoteError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
export type TaskNote = { id: string; bodyMd: string; updatedAt: string };
type DB = ReturnType<typeof createSupabaseAdmin>;
async function ownedTask(userId: string, taskId: string, db: DB) {
  const r = await db
    .from("workspace_tasks")
    .select("id,title")
    .eq("id", taskId)
    .eq("user_id", userId)
    .maybeSingle();
  if (r.error) throw new TaskNoteError("Could not load this task.", 503);
  if (!r.data) throw new TaskNoteError("Task not found.", 404);
  return r.data;
}
export async function getTaskNote(
  userId: string,
  taskId: string,
  db: DB = createSupabaseAdmin(),
): Promise<TaskNote | null> {
  await ownedTask(userId, taskId, db);
  const r = await db
    .from("notes")
    .select("id,body_md,updated_at,frontmatter_json")
    .eq("id", taskId)
    .eq("user_id", userId)
    .maybeSingle();
  if (r.error) throw new TaskNoteError("Could not load task notes.", 503);
  if (
    !r.data ||
    (r.data.frontmatter_json as Record<string, unknown>)?.linkedTaskId !==
      taskId
  )
    return null;
  return {
    id: r.data.id,
    bodyMd: r.data.body_md,
    updatedAt: r.data.updated_at,
  };
}
/** The task UUID is also the note UUID: retries cannot create duplicate notes. */
export async function saveTaskNote(
  userId: string,
  taskId: string,
  input: unknown,
  db: DB = createSupabaseAdmin(),
): Promise<TaskNote> {
  const b = input as { notes?: unknown; expectedNoteUpdatedAt?: unknown };
  if (
    !b ||
    typeof b.notes !== "string" ||
    b.notes.length > 20000 ||
    !(
      b.expectedNoteUpdatedAt === null ||
      (typeof b.expectedNoteUpdatedAt === "string" &&
        Number.isFinite(Date.parse(b.expectedNoteUpdatedAt)))
    )
  )
    throw new TaskNoteError(
      "Choose valid task notes and reload their saved version.",
    );
  const task = await ownedTask(userId, taskId, db);
  const stamp = new Date().toISOString();
  const result =
    b.expectedNoteUpdatedAt === null
      ? await db
          .from("notes")
          .insert({
            id: taskId,
            user_id: userId,
            title: task.title,
            folder_path: "Notes/Tasks",
            note_type: "user",
            body_md: b.notes,
            frontmatter_json: {
              owner: "user",
              trustState: "working",
              linkedTaskId: taskId,
            },
            trust_state: "working",
            created_by: "user",
            updated_at: stamp,
          })
          .select("id,body_md,updated_at")
          .single()
      : await db
          .from("notes")
          .update({ body_md: b.notes, updated_at: stamp })
          .eq("id", taskId)
          .eq("user_id", userId)
          .eq("frontmatter_json->>linkedTaskId", taskId)
          .eq("updated_at", b.expectedNoteUpdatedAt)
          .select("id,body_md,updated_at")
          .maybeSingle();
  if (result.error?.code === "23505" || (!result.error && !result.data))
    throw new TaskNoteError(
      "Task notes changed. Reopen this task before saving again.",
      409,
    );
  if (result.error)
    throw new TaskNoteError(
      "Could not save task notes. Your text is still here.",
      503,
    );
  return {
    id: result.data!.id,
    bodyMd: result.data!.body_md,
    updatedAt: result.data!.updated_at,
  };
}
