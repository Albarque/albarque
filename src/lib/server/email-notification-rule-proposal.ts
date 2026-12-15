import type { NotificationRuleProposal } from "@/lib/email-types";
import { extractEmailAddress } from "./email-routing";
import { githubNotificationPattern, matchesNotificationPattern, notificationPatternFor } from "./email-notification-pattern";
import { listEmailTriageRuleSets } from "./email-triage-rules";
import type { EmailMessageTriageRow, SupabaseLike } from "./email-triage-types";
export async function readNotificationRuleProposal(
  message: EmailMessageTriageRow,
  db: SupabaseLike,
): Promise<NotificationRuleProposal | undefined> {
  if (!message.account_id || message.direction === "outgoing" ||
      message.triage_disposition !== "inbox") return;
  const pattern = notificationPatternFor(message);
  if (!pattern) return;
  const github = pattern === githubNotificationPattern;
  if (!github && message.triage_queue !== "fyi") return;
  const sender = extractEmailAddress(message.sender).toLowerCase();
  if (!sender || Date.now() - Date.parse(message.received_at) > 24 * 60 * 60 * 1000) return;

  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db.from("email_notification_rule_samples")
    .select("id,account_id,sender,subject,text_body,html_body,direction,received_at,dmarc_result,attachment_summaries,triage_queue,triage_disposition")
    .eq("user_id", message.user_id)
    .eq("account_id", message.account_id)
    .eq("normalized_from_email", sender)
    .eq("direction", "incoming")
    .gte("received_at", cutoff)
    .order("received_at", { ascending: false })
    .limit(30);
  if (error) return;
  const rows = (data ?? []) as EmailMessageTriageRow[];
  const matches: EmailMessageTriageRow[] = [];
  let excluded: EmailMessageTriageRow | undefined;
  for (const row of rows) {
    if (matchesNotificationPattern(row, pattern)) matches.push(row);
    else excluded ??= row;
  }
  if (!matches.some(row => row.id === message.id) || matches.length < 5 ||
      (!github && matches.some(row => row.triage_queue !== "fyi" || row.triage_disposition !== "inbox"))) return;

  const [rules, account] = await Promise.all([
    listEmailTriageRuleSets(message.user_id, db),
    db.from("email_accounts").select("email")
      .eq("user_id", message.user_id).eq("id", message.account_id).maybeSingle(),
  ]);
  if (!account.data?.email) return;
  const groups: NotificationRuleProposal["groups"] = [{ conditions: [
    { matchType: "account", matchValue: message.account_id },
    { matchType: "exact_sender", matchValue: sender },
    { matchType: "notification_pattern", matchValue: pattern.toLowerCase() },
  ] }];
  if (rules.some(rule => rule.groups.some(group =>
    groups[0].conditions.every(condition => group.conditions.some(saved =>
      !saved.negated && saved.matchType === condition.matchType && saved.matchValue === condition.matchValue
    ))
  ))) return;
  return {
    mailbox: account.data.email,
    sender,
    pattern,
    groups,
    matches: matches.map(row => ({ id: row.id, subject: row.subject, receivedAt: row.received_at })),
    ...(excluded ? { excluded: { id: excluded.id, subject: excluded.subject } } : {}),
  };
}
