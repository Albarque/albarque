import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getEmailDraftSnapshot } from "@/lib/server/email-drafts";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: "Invalid draft ID." }, { status: 400 });
  const draft = await getEmailDraftSnapshot(user.id, id);
  return NextResponse.json({ draft }, { headers: { "Cache-Control": "no-store" } });
}, { mappers: [emailApiErrorResponse] });
