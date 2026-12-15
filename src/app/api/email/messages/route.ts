import { NextRequest, NextResponse } from "next/server";
import type { InboxRecommendedAction } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { listInboxMessagesWithTiming, listRoutedEmailMessages } from "@/lib/server/email-inbox-projection";
import { authApiErrorResponse, requireAuthenticatedUser } from "@/lib/server/supabase-server";
import { withEtag } from "@/lib/server/conditional-response";
import { inboxAccountIds, inboxAccountScope, inboxQueryFilters, parseInboxQueryParams } from "@/lib/inbox-query";
export const runtime = "nodejs";
// Auth: checks the caller with requireAuthenticatedUser.
// nosemgrep: albarque-api-route-without-route-auth
export async function GET(request: NextRequest) {
  const totalStartedAt = performance.now();
  try {
    const authStartedAt = performance.now();
    const user = await requireAuthenticatedUser();
    const authDuration = performance.now() - authStartedAt;
    const search = request.nextUrl.searchParams;
    const parsed = parseInboxQueryParams(search);
    if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
    const { query } = parsed;
    const filters = inboxQueryFilters(query);
    const workQueueParam = search.get("work_queue");
    const workQueue = workQueueParam === "active" || workQueueParam === "deferred" || workQueueParam === "done"
      ? workQueueParam
      : undefined;
    const inboxRequest = search.get("inbox") === "true" || search.has("workflow") || search.has("view");
    if (inboxRequest) {
      const inboxStartedAt = performance.now();
      const inboxResult = await listInboxMessagesWithTiming(user.id, {
        ...filters,
        sort: query.sort,
        action: parseInboxAction(search.get("action")),
        cursor: search.get("cursor") ?? undefined,
        includeCounts: search.get("includeCounts") === "false" ? false : undefined,
        ...(search.get("includeMarkerPresence") === "false" ? { includeMarkerPresence: false } : {}),
        limit: parseInboxLimit(search.get("limit")),
        workQueue
      });
      return withEtag(request, timedJson(inboxResult.payload, authDuration, performance.now() - inboxStartedAt, performance.now() - totalStartedAt, inboxResult.timing));
    }

    const inboxStartedAt = performance.now();
    const payload = {
      messages: await listRoutedEmailMessages(user.id, {
        ...inboxAccountScope(inboxAccountIds(query)),
        queue: search.get("queue") ?? undefined,
        priority: filters.priority,
        disposition: search.get("disposition") ?? undefined,
        label: filters.label,
        flag: filters.flag,
        focus: search.get("focus") === "true",
        workQueue
      })
    };
    return withEtag(request, timedJson(payload, authDuration, performance.now() - inboxStartedAt, performance.now() - totalStartedAt));
  } catch (error) {
    const authResponse = authApiErrorResponse(error);
    if (authResponse) return NextResponse.json(authResponse.body, { status: authResponse.status });
    const response = emailApiErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}
function timedJson(
  payload: unknown, authDuration: number, inboxDuration: number, totalDuration: number,
  timing?: { query: number; hydration: number; counts: number }
) {
  const response = NextResponse.json(payload);
  const duration = (value: number) => Math.max(0, Math.round(value * 10) / 10);
  const inboxBreakdown = timing
    ? `, inbox-query;dur=${duration(timing.query)}, inbox-hydration;dur=${duration(timing.hydration)}, inbox-counts;dur=${duration(timing.counts)}`
    : "";
  response.headers.set(
    "Server-Timing",
    `auth;dur=${duration(authDuration)}${inboxBreakdown}, inbox;dur=${duration(inboxDuration)}, total;dur=${duration(totalDuration)}`
  );
  return response;
}
function parseInboxAction(value: string | null): InboxRecommendedAction | "all" | undefined {
  return value === "reply" || value === "create_work" || value === "review" || value === "none" || value === "all"
    ? value
    : undefined;
}
function parseInboxLimit(value: string | null) {
  if (!value) return undefined;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}
