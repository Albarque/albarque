import { localTimeZone } from "@/lib/local-time-zone";
import { deleteGoogleCalendarEvent, deleteAlbarqueCalendarItemFromGoogle, syncAlbarqueCalendarItemToGoogle } from "./google-calendar";
import { getGoogleTasksAccessToken } from "./calendar-connector";
import { createSupabaseAdmin } from "./supabase-admin";
import { TASK_CATEGORY_DEFAULT_BY_KEY, TASK_CATEGORY_DEFAULTS } from "@/lib/task-categories";
const GOOGLE_TASKS_URL = "https://tasks.googleapis.com/tasks/v1/lists/@default/tasks";
export type TaskRow = {
  id: string;
  title: string;
  status: "open" | "in_progress" | "waiting" | "done" | "dismissed";
  due_at: string | null;
  deadline_at: string | null;
  deadline_date: string | null;
  scheduled_start_at: string | null;
  scheduled_end_at: string | null;
  category_key: string | null;
  calendar_item_id: string | null;
  google_task_id: string | null;
};
type SyncSnapshot = {
  google_synced_title: string | null;
  google_synced_status: string | null;
  google_synced_due: string | null;
  google_task_updated_at: string | null;
};
type LinkRow = {
  id: string;
  calendar_item_id: string;
  kind: "deadline" | "reservation";
};
type DesiredProjection = {
  kind: "deadline" | "reservation";
  title: string;
  startsAt: string;
  endsAt: string | null;
  allDay: boolean;
  colorId: string;
};
type GoogleTaskResult =
  | { status: "not_connected" | "missing" | "deleted" | "synced" | "recreated" }
  | { status: "failed"; error: string };
