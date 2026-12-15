import { createSupabaseAdmin } from "./supabase-admin";
import { desktopNotifier } from "./updates-notifications";
import type { StoredMailAccount } from "./mail-accounts";
type Db = ReturnType<typeof createSupabaseAdmin>;
/** A message the sync just stored from the provider's Inbox. */
export type ArrivedMail = { messageId: string; receivedAt?: string };
/** Older mail is catch-up (a first import, a long sleep), not news. */
const NEW_MAIL_WINDOW_MS = 30 * 60_000;
const COPY = {
  en: { many: (count: number, email: string) => `${count} new messages in ${email}` },
  zh: { many: (count: number, email: string) => `${email} 有 ${count} 封新邮件` },
  ja: { many: (count: number, email: string) => `${email} に ${count} 件の新着メール` },
} as const;
function language(locale: string | null | undefined): keyof typeof COPY {
  const value = (locale ?? "").toLowerCase();
  return value.startsWith("zh") ? "zh" : value.startsWith("ja") ? "ja" : "en";
}
/** The sender's name when the From header has one, else the address. */
export function senderLabel(sender: string) {
  const match = /^\s*"?([^"<]*?)"?\s*<[^>]+>\s*$/.exec(sender);
  return (match?.[1] || sender).trim() || sender;
}
/**
 * A desktop notification for new mail, with or without AI. Only incoming mail that is still in the
 * Inbox (not muted, not sent to Spam or archived by a rule) and that arrived recently counts.
 * One message names its sender and subject; several are summed up in one notification.
 */
export async function notifyNewMail(
  userId: string,
  account: Pick<StoredMailAccount, "id" | "email"> & { notify_new_mail?: boolean | null },
  arrived: ArrivedMail[],
  db: Db = createSupabaseAdmin(),
  now = Date.now(),
) {
  const notify = desktopNotifier();
  if (!notify || account.notify_new_mail === false) return { notified: 0 };
  const recent = arrived.filter((mail) => mail.receivedAt && now - Date.parse(mail.receivedAt) <= NEW_MAIL_WINDOW_MS);
  if (!recent.length) return { notified: 0 };
  const { data, error } = await db.from("email_messages")
    .select("id,sender,subject,received_at")
    .eq("user_id", userId)
    .in("id", recent.map((mail) => mail.messageId))
    .eq("direction", "incoming")
    .eq("triage_disposition", "inbox")
    .is("user_muted_at", null)
    .is("opened_at", null)
    .order("received_at", { ascending: false });
  if (error) throw new Error("Unable to load new mail.");
  const rows = (data ?? []) as Array<{ id: string; sender: string; subject: string }>;
  if (!rows.length) return { notified: 0 };
  if (rows.length === 1) {
    const [mail] = rows;
    notify({ title: senderLabel(mail.sender), body: mail.subject || "(no subject)", url: `/inbox?message=${encodeURIComponent(mail.id)}` });
  } else {
    const settings = await db.from("manager_proactive_settings").select("locale").eq("user_id", userId).maybeSingle();
    const copy = COPY[language((settings.data as { locale?: string } | null)?.locale)];
    notify({ title: "Albarque", body: copy.many(rows.length, account.email), url: "/inbox" });
  }
  return { notified: rows.length };
}
