import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
export const GET = withRouteAuth(async (user, req) => {
  const params = req.nextUrl.searchParams;
  const id = params.get("note");
  const before = params.get("before");
  const version = params.get("version");
  const validVersion = (value: string | null) => value === null || (/^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647);
  if (!id || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
      (before && version) || !validVersion(before) || !validVersion(version)) return new Response(null, { status: 400 });
  const { data, error } = await createSupabaseAdmin({ typed: true }).rpc("om_read_note_versions", {
    p_user: user.id, p_note: id, ...(before ? { p_before: Number(before) } : {}), ...(version ? { p_version: Number(version) } : {}),
  });
  if (error) throw error;
  const rows = data ?? [];
  const headers = { "Cache-Control": "private, no-store" };
  if (version) return rows[0] ? NextResponse.json({ version: rows[0] }, { headers }) : new Response(null, { status: 404, headers });
  return NextResponse.json({ versions: rows.slice(0, 20).map(({ version, title, saved_at }) => ({ version, title, saved_at })),
    next: rows.length > 20 ? rows[19].version : null }, { headers });
}, { bearer: true, fallback: { message: "Could not load note history" } });
