import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { extensionCatalog, catalogExtension } from "@/lib/server/extensions/catalog";
import type { NextRequest } from "next/server";
import type { SetupChoice } from "@/lib/extensions/access";
import { configureExtension } from "@/lib/server/extensions/setup";
import { listInstalls } from "@/lib/server/extensions/store";
import { extensionErrorResponse, listing, noStore } from "@/lib/server/extensions/api";
import { cleanTimeZone } from "@/lib/extensions/records";
export const runtime = "nodejs";
/** Every extension this build offers, with the owner's install state. */
export const GET = withRouteAuth(async (user) => {
  try {
    const installs = new Map((await listInstalls(user.id)).map((install) => [install.extensionId, install]));
    const extensions = [...extensionCatalog().values()].map((manifest) => listing(manifest, installs.get(manifest.id)));
    return NextResponse.json({ extensions }, noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
/**
 * Install an extension, or agree to new permissions after an update. The app
 * shows the permission list first; calling this is the user's consent to it.
 */
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const manifest = typeof body?.id === "string" ? catalogExtension(body.id) : undefined;
  if (!manifest) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (body?.acceptPermissions !== true) return NextResponse.json({ error: "consent_required", permissions: manifest.permissions }, { status: 400 });
  try {
    const install = await configureExtension(request, user.id, manifest, body.setup as SetupChoice, body.pin === true, cleanTimeZone(body.timeZone));
    return NextResponse.json({ extension: listing(manifest, install) }, { status: 201 });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
