import { NextRequest, NextResponse } from "next/server";
import type { BulkEmailMessageAction, BulkEmailMessageQuerySelection } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { applyBulkEmailMessageAction } from "@/lib/server/email-commands";
import { parseInboxQueryBody } from "@/lib/inbox-query";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { validSnoozeUntil } from "@/lib/snooze";
export const runtime = "nodejs";
const bulkActions = new Set<BulkEmailMessageAction>([
  "add_category",
  "remove_category",
  "mark_read",
  "mark_unread",
  "move_suggestions",
  "move_important",
  "move_waiting",
  "move_fyi",
  "move_done",
  "mark_spam",
  "delete",
  "flag",
  "unflag",
  "pin",
  "unpin",
  "snooze",
  "unsnooze",
  "mute",
  "unmute"
]);
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json().catch(() => ({}))) as {
    messageIds?: unknown;
    selection?: unknown;
    action?: BulkEmailMessageAction;
    confirmed?: boolean;
    until?: unknown;
    labelId?: unknown;
  };

  if (!payload.action || !bulkActions.has(payload.action)) {
    return NextResponse.json({ error: "Unsupported bulk email action." }, { status: 400 });
  }
  const selection = parseQuerySelection(payload.selection);
  if (payload.selection !== undefined && !selection) {
    return NextResponse.json({ error: "Invalid bulk query selection." }, { status: 400 });
  }
  if (!selection && !Array.isArray(payload.messageIds)) {
    return NextResponse.json({ error: "Bulk actions require messageIds or a query selection." }, { status: 400 });
  }
  if ((payload.action === "mark_spam" || payload.action === "delete") && payload.confirmed !== true) {
    return NextResponse.json({ error: "This bulk action requires confirmation." }, { status: 400 });
  }

  const until = payload.action === "snooze" ? validSnoozeUntil(payload.until) : undefined;
  if (until === null) {
    return NextResponse.json({ error: "Choose a snooze time within the next year." }, { status: 400 });
  }

  const categoryAction = payload.action === "add_category" || payload.action === "remove_category";
  const labelId = categoryAction && typeof payload.labelId === "string" ? payload.labelId.trim() : "";
  if (categoryAction && !labelId) {
    return NextResponse.json({ error: "Choose a category." }, { status: 400 });
  }

  if (selection) {
    if (payload.action !== "mark_read" && payload.action !== "mark_unread") {
      return NextResponse.json({ error: "All-matching selection supports Read and Unread only." }, { status: 400 });
    }
    return NextResponse.json(await applyBulkEmailMessageAction(user.id, { action: payload.action, selection }));
  }
  return NextResponse.json(await applyBulkEmailMessageAction(user.id, {
    action: payload.action,
    messageIds: (payload.messageIds as unknown[]).filter((id): id is string => typeof id === "string"),
    ...(until ? { until } : {}),
    ...(labelId ? { labelId } : {})
  }));
}, { mappers: [emailApiErrorResponse] });
function parseQuerySelection(value: unknown): BulkEmailMessageQuerySelection | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { mode?: unknown; query?: unknown; excludedMessageIds?: unknown };
  if (candidate.mode !== "query" || !Array.isArray(candidate.excludedMessageIds)) return null;
  const query = parseInboxQueryBody(candidate.query);
  if (!query) return null;
  const excludedMessageIds = candidate.excludedMessageIds
    .filter((id): id is string => typeof id === "string")
    .map((id) => id.trim());
  if (excludedMessageIds.length !== candidate.excludedMessageIds.length || excludedMessageIds.length > 1000 || excludedMessageIds.some((id) => !uuidPattern.test(id))) return null;
  return { mode: "query", query, excludedMessageIds: Array.from(new Set(excludedMessageIds)) };
}
