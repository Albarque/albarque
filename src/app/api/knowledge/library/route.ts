import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { changeLibraryItem, parseLibraryChange } from "@/lib/server/knowledge-library";
export const PATCH = withRouteAuth(async (user, req) => {
  const change = parseLibraryChange(await req.json().catch(() => null));
  if (!change) return new Response(null, { status: 400 });
  const result = await changeLibraryItem(user.id, change);
  return result ? NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } })
    : new Response(null, { status: 409 });
}, { bearer: true, fallback: { message: "Could not update Library" } });
