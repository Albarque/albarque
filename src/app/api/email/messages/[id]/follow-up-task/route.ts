import { NextResponse } from "next/server";
import { isEmailUuid } from "@/lib/email-follow-ups";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { clearEmailFollowUpTask, emailFollowUpTaskId, saveEmailFollowUpTask } from "@/lib/server/workspace-settlement";
import type { WorkspaceTask } from "@/lib/types";
export const GET = withRouteAuth(async (user, _request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (!isEmailUuid(id)) return NextResponse.json({ error: "Invalid message." }, { status: 400 });
  const { data, error } = await createSupabaseAdmin().from("workspace_tasks").select("deadline_date")
    .eq("user_id", user.id).eq("id", emailFollowUpTaskId(user.id, id)).in("status", ["open", "in_progress", "waiting"]).maybeSingle();
  if (error) throw new Error("Could not load follow-up.");
  return NextResponse.json({ date: data?.deadline_date ?? null });
});
export const DELETE = withRouteAuth(async (user, request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (!isEmailUuid(id)) return NextResponse.json({ error: "Invalid message." }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (body?.expectedOwnerId !== user.id) return NextResponse.json({ error: "Account changed." }, { status: 409 });
  return NextResponse.json(await clearEmailFollowUpTask(user.id, id));
});
export const POST = withRouteAuth(async (user, request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const deadline = body?.deadlineDate;
  const instant = typeof deadline === "string" && /^\d{4}-\d{2}-\d{2}$/.test(deadline)
    ? new Date(deadline + "T00:00:00Z") : null;
  if (!isEmailUuid(id) || !title || title.length > 240 || !instant ||
      !Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== deadline) {
    return NextResponse.json({ error: "Enter a valid follow-up title and date." }, { status: 400 });
  }
  if (body.expectedOwnerId !== user.id) {
    return NextResponse.json({ error: "Your signed-in account changed. Reopen the email." }, { status: 409 });
  }

  const db = createSupabaseAdmin();
  const { data: source, error: sourceError } = await db.from("email_messages")
    .select("id,triage_disposition").eq("user_id", user.id).eq("id", id).maybeSingle();
  if (sourceError) throw new Error("Could not check the original email.");
  if (!source || ["spam", "trash"].includes(source.triage_disposition ?? "")) {
    return NextResponse.json({ error: "Original email not found." }, { status: 404 });
  }

  const { task: data, undoToken, taskSync } = await saveEmailFollowUpTask(user.id, source.id, { title, deadlineDate: deadline }, db);

  const task: WorkspaceTask = {
    id: data.id, title: data.title, status: "open", owner: "user",
    deadlineDate: data.deadline_date, sourceEmailMessageId: data.source_email_message_id, updatedAt: data.updated_at,
  };
  return NextResponse.json({ task, ...(undoToken ? { undoToken } : {}), taskSync });
});
