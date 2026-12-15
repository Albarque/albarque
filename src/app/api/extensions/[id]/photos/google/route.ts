import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import { openForPage } from "@/lib/server/extensions/lock";
import { hasMediaPermission } from "@/lib/server/extensions/media";
import { importPickedPhotos, PICK_LIMIT } from "@/lib/server/extensions/google-photos-import";
import { createPickerSession, deletePickerSession, disconnectGooglePhotos, getGooglePhotosStatus, getPickerSession, googlePhotosAccessToken, GooglePhotosError } from "@/lib/server/google-photos";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, ...noStore });
const SESSION_ID = /^[A-Za-z0-9_-]{1,200}$/;
function photosError(error: unknown) {
  if (error instanceof GooglePhotosError) return json({ error: error.code }, error.code === "failed" ? 502 : 409);
  return extensionErrorResponse(error);
}
async function openWithMedia(request: NextRequest, userId: string, id: string) {
  const extension = await openForPage(request, userId, id);
  if (!hasMediaPermission(extension.manifest)) return null;
  return extension;
}
/** Whether Google Photos is connected, for the page's "From Google Photos" button. */
export const GET = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  try {
    if (!(await openWithMedia(request, user.id, id))) return json({ error: "needs_consent" }, 409);
    return json(await getGooglePhotosStatus(user.id));
  } catch (error) {
    return photosError(error);
  }
});
/**
 * The picking flow:
 * - `start` {max}: open a picking session; the page opens `pickerUri` in the browser.
 * - `poll` {sessionId}: until the user is done; then the picked photos are copied
 *   into the extension's media (resized, as JPEG, PNG or WebP) and their ids returned.
 * - `cancel` {sessionId}: close the session.
 */
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.action !== "string") return json({ error: "invalid" }, 400);
  try {
    const extension = await openWithMedia(request, user.id, id);
    if (!extension) return json({ error: "needs_consent" }, 409);
    const token = await googlePhotosAccessToken(user.id);
    if (body.action === "start") {
      const max = Number.isInteger(body.max) ? Math.max(1, Math.min(body.max as number, PICK_LIMIT)) : PICK_LIMIT;
      const session = await createPickerSession(token, max);
      return json({ sessionId: session.id, pickerUri: `${session.pickerUri.replace(/\/$/, "")}/autoclose`, pollMs: session.pollMs, timeoutMs: session.timeoutMs });
    }
    if (typeof body.sessionId !== "string" || !SESSION_ID.test(body.sessionId)) return json({ error: "invalid" }, 400);
    if (body.action === "cancel") {
      await deletePickerSession(token, body.sessionId);
      return json({ ok: true });
    }
    if (body.action === "poll") {
      const session = await getPickerSession(token, body.sessionId);
      if (!session.done) return json({ done: false, pollMs: session.pollMs });
      const max = Number.isInteger(body.max) ? Math.max(1, Math.min(body.max as number, PICK_LIMIT)) : PICK_LIMIT;
      const result = await importPickedPhotos(user.id, extension.manifest, token, body.sessionId, max);
      await deletePickerSession(token, body.sessionId);
      return json({ done: true, ...result });
    }
    return json({ error: "invalid" }, 400);
  } catch (error) {
    return photosError(error);
  }
});
/** Disconnect Google Photos (revokes Albarque's access). Photos already copied stay. */
export const DELETE = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  try {
    await openForPage(request, user.id, id);
    await disconnectGooglePhotos(user.id);
    return json({ ok: true });
  } catch (error) {
    return photosError(error);
  }
});
