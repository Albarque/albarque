import { EMAIL_BODY_SCAN_LIMIT, stripEmailHtml } from "@/lib/email-card-preview";
import type { EmailForwardingConfirmationSummary, EmailProvider } from "@/lib/types";
import { getResendFromEmail } from "./email-config";
import { createResendClient } from "./resend-inbound";
import { generateVerificationToken } from "./email-routing";
import { createSupabaseAdmin } from "./supabase-admin";
import type { EmailMessageRow, EmailRouteRow } from "./email-service-types";
import { ensureEmailRoute, getConnector, getEmailSettings, summarizeRoute } from "./email-connectors";
export async function rotateForwardingVerification(userId: string) {
  const supabase = createSupabaseAdmin();
  const route = await ensureEmailRoute(userId);
  const nextToken = generateVerificationToken();
  const { data, error } = await supabase
    .from("email_routes")
    .update({
      verification_token: nextToken,
      forwarding_verified: false,
      verified_at: null,
      updated_at: new Date().toISOString()
    })
    .eq("user_id", route.user_id)
    .select("*")
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return summarizeRoute(data as EmailRouteRow);
}
export async function sendForwardingVerificationEmail(userId: string) {
  const supabase = createSupabaseAdmin();
  const gmailConnector = await getConnector(userId, "gmail");
  const outlookConnector = await getConnector(userId, "outlook");
  const active =
    gmailConnector?.status === "configured"
      ? gmailConnector
      : outlookConnector?.status === "configured"
        ? outlookConnector
        : null;
  if (!active || active.status !== "configured") {
    throw new Error("SMTP connector must be configured first.");
  }
  const route = await ensureEmailRoute(userId);
  const subject = "Verify your Albarque email forwarding";
  const text = [
    "Hi!",
    "",
    "Albarque sent this test email to confirm your forwarding setup.",
    "",
    "If you are reading it in Gmail or Outlook, the test email was delivered to your inbox. That does not finish setup yet.",
    "",
    "Albarque will finish verification only after your email provider forwards a copy of this same message to your Albarque address:",
    "",
    route.agent_email,
    "",
    "Return to Albarque and wait for the site to mark forwarding verified. You do not need to copy or enter the token below anywhere.",
    "",
    "Automatic verification token: " + route.verification_token,
    "",
    "Albarque reads this token automatically from the forwarded copy.",
    "",
    "If you did not initiate this, you can ignore this email.",
  ].join("\n");

  const resend = createResendClient();
  const sendPayload = {
    from: getResendFromEmail(),
    to: active.from_email,
    replyTo: active.from_email,
    subject,
    text
  };
  let response = await resend.emails.send(sendPayload);

  if (response.error?.message && /domain is not verified/i.test(response.error.message)) {
    response = await resend.emails.send({
      ...sendPayload,
      from: "Albarque <onboarding@resend.dev>"
    });
  }

  if (response.error || !response.data) {
    throw new Error(response.error?.message ?? "Unable to send forwarding verification email.");
  }

  return {
    sentMessageId: response.data.id,
    settings: await getEmailSettings(userId)
  };
}
export async function getEmailForwardingConfirmation(
  userId: string,
  provider: EmailProvider
): Promise<EmailForwardingConfirmationSummary | null> {
  if (provider !== "gmail") {
    return null;
  }

  const supabase = createSupabaseAdmin();
  const route = await ensureEmailRoute(userId);
  const { data, error } = await supabase
    .from("email_messages")
    .select("id, user_id, route_key, sender, subject, text_body, html_body, received_at")
    .eq("user_id", userId)
    .eq("route_key", route.route_key)
    .order("received_at", { ascending: false })
    .limit(20);

  if (error) {
    throw new Error(error.message);
  }

  for (const row of (data ?? []) as EmailMessageRow[]) {
    const parsed = parseGmailForwardingConfirmation(row);
    if (parsed) {
      return parsed;
    }
  }

  return null;
}
export async function confirmForwardingVerification(token: string) {
  const supabase = createSupabaseAdmin();
  // Resolve user from token by scanning workspace_settings rows.
  const { data, error } = await supabase
    .from("workspace_settings")
    .select("user_id, forwarding_verification_token, forwarding_verified_at")
    .eq("forwarding_verification_token", token)
    .maybeSingle();
  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    return { matched: false as const, userId: null, settings: null };
  }
  const now = new Date().toISOString();
  const { error: updateError } = await supabase
    .from("workspace_settings")
    .update({
      forwarding_verified_at: now,
      forwarding_verification_token: null,
      updated_at: now
    })
    .eq("user_id", data.user_id);
  if (updateError) {
    throw new Error(updateError.message);
  }
  const settings = await getEmailSettings(data.user_id);
  return { matched: true as const, userId: data.user_id, settings };
}
export function parseGmailForwardingConfirmation(
  message: Pick<EmailMessageRow, "sender" | "subject" | "text_body" | "html_body" | "received_at">
): EmailForwardingConfirmationSummary | null {
  // Ignore oversized fields rather than returning a code or link cut in half.
  const subject = confirmationField(message.subject);
  const body = [confirmationField(message.text_body), stripEmailHtml(confirmationField(message.html_body))];
  const searchable = [confirmationField(message.sender), subject, ...body].join("\n");

  if (!isGmailForwardingConfirmation(searchable)) {
    return null;
  }

  const code = extractGmailForwardingCode(searchable);
  const confirmationUrl = extractGmailForwardingUrl(searchable);

  if (!code && !confirmationUrl) {
    return null;
  }

  return {
    provider: "gmail",
    receivedAt: message.received_at,
    subject,
    ...(code ? { code } : {}),
    ...(confirmationUrl ? { confirmationUrl } : {})
  };
}
function isGmailForwardingConfirmation(text: string) {
  const mentionsGmail = /gmail/i.test(text) || /forwarding-noreply@google\.com/i.test(text);
  const mentionsForwardingConfirmation =
    /forwarding confirmation/i.test(text) ||
    /转发确认/.test(text) ||
    (/转发/.test(text) && /确认/.test(text) && /接收邮件/.test(text));

  return mentionsGmail && mentionsForwardingConfirmation;
}
function extractGmailForwardingCode(text: string) {
  const codeMatch =
    text.match(/confirmation code[:\s#-]*([0-9]{6,12})/i) ??
    text.match(/(?:确认码|确认代码|验证码|代码)[:：\s#-]*([0-9]{6,12})/) ??
    text.match(/code[:\s#-]*([0-9]{6,12})/i) ??
    // If another heading appears before the code, let that heading try the
    // suffix. Both headings would otherwise search for the same first digit or #.
    text.match(/Gmail Forwarding Confirmation(?:(?!Gmail Forwarding Confirmation)[^0-9#])*#?([0-9]{6,12})/i);

  return codeMatch?.[1];
}
function extractGmailForwardingUrl(text: string) {
  const urlMatch = text.match(/https:\/\/(?:mail-settings\.google\.com|mail\.google\.com)\/[^\s<>"']+/i);
  const url = urlMatch?.[0];
  if (!url) return undefined;
  let end = url.length;
  while (end > 0 && /[),.;，。；）]/.test(url[end - 1])) end--;
  return url.slice(0, end);
}
function confirmationField(value: string | null | undefined) {
  return value && value.length <= EMAIL_BODY_SCAN_LIMIT ? value : "";
}
