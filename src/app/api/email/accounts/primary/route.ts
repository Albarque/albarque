import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError, MailAccountError, requireMailAccounts } from "@/lib/server/mail-accounts";
import { setPrimaryMailAccountId } from "@/lib/server/mail-account-defaults";
export const runtime = "nodejs";
export const PATCH = withRouteAuth(async (user, request) => {
  requireMailAccounts();
  const body = await request.json().catch(() => null);
  if (typeof body?.accountId !== "string" || !/^[0-9a-f-]{36}$/i.test(body.accountId)) {
    throw new MailAccountError("Choose a valid primary email account.");
  }
  const primaryAccountId = await setPrimaryMailAccountId(user.id, body.accountId);
  return NextResponse.json({ primaryAccountId });
}, { mappers: [mailAccountError], fallback: { message: "Unable to save the primary email account." } });
