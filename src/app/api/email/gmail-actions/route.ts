import { requireUnambiguousLegacyAccount, mailAccountError } from "@/lib/server/mail-accounts";
import { NextResponse } from "next/server";
import { applyGmailLabelMutation, applyGmailPermanentDelete, GmailActionReauthRequiredError, GmailActionPermissionError, GmailActionType, GmailMutationTarget } from "@/lib/server/gmail-actions";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const ACTION_TYPES = new Set<GmailActionType>([
  "star",
  "unstar",
  "mark_read",
  "mark_unread",
  "archive",
  "restore",
  "trash",
  "spam",
  "unspam",
  "permanent_delete"
]);
const MAX_TARGETS = 50;
export const POST = withRouteAuth(async (user, request) => {
  await requireUnambiguousLegacyAccount(user.id,"gmail");
  const body = (await request.json()) as {
    actionType?: GmailActionType;
    targets?: Array<{ emailMessageId?: string | null; gmailMessageId?: string }>;
    messageIds?: string[];
  };

  const actionType = body.actionType;
  if (!actionType || !ACTION_TYPES.has(actionType)) {
    return NextResponse.json({ error: "Unsupported action type." }, { status: 400 });
  }

  const supabase = createSupabaseAdmin();
  const targets: GmailMutationTarget[] = [];

  if (Array.isArray(body.targets)) {
    for (const target of body.targets) {
      if (typeof target.gmailMessageId !== "string" || !target.gmailMessageId) continue;
      targets.push({
        emailMessageId: typeof target.emailMessageId === "string" ? target.emailMessageId : null,
        gmailMessageId: target.gmailMessageId
      });
    }
  } else if (Array.isArray(body.messageIds)) {
    const { data: messages, error: queryError } = await supabase
      .from("email_messages")
      .select("id, gmail_message_id")
      .eq("user_id", user.id)
      .in("id", body.messageIds)
      .limit(MAX_TARGETS);
    if (queryError) throw new Error(queryError.message);
    for (const message of messages ?? []) {
      if (!message.gmail_message_id) continue;
      targets.push({
        emailMessageId: message.id,
        gmailMessageId: message.gmail_message_id
      });
    }
  }

  if (targets.length === 0) {
    return NextResponse.json({ error: "No Gmail-backed targets supplied." }, { status: 400 });
  }

  if (targets.length > MAX_TARGETS) {
    return NextResponse.json({ error: `Too many targets. Maximum is ${MAX_TARGETS}.` }, { status: 400 });
  }

  const result = actionType === "permanent_delete"
    ? await applyGmailPermanentDelete(user.id, targets)
    : await applyGmailLabelMutation(user.id, actionType as Exclude<GmailActionType, "permanent_delete">, targets);

  return NextResponse.json(result);
}, {
  mappers: [mailAccountError,
    (error) => error instanceof GmailActionPermissionError || error instanceof GmailActionReauthRequiredError
      ? { status: 403, body: { error: error.message } }
      : undefined
  ],
  fallback: (error) => {
    console.error("[gmail-actions] route failed:", error instanceof Error ? error.message : String(error));
    return NextResponse.json({ error: "Gmail action failed." }, { status: 500 });
  }
});
