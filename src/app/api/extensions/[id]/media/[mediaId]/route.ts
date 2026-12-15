import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { requireUnlocked } from "@/lib/server/extensions/lock";
import { catalogExtension } from "@/lib/server/extensions/catalog";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import { readMedia } from "@/lib/server/extensions/media";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; mediaId: string }> };
/** One of the extension's photos or drawings. Works while the extension is off, so old entries still show. */
export const GET = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id, mediaId } = await context.params;
  const manifest = catalogExtension(id);
  try {
    if (!manifest || !(await requireUnlocked(request, user.id, id))) return NextResponse.json({ error: "not_found" }, { status: 404 });
    const file = await readMedia(user.id, manifest, mediaId);
    // A cached image could outlive the PIN session, even if fetched before PIN setup.
    return new NextResponse(Buffer.from(file.bytes), { headers: { ...noStore.headers, "Content-Type": file.type, "X-Content-Type-Options": "nosniff" } });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
