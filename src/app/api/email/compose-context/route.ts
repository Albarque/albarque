import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getEmailComposeContext } from "@/lib/server/email-drafts";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError } from "@/lib/server/mail-accounts";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request: NextRequest) => {
  const query = request.nextUrl.searchParams.get("q") ?? undefined;
  const emails = request.nextUrl.searchParams.getAll("email").slice(0, 24);
  const accountId = request.nextUrl.searchParams.get("accountId") ?? undefined;
  const lookup = request.nextUrl.searchParams.get("recipients");
  const recipientLookup = lookup === "prefetch" || lookup === "search" ? lookup : undefined;
  const signatureOnly = request.nextUrl.searchParams.get("signatureOnly") === "1";
  return NextResponse.json(await getEmailComposeContext({ userId: user.id, query, emails, accountId, recipientLookup, signatureOnly }));
}, { mappers: [emailApiErrorResponse, mailAccountError] });
