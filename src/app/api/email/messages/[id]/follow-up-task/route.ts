import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { isEmailUuid } from "@/lib/email-follow-ups";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import type { WorkspaceTask } from "@/lib/types";
function followUpId(ownerId: string, messageId: string) {
  // Stable owner and source identity makes retries and repeated date changes converge.
  const hash = createHash("sha256").update(JSON.stringify(["manual-email-follow-up", ownerId, messageId.toLowerCase()])).digest("hex");
  return [hash.slice(0, 8), hash.slice(8, 12), "8" + hash.slice(13, 16), "a" + hash.slice(17, 20), hash.slice(20, 32)].join("-");
}
export const GET = withRouteAuth(async (user, _request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (!isEmailUuid(id)) return NextResponse.json({ error: "Invalid message." }, { status: 400 });
  const { data, error } = await createSupabaseAdmin().from("workspace_tasks").select("deadline_date")
    .eq("user_id", user.id).eq("id", followUpId(user.id, id)).in("status", ["open", "in_progress", "waiting"]).maybeSingle();
  if (error) throw new Error("Could not load follow-up.");
  return NextResponse.json({ date: data?.deadline_date ?? null });
});
export const DELETE = withRouteAuth(async (user, request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (!isEmailUuid(id)) return NextResponse.json({ error: "Invalid message." }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (body?.expectedOwnerId !== user.id) return NextResponse.json({ error: "Account changed." }, { status: 409 });
  const taskId = followUpId(user.id, id);
  const now = new Date().toISOString();
  const { error } = await createSupabaseAdmin().from("workspace_tasks")
    .update({ status: "dismissed", dismissed_at: now, updated_at: now, deadline_date: null })
    .eq("user_id", user.id).eq("id", taskId).in("status", ["open", "in_progress", "waiting"]);
  if (error) throw new Error("Could not clear follow-up.");
  return NextResponse.json({ taskId });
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

  const taskId = followUpId(user.id, source.id);
  const now = new Date().toISOString();
  const { data, error } = await db.from("workspace_tasks").upsert({
    id: taskId, user_id: user.id, title, owner: "user", status: "open",
    source_email_message_id: source.id, deadline_date: deadline, completed_at: null, dismissed_at: null, updated_at: now,
  }, { onConflict: "id" }).select("id,title,deadline_date,source_email_message_id,updated_at").single();
  if (error || !data) throw new Error("Could not save the follow-up.");

  const task: WorkspaceTask = {
    id: data.id, title: data.title, status: "open", owner: "user",
    deadlineDate: data.deadline_date, sourceEmailMessageId: data.source_email_message_id, updatedAt: data.updated_at,
  };
  return NextResponse.json({ task });
});
