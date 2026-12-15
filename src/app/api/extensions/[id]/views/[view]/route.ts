import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { NUTRITION, WORKOUT } from "@/lib/extensions/access";
import { trainingOverview } from "@/lib/server/extensions/training";
import { resolveView } from "@/lib/server/extensions/runtime";
import { openForPage } from "@/lib/server/extensions/lock";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import { cleanTimeZone } from "@/lib/extensions/records";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; view: string }> };
/** One of the extension's views, filled from its records for the device's local day. */
export const GET = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id, view } = await context.params;
  const params = request.nextUrl.searchParams;
  try {
    const extension = await openForPage(request, user.id, id, { timeZone: cleanTimeZone(params.get("tz")) });
    const locale = ["en", "zh-CN", "ja"].includes(params.get("locale") ?? "") ? params.get("locale")! : "en";
    const asked = params.get("period");
    const period = asked === "30" ? 30 : asked === "7" ? 7 : asked === "month" || asked === "last_month" ? asked : undefined;
    const at = /^\d{4}-\d{2}-\d{2}$/.test(params.get("at") ?? "") ? params.get("at")! : undefined;
    const result = await resolveView({ ...extension, period, at }, view, locale);
    const connected = ((id === WORKOUT && view === "sessions") || (id === NUTRITION && ["goals", "today"].includes(view)))
      ? await trainingOverview(extension) : undefined;
    return NextResponse.json({ ...result, connected }, noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
