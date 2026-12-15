import { NextRequest, NextResponse } from "next/server";
import { getGmailSyncHealth, GmailSyncBusyError, syncGmailInboundForUser } from "@/lib/server/gmail-inbound";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
// Gmail is polled while the Inbox is visible. Keep the interval short enough
// that users never need a manual refresh while still bounding Gmail API use.
const MIN_INTERVAL_MS = 15_000;
export const GET = withRouteAuth(async (user) => {
  const health = await getGmailSyncHealth(user.id);
  return NextResponse.json({
    ...health,
    preferPush: false
  });
}, {
  bearer: true,
  fallback: (error) => {
    console.error("[gmail-sync] health route failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Gmail sync health is unavailable." }, { status: 500 });
  }
});
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const supabase = createSupabaseAdmin();
  const { data: connector, error } = await supabase
    .from("email_connectors")
    .select("gmail_last_sync_at, gmail_sync_retry_after, status, auth_method")
    .eq("user_id", user.id)
    .eq("provider", "gmail")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!connector || connector.auth_method !== "oauth" || connector.status !== "configured") {
    return NextResponse.json(
      { error: "Gmail OAuth connector is not configured.", code: "no_credential" },
      { status: 400 }
    );
  }

  const retryAt = connector.gmail_sync_retry_after;
  const now = Date.now();
  const retryAfterMs = retryAt ? Date.parse(retryAt) - now : 0;
  if (retryAfterMs > 0) {
    return NextResponse.json({ throttled: true, retryAt, retryAfterMs }, { status: 202 });
  }

  const lastSync = connector.gmail_last_sync_at ? Date.parse(connector.gmail_last_sync_at) : 0;
  const sinceLastSyncMs = now - lastSync;
  if (lastSync && sinceLastSyncMs < MIN_INTERVAL_MS && request.headers.get("x-force-sync") !== "true") {
    return NextResponse.json(
      { throttled: true, retryAfterMs: MIN_INTERVAL_MS - sinceLastSyncMs },
      { status: 202 }
    );
  }


  const result = await syncGmailInboundForUser(user.id, {
    rescan: request.headers.get("x-gmail-rescan") === "true",

  });

  return NextResponse.json(result);
}, {
  bearer: true,
  mappers: [
    (error) => error instanceof GmailSyncBusyError
      ? { status: 202, body: { busy: true, retryAfterMs: MIN_INTERVAL_MS } }
      : undefined
  ],
  fallback: (error) => {
    console.error("[gmail-sync] route failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Gmail sync failed." }, { status: 500 });
  }
});
