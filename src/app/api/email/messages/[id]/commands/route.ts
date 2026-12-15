import { NextRequest, NextResponse } from "next/server";
import type { EmailMessageCommand } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { applyEmailMessageCommand } from "@/lib/server/email-commands";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { validSnoozeUntil } from "@/lib/snooze";
export const runtime = "nodejs";
const commands = new Set<EmailMessageCommand>([
  "archive",
  "restore",
  "mark_fyi",
  "mark_important",
  "mark_suggestions",
  "mark_waiting",
  "mark_spam",
  "mark_trash",
  "not_spam",
  "flag",
  "unflag",
  "pin",
  "unpin",
  "snooze",
  "unsnooze",
  "mute",
  "unmute"
]);
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const payload = (await request.json().catch(() => ({}))) as {
    command?: EmailMessageCommand;
    expectedUpdatedAt?: string;
    expectedConversationHeadId?: string;
    conversation?: boolean;
    until?: unknown;
  };

  if (!payload.command || !commands.has(payload.command)) {
    return NextResponse.json({ error: "Unsupported email command." }, { status: 400 });
  }
  const until = payload.command === "snooze" ? validSnoozeUntil(payload.until) : undefined;
  if (until === null) {
    return NextResponse.json({ error: "Choose a snooze time within the next year." }, { status: 400 });
  }

  return NextResponse.json({
    message: await applyEmailMessageCommand(user.id, id, {
      command: payload.command,
      ...(until ? { until } : {}),
      ...(payload.conversation === true ? { conversation: true } : {}),
      expectedConversationHeadId: typeof payload.expectedConversationHeadId === "string" ? payload.expectedConversationHeadId : undefined,
      expectedUpdatedAt: typeof payload.expectedUpdatedAt === "string" ? payload.expectedUpdatedAt : undefined
    })
  });
}, { mappers: [emailApiErrorResponse] });
