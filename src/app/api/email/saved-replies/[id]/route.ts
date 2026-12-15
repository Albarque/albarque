import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { isSavedReplyId, parseSavedReplyInput, savedReplyFromRow } from "@/lib/email-saved-replies";
import { savedReplyColumns, savedReplyInputError, savedReplyWriteError, savedRepliesUnavailable } from "@/lib/server/email-saved-replies-api";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "Saved reply not found." }, { status: 404 });
const ownerChanged = () => NextResponse.json({ error: "Your signed-in account changed. Reload the page before changing saved replies." }, { status: 409 });
/** Replaces one of the owner's saved replies (name, text, scope, language and order). */
export const PATCH = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  if (!isSavedReplyId(id)) return notFound();
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (body?.expectedOwnerId !== user.id) return ownerChanged();
  const parsed = parseSavedReplyInput(body);
  if (!parsed.ok) return savedReplyInputError(parsed.error);
  const { name, body: text, accountId, language, position } = parsed.value;
  const { data, error } = await createSupabaseAdmin().from("email_saved_replies")
    .update({ name, body: text, account_id: accountId, language, ...(position === undefined ? {} : { position }) })
    .eq("user_id", user.id).eq("id", id)
    .select(savedReplyColumns).maybeSingle();
  if (error) return savedReplyWriteError(error);
  if (!data) return notFound();
  return NextResponse.json({ reply: savedReplyFromRow(data) });
});
export const DELETE = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  if (!isSavedReplyId(id)) return notFound();
  if (request.nextUrl.searchParams.get("expectedOwnerId") !== user.id) return ownerChanged();
  const { data, error } = await createSupabaseAdmin().from("email_saved_replies").delete()
    .eq("user_id", user.id).eq("id", id).select("id");
  if (error) return savedRepliesUnavailable();
  if (!data?.length) return notFound();
  return NextResponse.json({ deleted: true });
});