type GoogleTaskUpsertResult = GoogleTaskResult | { status: "remote_deleted" };
type GoogleRemoteTask = { id?: string; title?: string; status?: string; due?: string; updated?: string };
export async function syncWorkspaceTaskIntegrations(userId: string, taskId: string) {
  const googleTask = await syncAlbarqueTaskToGoogle(userId, taskId);
  const calendar = await syncWorkspaceTaskCalendarProjections(userId, taskId);
  return { googleTask, calendar };
}
/** The canonical civil due date (YYYY-MM-DD) plus the optional timed deadline instant. */
export function effectiveTaskDeadline(task: Pick<TaskRow, "deadline_date" | "deadline_at" | "due_at">) {
  const legacyInstant = task.deadline_at ?? task.due_at;
  const date = task.deadline_date ?? (legacyInstant ? toCivilDateString(legacyInstant) : null);
  return { date, at: task.deadline_at };
}
/** The calendar date of an instant in this computer's zone (the hosted service used Tokyo). */
export function toCivilDateString(instant: string, timeZone = localTimeZone()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(instant));
}
export async function syncAlbarqueTaskToGoogle(userId: string, taskId: string): Promise<GoogleTaskResult> {
  const db = createSupabaseAdmin();
  const { data, error } = await db
    .from("workspace_tasks")
    .select("id,title,status,deadline_at,deadline_date,due_at,google_task_id")
    .eq("user_id", userId)
    .eq("id", taskId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const task = data as unknown as (Pick<TaskRow, "id" | "title" | "status" | "deadline_at" | "deadline_date" | "due_at" | "google_task_id">) | null;
  if (!task) return { status: "missing" };

  const token = await getGoogleTasksAccessToken(userId);
  if (!token) return { status: "not_connected" };

  if (task.status === "dismissed") {
    if (!task.google_task_id) return { status: "deleted" };
    const response = await fetch(`${GOOGLE_TASKS_URL}/${encodeURIComponent(task.google_task_id)}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${token}` }
    });
    if (!response.ok && response.status !== 404) {
      return { status: "failed", error: `Could not remove the Google Task (HTTP ${response.status}).` };
    }
    await persistGoogleLink(db, userId, task.id, null, null);
    return { status: "deleted" };
  }

  const deadline = effectiveTaskDeadline(task);
  const payload = {
    title: task.title,
    status: task.status === "done" ? "completed" : "needsAction",
    // Google Tasks carries the exact civil due date only; deadline time and
    // scheduled reservations stay on the Albarque Calendar surface.
    due: deadline.date ? `${deadline.date}T00:00:00.000Z` : null
  };
  const result = await upsertGoogleTask(userId, task, task.google_task_id, payload, token);
  if (result.status === "remote_deleted") {
    // A remotely deleted active task is re-created in Google.
    await persistGoogleLink(db, userId, task.id, null, null);
    const recreated = await upsertGoogleTask(userId, task, null, payload, token);
    if (recreated.status === "synced") return { status: "recreated" };
    if (recreated.status === "failed") return recreated;
    return { status: "failed", error: "Google Tasks could not re-create the task." };
  }
  return result;

  async function upsertGoogleTask(
    uid: string,
    currentTask: NonNullable<typeof task>,
    googleTaskId: string | null,
    body: typeof payload,
    accessToken: string
  ): Promise<GoogleTaskUpsertResult> {
    const url = googleTaskId ? `${GOOGLE_TASKS_URL}/${encodeURIComponent(googleTaskId)}` : GOOGLE_TASKS_URL;
    const response = await fetch(url, {
      method: googleTaskId ? "PATCH" : "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(body)
    });
    if (response.status === 404 && googleTaskId) return { status: "remote_deleted" };
    if (!response.ok) {
      return { status: "failed", error: `Could not sync the Google Task (HTTP ${response.status}).` };
    }
    const remote = await response.json() as GoogleRemoteTask;
    if (!remote.id) return { status: "failed", error: "Google Tasks did not return a task id." };
    await persistGoogleLink(db, uid, taskId, remote.id, {
      google_synced_title: currentTask.title,
      google_synced_status: currentTask.status,
      google_synced_due: deadline.date,
      google_task_updated_at: remote.updated ?? new Date().toISOString()
    });
    return { status: "synced" };
  }
}
async function persistGoogleLink(
  db: ReturnType<typeof createSupabaseAdmin>,
  userId: string,
  taskId: string,
  googleTaskId: string | null,
  snapshot: Omit<SyncSnapshot, "google_task_updated_at"> & { google_task_updated_at: string | null } | null
) {
  const { error } = await db
    .from("workspace_tasks")
    .update({
      google_task_id: googleTaskId,
      google_synced_title: snapshot?.google_synced_title ?? null,
      google_synced_status: snapshot?.google_synced_status ?? null,
      google_synced_due: snapshot?.google_synced_due ?? null,
      google_task_updated_at: snapshot?.google_task_updated_at ?? null,
      google_synced_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    })
    .eq("user_id", userId)
    .eq("id", taskId);
  if (error) throw new Error(error.message);
}
export async function syncWorkspaceTaskCalendarProjections(userId: string, taskId: string) {
  const db = createSupabaseAdmin();
  const { data: taskData, error: taskError } = await db
    .from("workspace_tasks")
    .select("id,title,status,due_at,deadline_at,deadline_date,scheduled_start_at,scheduled_end_at,category_key,calendar_item_id,google_task_id")
    .eq("user_id", userId)
    .eq("id", taskId)
    .maybeSingle();
  if (taskError) throw new Error(taskError.message);
  const task = taskData as unknown as TaskRow | null;
  if (!task) return { status: "missing" as const, syncedCalendarItemIds: [] as string[] };

  const { data: linkData, error: linkError } = await db
    .from("workspace_task_calendar_links")
    .select("id,calendar_item_id,kind")
    .eq("user_id", userId)
    .eq("task_id", task.id);
  if (linkError) throw new Error(linkError.message);
  const links = (linkData ?? []) as unknown as LinkRow[];

  if (task.status === "dismissed") {
    for (const link of links) await removeCalendarProjection(userId, task.id, link);
    const { error } = await db
      .from("workspace_tasks")
      .update({ calendar_item_id: null, updated_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("id", task.id);
    if (error) throw new Error(error.message);
    return { status: "cleared" as const, syncedCalendarItemIds: [] as string[] };
  }

  const colorIds = await loadCategoryColorIds(db, userId);
  const desired = buildTaskCalendarProjections(task, colorIds);
  const desiredKinds = new Set(desired.map((projection) => projection.kind));
  for (const link of links.filter((link) => !desiredKinds.has(link.kind))) {
    await removeCalendarProjection(userId, task.id, link);
  }

  const linksByKind = new Map(links.filter((link) => desiredKinds.has(link.kind)).map((link) => [link.kind, link]));
  const syncedByKind = new Map<"deadline" | "reservation", string>();
  for (const projection of desired) {
    const existing = linksByKind.get(projection.kind);
    const values = {
      title: projection.title,
      kind: projection.kind === "deadline" ? "deadline" : "other",
      starts_at: projection.startsAt,
      ends_at: projection.endsAt,
      all_day: projection.allDay,
      notes: projection.kind === "deadline" ? "Albarque task deadline" : "Albarque task reservation",
      color_id: projection.colorId,
      source_type: "task",
      source_id: task.id,
      updated_at: new Date().toISOString()
    };
    let calendarItemId = existing?.calendar_item_id;
    if (calendarItemId) {
      const { error } = await db
        .from("workspace_calendar_items")
        .update(values)
        .eq("user_id", userId)
        .eq("id", calendarItemId);
      if (error) throw new Error(error.message);
    } else {
      const { data, error } = await db
        .from("workspace_calendar_items")
        .insert({ user_id: userId, ...values })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      calendarItemId = (data as unknown as { id: string }).id;
      const { error: linkInsertError } = await db
        .from("workspace_task_calendar_links")
        .insert({ user_id: userId, task_id: task.id, calendar_item_id: calendarItemId, kind: projection.kind });
      if (linkInsertError) throw new Error(linkInsertError.message);
    }
    await syncAlbarqueCalendarItemToGoogle(userId, calendarItemId);
    syncedByKind.set(projection.kind, calendarItemId);
  }

  const primaryCalendarItemId = syncedByKind.get("deadline") ?? syncedByKind.get("reservation") ?? null;
  const { error } = await db
    .from("workspace_tasks")
    .update({ calendar_item_id: primaryCalendarItemId, updated_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("id", task.id);
  if (error) throw new Error(error.message);
  return { status: "synced" as const, syncedCalendarItemIds: [...syncedByKind.values()] };
}
async function loadCategoryColorIds(db: ReturnType<typeof createSupabaseAdmin>, userId: string) {
  const colorIds: Record<string, string> = Object.fromEntries(
    TASK_CATEGORY_DEFAULTS.map((item) => [item.key, item.googleColorId])
  );
  const { data, error } = await db
    .from("workspace_task_categories")
    .select("key,google_color_id")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as unknown as Array<{ key: string; google_color_id: string | null }>) {
    if (row.google_color_id && TASK_CATEGORY_DEFAULT_BY_KEY.has(row.key)) colorIds[row.key] = row.google_color_id;
  }
  return colorIds;
}
export function buildTaskCalendarProjections(
  task: TaskRow,
  categoryColorIds?: Record<string, string>
): DesiredProjection[] {
  const colorId = categoryColorIds?.[task.category_key ?? "work"]
    ?? TASK_CATEGORY_DEFAULT_BY_KEY.get(task.category_key ?? "work")?.googleColorId
    ?? TASK_CATEGORY_DEFAULT_BY_KEY.get("work")!.googleColorId;
  const projections: DesiredProjection[] = [];
  const deadline = effectiveTaskDeadline(task);
  if (deadline.date) {
    const allDay = !deadline.at;
    projections.push({
      kind: "deadline",
      title: `Deadline: ${task.title}`,
      startsAt: deadline.at ?? `${deadline.date}T00:00:00.000Z`,
      endsAt: deadline.at ? new Date(Date.parse(deadline.at) + 15 * 60_000).toISOString() : null,
      allDay,
      colorId
    });
  }
  if (task.scheduled_start_at) {
    projections.push({
      kind: "reservation",
      title: task.title,
      startsAt: task.scheduled_start_at,
      endsAt: task.scheduled_end_at ?? new Date(Date.parse(task.scheduled_start_at) + 60 * 60_000).toISOString(),
      allDay: false,
      colorId
    });
  }
  return projections;
}
async function removeCalendarProjection(userId: string, taskId: string, link: LinkRow) {
  const db = createSupabaseAdmin();
  const { data: itemData, error: itemError } = await db
    .from("workspace_calendar_items")
    .select("external_event_id")
    .eq("user_id", userId)
    .eq("id", link.calendar_item_id)
    .maybeSingle();
  if (itemError) throw new Error(itemError.message);
  const googleEventId = (itemData as { external_event_id?: string | null } | null)?.external_event_id ?? null;

  let googleDeleted = false;
  try {
    const result = await deleteAlbarqueCalendarItemFromGoogle(userId, link.calendar_item_id);
    googleDeleted = result.status === "deleted" || result.status === "not_synced" || result.status === "missing";
  } catch (error) {
    googleDeleted = false;
    if (googleEventId) {
      await queueCalendarDelete(userId, taskId, link.calendar_item_id, googleEventId, error);
    }
  }
  if (!googleDeleted && googleEventId) {
    await queueCalendarDelete(userId, taskId, link.calendar_item_id, googleEventId, new Error("Google Calendar delete did not complete."));
  }

  // The local projection is removed immediately; the Google copy is retried from the outbox.
  const { error } = await db
    .from("workspace_calendar_items")
    .delete()
    .eq("user_id", userId)
    .eq("id", link.calendar_item_id);
  if (error) throw new Error(error.message);
  const { error: linkError } = await db
    .from("workspace_task_calendar_links")
    .delete()
    .eq("user_id", userId)
    .eq("id", link.id)
    .eq("task_id", taskId);
  if (linkError) throw new Error(linkError.message);
}
async function queueCalendarDelete(userId: string, taskId: string, calendarItemId: string, googleEventId: string, error: unknown) {
  const db = createSupabaseAdmin();
  const { error: upsertError } = await db
    .from("workspace_task_calendar_delete_outbox")
    .upsert({
      user_id: userId,
      task_id: taskId,
      calendar_item_id: calendarItemId,
      google_event_id: googleEventId,
      last_error: error instanceof Error ? error.message : String(error)
    }, { onConflict: "user_id,google_event_id" });
  if (upsertError) throw new Error(upsertError.message);
}
export async function processCalendarDeleteOutbox(limit = 25, userId?: string) {
  const db = createSupabaseAdmin();
  let query = db
    .from("workspace_task_calendar_delete_outbox")
    .select("id,user_id,calendar_item_id,google_event_id,attempts")
    .order("created_at")
    .limit(Math.min(Math.max(limit, 1), 100));
  if (userId) query = query.eq("user_id", userId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as Array<{ id: string; user_id: string; calendar_item_id: string | null; google_event_id: string; attempts: number }>;
  const results = [];
  for (const row of rows) {
    try {
      if (!row.calendar_item_id) throw new Error("Cannot verify a queued Google Calendar deletion without its local item ID.");
      const result = await deleteGoogleCalendarEvent(row.user_id, row.google_event_id, row.calendar_item_id);
      if (result.status === "not_connected") {
        results.push({ id: row.id, status: "not_connected" as const });
        continue;
      }
      const { error: deleteError } = await db
        .from("workspace_task_calendar_delete_outbox")
        .delete()
        .eq("id", row.id);
      if (deleteError) throw new Error(deleteError.message);
      results.push({ id: row.id, status: "deleted" as const });
    } catch (deleteError) {
      const { error: updateError } = await db
        .from("workspace_task_calendar_delete_outbox")
        .update({
          attempts: row.attempts + 1,
          last_attempt_at: new Date().toISOString(),
          last_error: deleteError instanceof Error ? deleteError.message : String(deleteError)
        })
        .eq("id", row.id);
      if (updateError) throw new Error(updateError.message);
      results.push({ id: row.id, status: "failed" as const });
    }
  }
  return { processed: rows.length, results };
}
export async function reconcileLinkedGoogleTasks(limit = 50, userId?: string) {
  const db = createSupabaseAdmin();
  let query = db
    .from("workspace_tasks")
    .select("id,user_id,title,status,due_at,deadline_at,deadline_date,google_task_id,google_synced_title,google_synced_status,google_synced_due,google_task_updated_at,completed_at")
    .not("google_task_id", "is", null)
    .limit(Math.min(Math.max(limit, 1), 100));
  if (userId) query = query.eq("user_id", userId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  type ReconcileRow = Pick<TaskRow, "id" | "title" | "status" | "due_at" | "deadline_at" | "deadline_date" | "google_task_id"> & SyncSnapshot & { user_id: string; completed_at: string | null };
  const tasks = (data ?? []) as unknown as Array<ReconcileRow & { google_task_id: string }>;
  const results = [];
  for (const task of tasks) {
    const token = await getGoogleTasksAccessToken(task.user_id);
    if (!token) {
      results.push({ taskId: task.id, status: "not_connected" as const });
      continue;
    }
    const response = await fetch(`${GOOGLE_TASKS_URL}/${encodeURIComponent(task.google_task_id)}`, {
      headers: { authorization: `Bearer ${token}` }
    });
    if (response.status === 404) {
      if (task.status === "dismissed") {
        await persistGoogleLink(db, task.user_id, task.id, null, null);
        results.push({ taskId: task.id, status: "remote_deleted" as const });
        continue;
      }
      // A remotely deleted active task is re-created in Google from local state.
      await persistGoogleLink(db, task.user_id, task.id, null, null);
      const recreated = await syncAlbarqueTaskToGoogle(task.user_id, task.id);
      results.push({ taskId: task.id, status: recreated.status === "failed" ? "failed" as const : "recreated" as const, ...(recreated.status === "failed" ? { error: recreated.error } : {}) });
      continue;
    }
    if (!response.ok) {
      results.push({ taskId: task.id, status: "failed" as const, error: `Could not load the Google Task (HTTP ${response.status}).` });
      continue;
    }
    const remote = await response.json() as GoogleRemoteTask;
    const remoteUpdated = remote.updated ?? null;
    if (remoteUpdated && task.google_task_updated_at && remoteUpdated <= task.google_task_updated_at) {
      results.push({ taskId: task.id, status: "unchanged" as const });
      continue;
    }

    const remoteStatus = remote.status === "completed" ? "done" : "open";
    const remoteDue = remote.due?.slice(0, 10) ?? null;
    const remoteTitle = remote.title?.trim() || null;
    const localDue = effectiveTaskDeadline(task).date;
    const snapshot = {
      title: task.google_synced_title,
      status: task.google_synced_status,
      due: task.google_synced_due
    };

    // A remote field is imported only when the local field still matches the last
    // synced snapshot. When both sides changed, Albarque wins and overwrites Google.
    const importTitle = remoteTitle !== null && remoteTitle !== snapshot.title && task.title === snapshot.title;
    const importStatus = remoteStatus !== snapshot.status && task.status === snapshot.status;
    const importDue = remoteDue !== snapshot.due && localDue === snapshot.due;
    const pushLocal =
      (remoteTitle !== null && remoteTitle !== snapshot.title && task.title !== snapshot.title) ||
      (remoteStatus !== snapshot.status && task.status !== snapshot.status) ||
      (remoteDue !== snapshot.due && localDue !== snapshot.due);

    if (pushLocal) {
      const pushed = await syncAlbarqueTaskToGoogle(task.user_id, task.id);
      results.push({ taskId: task.id, status: pushed.status === "failed" ? "failed" as const : "local_wins" as const, ...(pushed.status === "failed" ? { error: pushed.error } : {}) });
      if (!importTitle && !importStatus && !importDue) continue;
    }

    if (importTitle || importStatus || importDue) {
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (importTitle && remoteTitle) patch.title = remoteTitle;
      if (importStatus) {
        patch.status = remoteStatus;
        patch.completed_at = remoteStatus === "done" ? new Date().toISOString() : null;
      }
      if (importDue) {
        // Google Tasks is date-only; a remote due change never destroys a local deadline time.
        patch.deadline_date = remoteDue;
        if (!remoteDue) {
          patch.deadline_at = null;
          patch.due_at = null;
        } else {
          patch.due_at = task.deadline_at ?? `${remoteDue}T00:00:00.000Z`;
        }
      }
      patch.google_synced_title = importTitle ? remoteTitle : snapshot.title ?? task.title;
      patch.google_synced_status = importStatus ? remoteStatus : snapshot.status ?? task.status;
      patch.google_synced_due = importDue ? remoteDue : snapshot.due ?? localDue;
      patch.google_task_updated_at = remoteUpdated ?? new Date().toISOString();
      patch.google_synced_at = new Date().toISOString();
      const { error: updateError } = await db.from("workspace_tasks").update(patch).eq("user_id", task.user_id).eq("id", task.id);
      if (updateError) throw new Error(updateError.message);
      await syncWorkspaceTaskCalendarProjections(task.user_id, task.id);
      results.push({ taskId: task.id, status: pushLocal ? "merged" as const : "reconciled" as const });
      continue;
    }

    if (!pushLocal) {
      // Only the remote update marker moved; refresh the marker without touching fields.
      await persistGoogleLink(db, task.user_id, task.id, task.google_task_id, {
        google_synced_title: snapshot.title ?? task.title,
        google_synced_status: snapshot.status ?? task.status,
        google_synced_due: snapshot.due ?? localDue,
        google_task_updated_at: remoteUpdated ?? new Date().toISOString()
      });
      results.push({ taskId: task.id, status: "unchanged" as const });
    }
  }
  return { processed: tasks.length, results };
}
