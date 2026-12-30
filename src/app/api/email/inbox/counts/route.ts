import { NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getInboxUnreadCounts, getSpecialMailboxCounts } from "@/lib/server/email-inbox-projection";
import { getInboxCountBundle } from "@/lib/server/email-inbox-counts";
import { inboxCountFilters, inboxQueryFilters, parseInboxQueryParams } from "@/lib/inbox-query";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request) => {
  const startedAt = performance.now();
  const search = request.nextUrl.searchParams;
  let payload: unknown;
  if (search.get("bundle") === "true") {
    const parsed = parseInboxQueryParams(search);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    payload = parsed.query.snoozed || parsed.query.muted
      ? await getSpecialMailboxCounts(user.id, inboxQueryFilters(parsed.query))
      : await getInboxCountBundle(user.id, inboxCountFilters(parsed.query));
  } else {
    payload = { unreadCounts: await getInboxUnreadCounts(user.id) };
  }
  return NextResponse.json(payload, {
    headers: { "Server-Timing": `inbox-counts;dur=${(performance.now() - startedAt).toFixed(1)}` },
  });
}, { mappers: [emailApiErrorResponse] });
