import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { companionSettings } from "@/lib/extensions/companion";
import { openForPage } from "@/lib/server/extensions/lock";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import { ExtensionError, saveCompanion } from "@/lib/server/extensions/store";
import { hidePlace, lookUpPlaces, placeKey } from "@/lib/server/extensions/places";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
/**
 * The map's places (the maps permission). `{ lookup: true, locale }` looks up the
 * next few place names on OpenStreetMap; the first time, that click is the user's
 * yes, kept as the placeLookups setting. `{ hide: "<name>" }` takes a pin off.
 */
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as { lookup?: unknown; locale?: unknown; hide?: unknown } | null;
  try {
    const extension = await openForPage(request, user.id, id);
    if (!extension.install.grantedPermissions.includes("maps") || !extension.manifest.companion) throw new ExtensionError("needs_consent", ["the extension may not use maps"]);
    if (typeof body?.hide === "string" && body.hide.trim()) {
      return NextResponse.json({ hidden: await hidePlace(extension, placeKey(body.hide)) }, noStore);
    }
    if (body?.lookup !== true) return NextResponse.json({ error: "invalid" }, { status: 400 });
    if (!companionSettings(extension.install.settings.companion).placeLookups) await saveCompanion(user.id, id, { patch: { placeLookups: true } });
    const locale = typeof body.locale === "string" ? body.locale : "en";
    return NextResponse.json(await lookUpPlaces(extension, locale), noStore);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("nominatim")) return NextResponse.json({ error: "unavailable" }, { status: 503 });
    return extensionErrorResponse(error);
  }
});
