import { createHash } from "node:crypto";
import { normalizeFullEmailBody } from "@/lib/email-body-text";
import { extractEmailAddress } from "./email-routing";
import type { EmailMessageRow } from "./email-service-types";
import type { createSupabaseAdmin } from "./supabase-admin";
import type { InboxMessageListItem } from "@/lib/types";
import { mailStatusFor } from "@/lib/manual-triage-decision";
/** Receiving account and recipient headers differ between copies of the same delivery. */
export function emailDeliveryKey<T extends Pick<EmailMessageRow, "message_id" | "text_body" | "html_body" | "account_id" | "attachment_summaries" | "user_id" | "sender" | "subject">>(row: T) {
  const messageId = row.message_id?.trim().replace(/^<|>$/g, "");
  const body = normalizeFullEmailBody({ textBody: row.text_body, htmlBody: row.html_body }).normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!messageId?.includes("@") || messageId.length > 998 || !body || !row.account_id) return undefined;
  const attachments = Array.isArray(row.attachment_summaries) ? row.attachment_summaries.map(item => ({
    filename: item.filename, contentType: item.contentType ?? item.content_type,
    size: item.sizeBytes ?? item.size_bytes, hash: item.contentSha256 ?? item.content_sha256,
  })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) : [];
  return createHash("sha256").update(JSON.stringify([
    row.user_id, messageId, extractEmailAddress(row.sender).toLowerCase(), row.subject, body, attachments,
  ])).digest("hex");
}
/** Recover the source of older presentation snapshots that only retained a group hash. */
export async function findEmailDeliverySource(userId: string, key: string, subject: string, db: ReturnType<typeof createSupabaseAdmin>) {
  const subjects = ["(No subject)", "（无主题）", "（件名なし）"].includes(subject) ? [subject, ""] : [subject];
  for (const title of subjects) {
    let offset = 0;
    let rows: EmailMessageRow[];
    do {
      const result = await db.from("email_messages")
        .select("id,user_id,account_id,sender,subject,text_body,html_body,message_id,attachment_summaries")
        .eq("user_id", userId).eq("subject", title)
        .order("id", { ascending: true }).range(offset, offset + 99);
      if (result.error) throw new Error("Unable to find the original email.");
      rows = (result.data ?? []) as EmailMessageRow[];
      const source = rows.find(row => row.user_id === userId && row.subject === title && emailDeliveryKey(row) === key);
      if (source) return source.id;
      offset += rows.length;
    } while (rows.length === 100);
  }
  return undefined;
}
/** Include off-page copies, scoped to the authenticated owner and selected mailboxes. */
export async function loadEmailDeliveryCopies(userId: string, rows: EmailMessageRow[], db: ReturnType<typeof createSupabaseAdmin>, accountIds: string[] = []) {
  const identities = rows.flatMap(row => {
    const key = emailDeliveryKey(row);
    return key ? [{ key, header: row.message_id.trim().replace(/^<|>$/g, "") }] : [];
  });
  const keys = new Set(identities.map(identity => identity.key));
  const headers = [...new Set(identities.flatMap(identity => [identity.header, `<${identity.header}>`]))];
  const byKey = new Map<string, NonNullable<InboxMessageListItem["deliveryCopies"]>>();
  const copies: EmailMessageRow[] = [];
  // Keep header filters well below PostgREST URL limits.
  for (let start = 0; start < headers.length; start += 5) {
    const batch = headers.slice(start, start + 5);
    let offset = 0;
    let page: EmailMessageRow[];
    do {
      let query = db.from("email_messages")
        .select("id,user_id,account_id,sender,subject,text_body,html_body,message_id,attachment_summaries,received_at,opened_at,triage_queue,triage_disposition,direction")
        .eq("user_id", userId).in("message_id", batch);
      if (accountIds.length) query = query.in("account_id", accountIds);
      const result = await query.order("id", { ascending: true }).range(offset, offset + 499);
      if (result.error) throw new Error("Unable to load email delivery copies.");
      page = (result.data ?? []) as EmailMessageRow[];
      copies.push(...page);
      offset += page.length;
    } while (page.length === 500);
  }
  const accountKeys = [...new Set(copies.flatMap(copy => copy.account_id ? [copy.account_id] : []))];
  const accounts = new Map<string, string>();
  for (let start = 0; start < accountKeys.length; start += 50) {
    const result = await db.from("email_accounts").select("id,email").eq("user_id", userId).in("id", accountKeys.slice(start, start + 50));
    if (result.error) throw new Error("Unable to load delivery mailbox identities.");
    for (const account of result.data ?? []) accounts.set(account.id, account.email);
  }
  for (const copy of copies) {
    if (copy.user_id !== userId || !copy.account_id || accountIds.length && !accountIds.includes(copy.account_id)) continue;
    if (copy.direction === "outgoing" || copy.triage_disposition === "system_hidden") continue;
    const key = emailDeliveryKey(copy);
    if (!key || !keys.has(key)) continue;
    const group = byKey.get(key) ?? [];
    if (!group.some(item => item.id === copy.id)) group.push({
      id: copy.id, accountId: copy.account_id, accountEmail: accounts.get(copy.account_id),
      isUnread: !copy.opened_at,
      workflowState: mailStatusFor({ disposition: copy.triage_disposition ?? "inbox", queue: copy.triage_queue ?? "fyi" }),
    });
    byKey.set(key, group);
  }
  for (const [key, group] of byKey) {
    if (group.length < 2 || new Set(group.map(copy => copy.accountId)).size !== group.length) byKey.delete(key);
  }
  return byKey;
}
