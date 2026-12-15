import { buildMaintenanceResponse } from "@/lib/maintenance";
import { NextResponse } from "next/server";
import { isValidEmailAddress, normalizeEmailAddress } from "@/lib/auth";
import { enforceFixedWindowRateLimit, ipFromHeaders, RateLimitExceededError } from "@/lib/server/rate-limit";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
type Body = { email?: string };
const REQUEST_ACCESS_ERROR = "Could not submit request. Please try again later.";
// Auth: public by design (hosted sign-up), rate-limited per IP.
// nosemgrep: albarque-api-route-without-route-auth
export async function POST(request: Request) {
  const maintenance = buildMaintenanceResponse(request);
  if (maintenance) return maintenance;
  const ip = ipFromHeaders(request.headers);

  let body: Body = {};
  try {
    body = (await request.json()) as Body;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request body." },
      { status: 400 }
    );
  }

  const email = normalizeEmailAddress(body.email);
  if (!email || !isValidEmailAddress(email)) {
    return NextResponse.json(
      { ok: false, error: "Please provide a valid email address." },
      { status: 400 }
    );
  }

  try {
    const supabase = createSupabaseAdmin();
    await enforceFixedWindowRateLimit({
      scope: "auth.request_access.ip",
      key: ip,
      limit: 5,
      windowSeconds: 60,
      supabase
    });
    await enforceFixedWindowRateLimit({
      scope: "auth.request_access.email",
      key: email,
      limit: 5,
      windowSeconds: 24 * 60 * 60,
      supabase
    });

    const { error } = await supabase
      .from("access_requests")
      .upsert(
        {
          email,
          user_agent: request.headers.get("user-agent") ?? null,
          status: "pending"
        },
        { onConflict: "email", ignoreDuplicates: true }
      );

    if (error) {
      console.error("[request-access] upsert failed:", error.message);
      return NextResponse.json({ ok: false, error: REQUEST_ACCESS_ERROR }, { status: 500 });
    }
  } catch (err) {
    if (err instanceof RateLimitExceededError) {
      return NextResponse.json(
        { ok: false, error: REQUEST_ACCESS_ERROR },
        { status: 429, headers: { "Retry-After": String(err.retryAfterSeconds) } }
      );
    }

    console.error("[request-access] failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: REQUEST_ACCESS_ERROR }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
