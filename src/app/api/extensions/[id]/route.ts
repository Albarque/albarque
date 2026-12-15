import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { catalogExtension } from "@/lib/server/extensions/catalog";
import { getInstall, uninstallExtension, updateInstall } from "@/lib/server/extensions/store";
import { extensionErrorResponse, listing, noStore } from "@/lib/server/extensions/api";
import { cleanTimeZone } from "@/lib/extensions/records";
import { requireUnlocked } from "@/lib/server/extensions/lock";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });
export const GET = withRouteAuth(async (user, _request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const manifest = catalogExtension(id);
  if (!manifest) return notFound();
  try {
    return NextResponse.json({ extension: listing(manifest, await getInstall(user.id, id)) }, noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
/** Turn on or off, pin or unpin, reorder pins, or record the device's time zone. */
export const PATCH = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const manifest = catalogExtension(id);
  if (!manifest) return notFound();
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const patch: Parameters<typeof updateInstall>[2] = {};
  if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
  if (typeof body.pinned === "boolean") patch.pinned = body.pinned;
  if (Number.isInteger(body.pinOrder) && (body.pinOrder as number) >= 0 && (body.pinOrder as number) < 1000) patch.pinOrder = body.pinOrder as number;
  const timeZone = cleanTimeZone(body.timeZone);
  if (timeZone) patch.timeZone = timeZone;
  try {
    return NextResponse.json({ extension: listing(manifest, await updateInstall(user.id, id, patch)) });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
/**
 * Uninstall. `?deleteData=1` also deletes every record the extension kept.
 * A PIN-locked install must be unlocked first: a reinstall starts with no
 * lock, so uninstalling while locked would open the kept records to anyone
 * at the screen (and deleting them would destroy what the PIN guards).
 */
export const DELETE = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  if (!catalogExtension(id)) return notFound();
  try {
    await requireUnlocked(request, user.id, id);
    await uninstallExtension(user.id, id, request.nextUrl.searchParams.get("deleteData") === "1");
    return NextResponse.json({ ok: true });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
