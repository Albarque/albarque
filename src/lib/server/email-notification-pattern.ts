import { latestEmailText } from "@/lib/email-latest-text";
import { normalizeFullEmailBody } from "@/lib/email-body-text";

import { extractEmailAddress } from "./email-routing";
import type { EmailMessageTriageRow } from "./email-triage-types";
export const githubNotificationPattern = "github-pr";
const separator = /\s+[·|—–:]\s+|\s+-\s+|:\s+/;
const protectedContent = /\b(?:fail(?:ed|ure|ures)?|error|warning|urgent|action required|needs attention|must|please|confirm|verify|security alert|deadline|payment|password|reply|respond)\b|要対応|要確認|障害|失敗|警告|請求|需处理|需處理|失败|錯誤/i;
export function notificationGithubNotice(message: EmailMessageTriageRow) { return undefined as {routine:boolean} | undefined; }
function hasBoundedNotificationContent(message: EmailMessageTriageRow) {
  return Buffer.byteLength(message.subject) <= 2048 &&
    Buffer.byteLength(message.text_body ?? "") + Buffer.byteLength(message.html_body ?? "") <= 8192;
}
export function notificationPatternFor(message: EmailMessageTriageRow) {
  if (!hasBoundedNotificationContent(message)) return undefined;
  if (extractEmailAddress(message.sender).toLowerCase() === "notifications@github.com") {
    return notificationGithubNotice(message)?.routine ? githubNotificationPattern : undefined;
  }
  const prefix = message.subject.trim().split(separator, 1)[0];
  if (!prefix || prefix.length < 10 || prefix.length > 90 || !/\p{L}/u.test(prefix)) return undefined;
  return matchesNotificationPattern(message, prefix.toLowerCase()) ? prefix : undefined;
}
export function matchesNotificationPattern(message: EmailMessageTriageRow, pattern: string) {
  if (!message.account_id || message.direction === "outgoing" ||
      message.dmarc_result === "fail" || !hasBoundedNotificationContent(message)) return false;
  if (pattern === githubNotificationPattern) return Boolean(notificationGithubNotice(message)?.routine);
  if (/^(?:re|fw|fwd):/i.test(message.subject) ||
      (Array.isArray(message.attachment_summaries) && message.attachment_summaries.length > 0)) return false;
  const prefix = message.subject.trim().split(separator, 1)[0]?.toLowerCase();
  if (prefix !== pattern.toLowerCase()) return false;
  const body = latestEmailText(normalizeFullEmailBody({ textBody: message.text_body, htmlBody: message.html_body }));
  if (!body || protectedContent.test(message.subject + "\n" + body)) return false;
  const event = { from: message.sender, subject: message.subject, text: body };
  // Automatic suppression is unavailable without review of the message.
  return false;
}
