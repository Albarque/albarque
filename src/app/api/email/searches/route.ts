import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { normalizeSavedInboxQuery } from "@/lib/inbox-query";
export const runtime = "nodejs";
const unavailable = () => NextResponse.json({ error: "Saved searches are temporarily unavailable." }, { status: 503 });
export const GET = withRouteAuth(async user => {
  const db = createSupabaseAdmin();
  const capability = await db.rpc("om_email_search_capabilities");
  if (capability.error) {
    if (["PGRST202", "42883"].includes(capability.error.code)) return NextResponse.json({ enabled: false, searches: [] });
    return unavailable();
  }
  if (capability.data?.version !== 1) return NextResponse.json({ enabled: false, searches: [] });
  const { data, error } = await db.from("email_saved_searches").select("id,name,query").eq("user_id", user.id).order("created_at");
  if (error) return unavailable();
  return NextResponse.json({ enabled: true, searches: data ?? [] }, { headers: { "Cache-Control": "private, no-store" } });
});
export const POST = withRouteAuth(async (user, request) => {
  const body = await request.json().catch(() => null);
  let query;
  try { query = body?.query && normalizeSavedInboxQuery(body.query); } catch { query = null; }
  if (!query || typeof body?.name !== "string" || !body.name.trim() || body.name.trim().length > 60) return NextResponse.json({ error: "Enter a name (1–60 characters) and valid search conditions." }, { status: 400 });
  if (body.expectedOwnerId !== user.id) return NextResponse.json({ error: "Your signed-in account changed. Reopen search before saving." }, { status: 409 });
  const { data, error } = await createSupabaseAdmin().rpc("om_save_email_search", { p_user_id: user.id, p_name: body.name.trim(), p_query: query });
  if (error?.code === "23505") return NextResponse.json({ error: "A search with this name already exists." }, { status: 409 });
  if (error?.code === "P0001") return NextResponse.json({ error: "You can save up to 20 searches. Delete one before saving another." }, { status: 409 });
  if (error) return unavailable();
  return NextResponse.json({ search: data }, { status: 201 });
});
export const DELETE = withRouteAuth(async (user, request) => {
  const id = request.nextUrl.searchParams.get("id");
  if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "Invalid saved search." }, { status: 400 });
  if (request.nextUrl.searchParams.get("expectedOwnerId") !== user.id) return NextResponse.json({ error: "Your signed-in account changed. Reopen search before deleting." }, { status: 409 });
  const { error } = await createSupabaseAdmin().from("email_saved_searches").delete().eq("user_id", user.id).eq("id", id);
  if (error) return unavailable();
  return NextResponse.json({ deleted: true });
});
