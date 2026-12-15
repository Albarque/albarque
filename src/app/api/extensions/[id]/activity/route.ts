import { NextResponse, type NextRequest } from "next/server";
import { RateLimitExceededError } from "@/lib/server/rate-limit";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { applyActivityReview, reviewActivity } from "@/lib/server/extensions/training";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import { openForPage } from "@/lib/server/extensions/lock";
import { cleanTimeZone } from "@/lib/extensions/records";
import { NUTRITION } from "@/lib/extensions/access";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => null);
  if (id !== NUTRITION || typeof body?.evidence !== "string" ||
      (body.locale !== undefined && typeof body.locale !== "string") ||
      (body.timeZone !== undefined && typeof body.timeZone !== "string") ||
      (body.action !== "review" && !(body.action === "apply" && body.confirm === true &&
        typeof body.revision === "string" && typeof body.activity === "string")))
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const nutrition = await openForPage(request, user.id, id, { timeZone: cleanTimeZone(body.timeZone) });
    if (body.action === "review") return NextResponse.json(await reviewActivity(nutrition, body.evidence, body.locale ?? "en"), noStore);
    await applyActivityReview(nutrition, body.evidence, body.activity, body.revision);
    return NextResponse.json({ ok: true }, noStore);
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return NextResponse.json({ error: "rate_limited", retryAfterSeconds: error.retryAfterSeconds }, {
        status: 429, headers: { ...noStore.headers, "Retry-After": String(error.retryAfterSeconds) },
      });
    }
    return extensionErrorResponse(error);
  }
});
