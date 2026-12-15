import type { MailingListMetadata } from "@/lib/mailing-lists";
import { createSupabaseAdmin } from "./supabase-admin";
type Source = { account_id: string; list_key: string; sender: string; list_id: string | null; metadata?: { unsubscribe?: string | null } };
type Attempt = { id: string; account_id: string; list_key: string; status: string; created_at: string; confirmed_at: string | null; sender_confirmed_at: string | null };
export type ConfirmationMessage = {
  id: string; sender: string; recipients: string[]; subject: string; text_body: string;
  received_at: string; mailing_list_metadata: MailingListMetadata | null;
};
const address = (value: string) => (/<([^<>]+)>\s*$/.exec(value)?.[1] ?? value).trim().toLowerCase();
const subjectPattern = /unsubscrib|subscription.{0,20}(?:cancel|remov)|配信停止|購読解除|退订|退訂|取消订阅|取消訂閱/i;
const completed = /\byou (?:have been|are now|are) (?:successfully )?unsubscribed\b|\byour (?:email )?(?:address|subscription) has been (?:removed|cancelled|canceled)\b|\bunsubscrib(?:e|ing|ed) (?:was |is )?(?:successful|complete[ds]?)\b|(?:配信停止|購読解除)(?:の手続き)?(?:が|は)?(?:正常に)?完了|(?:已成功退订|已退订|已取消订阅|退订成功|退訂成功|已取消訂閱)/i;
const uncertain = /\b(?:not|never|unable|cannot|couldn.t|failed|pending|processing|requested|if|unless)\b|\b(?:click|confirm|verify).{0,60}(?:unsubscrib|remov|cancel)|\b(?:unsubscrib|remov|cancel).{0,60}(?:click|confirm your|verify|within|business days)|(?:未完了|できません|受付|確認してください|クリック|尚未|未能|失败|失敗|处理中|请点击|請點擊|如果)/i;
// Require completion in the message itself, never in a quoted conversation.
export function isExplicitUnsubscribeConfirmation(message: ConfirmationMessage, accountEmail: string) {
  if (!subjectPattern.test(message.subject) || /^\s*(?:re|fw|fwd|返信|転送)\s*[:：]/i.test(message.subject)) return false;
  const text = message.text_body.slice(0, 4000);
  if (!text.trim() || /(?:^|\n)\s*>|forwarded message|original message|転送メッセージ/i.test(text)) return false;
  if (uncertain.test(message.subject + "\n" + text) || !completed.test(text)) return false;
  if (!message.recipients.some(recipient => address(recipient) === address(accountEmail))) return false;
  const domain = address(message.sender).split("@")[1];
  const authentication = message.mailing_list_metadata?.authentication ?? "";
  if (!domain || !/^mx\.google\.com\s*;/i.test(authentication)) return false;
  // Caller restricts this to original Gmail API imports. IMAP headers aren't proof.
  return [...authentication.matchAll(/(?:^|;)\s*dmarc=pass\b([^;]*)/gi)].some(match =>
    /\bheader\.from=([^\s;]+)/i.exec(match[1])?.[1].toLowerCase() === domain);
}
export function matchingConfirmationSource(message: ConfirmationMessage, sources: Source[]) {
  // Confirmation text can itself create a heuristic sender-only discovery row.
  // Such a row is not evidence of another list; require actual list headers.
  const sameSender = sources.filter(source => address(source.sender) === address(message.sender) &&
    (source.list_id || source.metadata?.unsubscribe));
  const listId = message.mailing_list_metadata?.listId?.toLowerCase();
  const matches = listId ? sameSender.filter(source => source.list_id?.toLowerCase() === listId) : sameSender;
  // A sender can operate several lists. Domain similarity alone is never enough.
  return matches.length === 1 ? matches[0] : undefined;
}
/** Reconcile synced mail on list load/refresh; never send mail or fetch links. */
export async function reconcileMailingListConfirmations(
  userId: string,
  accounts: Array<{ id: string; email: string; transport: string; status: string; enabled?: boolean }>,
  sources: Source[], attempts: Attempt[],
) {
  const db = createSupabaseAdmin();
  for (const account of accounts) {
    if (account.transport !== "gmail_api" || account.status !== "connected" || account.enabled === false) continue;
    const pending = attempts.filter(attempt => attempt.account_id === account.id &&
      ["request_sent", "unknown"].includes(attempt.status) && !attempt.confirmed_at && !attempt.sender_confirmed_at &&
      Number.isFinite(Date.parse(attempt.created_at)));
    if (!pending.length) continue;
    const since = new Date(Math.min(...pending.map(attempt => Date.parse(attempt.created_at)))).toISOString();
    const accountSources = sources.filter(source => source.account_id === account.id);
    // Bound work to 1,000 confirmation-like messages per account, newest first.
    for (let offset = 0; offset < 1000; offset += 100) {
      const { data, error } = await db.from("email_messages")
        .select("id,sender,recipients,subject,text_body,received_at,mailing_list_metadata")
        .eq("user_id", userId).eq("account_id", account.id).eq("direction", "incoming")
        .eq("provider", "gmail").not("gmail_message_id", "is", null)
        .not("triage_disposition", "in", "(spam,trash)").gte("received_at", since)
        .or("subject.ilike.%unsubscrib%,subject.ilike.%subscription%,subject.ilike.%配信停止%,subject.ilike.%購読解除%,subject.ilike.%退订%,subject.ilike.%退訂%,subject.ilike.%取消订阅%,subject.ilike.%取消訂閱%")
        .order("received_at", { ascending: false }).order("id").range(offset, offset + 99);
      if (error) throw new Error("Unable to check unsubscribe confirmations.");
      for (const message of (data ?? []) as ConfirmationMessage[]) {
        if (!isExplicitUnsubscribeConfirmation(message, account.email)) continue;
        const source = matchingConfirmationSource(message, accountSources);
        if (!source) continue;
        const attempt = pending.find(item => item.list_key === source.list_key && !item.confirmed_at &&
          Date.parse(message.received_at) > Date.parse(item.created_at));
        if (!attempt) continue;
        const { data: saved, error: saveError } = await db.from("email_mailing_list_attempts")
          .update({ confirmed_at: message.received_at, updated_at: new Date().toISOString() })
          .eq("user_id", userId).eq("account_id", account.id).eq("list_key", source.list_key).eq("id", attempt.id)
          .in("status", ["request_sent", "unknown"]).is("confirmed_at", null).is("sender_confirmed_at", null)
          .select("id").maybeSingle();
        if (saveError) throw new Error("Unable to save unsubscribe confirmation.");
        if (saved) attempt.confirmed_at = message.received_at;
      }
      if (!data || data.length < 100 || pending.every(attempt => attempt.confirmed_at)) break;
    }
  }
}
