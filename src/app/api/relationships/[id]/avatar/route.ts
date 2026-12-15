import { NextRequest, NextResponse } from "next/server";
import { readRelationshipAvatar, saveManualRelationshipAvatar, setRelationshipAvatarMode } from "@/lib/server/relationship-avatars";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export const GET = withRouteAuth(async (user, _request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const avatar = await readRelationshipAvatar(user.id, id);
  if (!avatar) return new NextResponse(null, { status: 404 });
  return new NextResponse(new Uint8Array(avatar.bytes), {
    headers: { "Content-Type": avatar.contentType, "Cache-Control": "private, max-age=300" },
  });
});
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.startsWith("image/")) {
    const bytes = Buffer.from(await request.arrayBuffer());
    await saveManualRelationshipAvatar(user.id, id, bytes);
    return NextResponse.json({ saved: true });
  }
  const body = await request.json().catch(() => ({})) as { action?: unknown };
  if (body.action !== "automatic" && body.action !== "initials") return NextResponse.json({ error: "Choose automatic or initials." }, { status: 400 });
  const available = await setRelationshipAvatarMode(user.id, id, body.action === "automatic" ? "auto" : "initials");
  return NextResponse.json({ saved: true, available });
}, { fallback: error => NextResponse.json({ error: error instanceof Error ? error.message : "Could not save avatar." }, { status: 400 }) });
