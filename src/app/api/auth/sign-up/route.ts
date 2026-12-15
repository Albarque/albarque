import { buildMaintenanceResponse } from "@/lib/maintenance";
import { NextRequest, NextResponse } from "next/server";
import { AlphaInviteRedemptionError, PUBLIC_INVITE_REDEMPTION_ERROR, redeemAlphaInvite, validateRedeemAlphaInviteInput, type RedeemAlphaInviteInput } from "@/lib/server/alpha-invitations";
import { enforceFixedWindowRateLimit, ipFromHeaders, RateLimitExceededError } from "@/lib/server/rate-limit";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
export const runtime = "nodejs";
// Auth: public by design (hosted sign-up), rate-limited per IP.
// nosemgrep: albarque-api-route-without-route-auth
export async function POST(request: NextRequest) {
  const maintenance = buildMaintenanceResponse(request);
  if (maintenance) return maintenance;
  let payload: RedeemAlphaInviteInput;

  try {
    payload = (await request.json()) as RedeemAlphaInviteInput;
  } catch {
    return inviteErrorResponse(400);
  }

  try {
    const validated = validateRedeemAlphaInviteInput(payload);
    const supabase = createSupabaseAdmin();
    const ip = ipFromHeaders(request.headers);

    await enforceFixedWindowRateLimit({
      scope: "auth.invite_redeem.ip",
      key: ip,
      limit: 20,
      windowSeconds: 60,
      supabase
    });

    await enforceFixedWindowRateLimit({
      scope: "auth.invite_redeem.email_token",
      key: `${ip}:${validated.email}:${validated.inviteToken}`,
      limit: 5,
      windowSeconds: 15 * 60,
      supabase
    });

    await redeemAlphaInvite({ input: validated, supabase });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof RateLimitExceededError) {
      return inviteErrorResponse(429, error.retryAfterSeconds);
    }

    if (error instanceof AlphaInviteRedemptionError) {
      return inviteErrorResponse(error.status);
    }

    console.error("[auth/sign-up] invite redemption failed:", error instanceof Error ? error.message : error);
    return inviteErrorResponse(500);
  }
}
function inviteErrorResponse(status: number, retryAfterSeconds?: number) {
  const headers = retryAfterSeconds ? { "Retry-After": String(retryAfterSeconds) } : undefined;
  return NextResponse.json({ error: PUBLIC_INVITE_REDEMPTION_ERROR }, { status, headers });
}
