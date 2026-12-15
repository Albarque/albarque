import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { openForPage } from "@/lib/server/extensions/lock";
import { extensionErrorResponse } from "@/lib/server/extensions/api";
import { MEDIA_MAX_BYTES, saveMedia } from "@/lib/server/extensions/media";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
/**
 * Keep a photo or drawing for the extension (the media permission). The body is
 * the image itself; the page resizes photos before sending them. Returns the id
 * a record's media field then holds.
 */
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MEDIA_MAX_BYTES) return NextResponse.json({ error: "invalid", problems: ["images must be under 10 MB"] }, { status: 413 });
  try {
    const extension = await openForPage(request, user.id, id);
    const bytes = new Uint8Array(await request.arrayBuffer());
    const media = await saveMedia(user.id, extension.manifest, bytes);
    return NextResponse.json({ media }, { status: 201 });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
