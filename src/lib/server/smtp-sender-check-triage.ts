import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { normalizeFullEmailBody } from "@/lib/email-body-text";
import { smtpSenderCheckPendingReason, smtpSenderCheckSubject } from "@/lib/smtp-sender-check";
import { extractEmailAddress } from "./email-routing";
import { writeEmailTriage } from "./email-triage-settlement";
import type { EmailTriageClassification, SupabaseLike } from "./email-triage-types";
const body = "Your outgoing server accepted this sender check if you receive this message.";
const pendingPatch = { queue: "review", priority: "medium", disposition: "inbox", reason: smtpSenderCheckPendingReason } as const;
export const smtpSenderCheckTriage: EmailTriageClassification = {
  ...pendingPatch, flags: [], source: "system", labelSlugs: [],
  summary: smtpSenderCheckSubject, suggestedAction: smtpSenderCheckPendingReason,
};
function signature(key: string, userId: string, sender: string, nonce: string) {
  return createHmac("sha256", key).update(JSON.stringify(["smtp-sender-check-v1", userId, sender.toLowerCase(), nonce]))
    .digest().subarray(0, 16).toString("base64url");
}
export function smtpSenderCheckText(userId: string, sender: string, key = process.env.ALBARQUE_ENCRYPTION_KEY) {
  if (!key?.trim()) throw new Error("SMTP sender check signing is unavailable.");
  const nonce = randomBytes(12).toString("base64url");
  return `${body}\n\nAlbarque check reference: ${nonce}.${signature(key.trim(), userId, sender, nonce)}`;
}
type CheckMessage = {
  sender: string;
  subject: string;
  textBody?: string | null;
  htmlBody?: string | null;
  recipients: string[];
  direction?: string | null;
  gmailLabels?: readonly string[] | null;
};
export function smtpSenderCheckKind(userId: string, message: CheckMessage, key = process.env.ALBARQUE_ENCRYPTION_KEY) {
  if (message.subject !== smtpSenderCheckSubject) return undefined;
  const sender = extractEmailAddress(message.sender).toLowerCase();
  if (!sender || !message.recipients.some(recipient => extractEmailAddress(recipient).toLowerCase() === sender)) return undefined;
  if (message.gmailLabels?.some(label => label === "SPAM" || label === "TRASH")) return undefined;
  const text = normalizeFullEmailBody({ textBody: message.textBody, htmlBody: message.htmlBody })
    .replace(/\s+/g, " ").trim();
  if (text === body && message.direction === "outgoing" &&
      message.gmailLabels?.includes("SENT") && message.gmailLabels.includes("INBOX")) return "legacy";
  if (!text.startsWith(body + " Albarque check reference: ") || !key?.trim()) return undefined;
  const match = /^([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22})$/.exec(text.slice(body.length + " Albarque check reference: ".length));
  if (!match) return undefined;
  return timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(key.trim(), userId, sender, match[1]))) ? "signed" : undefined;
}
async function verifiedSenderAddresses(userId: string, senders: string[], db: SupabaseLike) {
  const { data, error } = await db.from("email_sending_identities").select("email")
    .eq("user_id", userId).in("email", senders).not("ownership_verified_at", "is", null);
  if (error) throw new Error("Could not look up SMTP sender check identities.");
  return new Set((data ?? []).map((row: { email: string }) => row.email.toLowerCase()));
}
export async function isSmtpSenderCheck(userId: string, message: CheckMessage, db: SupabaseLike) {
  const kind = smtpSenderCheckKind(userId, message);
  if (kind !== "legacy") return kind === "signed";
  const sender = extractEmailAddress(message.sender).toLowerCase();
  return (await verifiedSenderAddresses(userId, [sender], db)).has(sender);
}
type StoredCheck = {
  id: string; sender: string; subject: string; recipients: string[]; text_body: string | null; html_body: string | null;
  direction: string | null; gmail_labels: string[] | null; triage_disposition: string;
  triage_reason: string; triage_source: string; triage_user_locked_fields: string[]; triage_updated_at: string | null;
  matched_rule_id: string | null; matched_organization_rule_id: string | null;
};
/** Catch recent checks imported by a worker from an earlier web release. Respect explicit mail choices. */
export async function reconcileRecentSmtpSenderChecks(userId: string, db: SupabaseLike) {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db.from("email_messages")
    .select("id,sender,subject,recipients,text_body,html_body,direction,gmail_labels,triage_disposition,triage_reason,triage_source,triage_user_locked_fields,triage_updated_at,matched_rule_id,matched_organization_rule_id")
    .eq("user_id", userId).eq("subject", smtpSenderCheckSubject)
    .gte("received_at", since).in("triage_disposition", ["inbox", "archived"])
    .neq("triage_reason", smtpSenderCheckPendingReason)
    .order("received_at", { ascending: false }).limit(40);
  if (error) throw new Error("Could not list recent SMTP sender checks.");
  const candidates = ((data ?? []) as StoredCheck[]).flatMap(row => {
    if (row.triage_source === "user" || row.matched_rule_id || row.matched_organization_rule_id ||
        row.triage_user_locked_fields?.some(field => ["queue", "disposition", "priority"].includes(field))) return [];
    if (row.triage_disposition === "archived" && !row.triage_reason.startsWith("Automatic conversation: resolved")) return [];
    const kind = smtpSenderCheckKind(userId, { ...row, textBody: row.text_body, htmlBody: row.html_body, gmailLabels: row.gmail_labels });
    return kind ? [{ row, kind, sender: extractEmailAddress(row.sender).toLowerCase() }] : [];
  });
  const legacy = [...new Set(candidates.filter(({ kind }) => kind === "legacy").map(({ sender }) => sender))];
  const verified = legacy.length ? await verifiedSenderAddresses(userId, legacy, db) : new Set<string>();
  await Promise.all(candidates.filter(({ kind, sender }) => kind === "signed" || verified.has(sender)).map(async ({ row }) => {
    try {
      await writeEmailTriage(userId, row.id, { ...pendingPatch, expectedUpdatedAt: row.triage_updated_at ?? undefined }, "system", db);
    } catch (error) {
      // A concurrent confirmation must win over the reconciliation.
      if (!(error instanceof Error) || error.name !== "EmailTriageConflictError") throw error;
    }
  }));
}
