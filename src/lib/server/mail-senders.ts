import { runWithConcurrency } from "./job-queue";
import type { MailSender, MailSenderGroup } from "@/lib/email-senders";
import { listMailAccounts, loadMailAccount, mailAccessToken, MailAccountError, type StoredMailAccount } from "./mail-accounts";
const validEmail = (value: unknown): value is string => typeof value === "string" && /^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(value);
export function primaryMailSender(email: string): MailSender {
  return { email, displayName: "", isPrimary: true, isDefault: false, verified: true };
}
// Request only presentation metadata: never return SMTP credentials or signatures.
export async function gmailMailSenders(account: StoredMailAccount): Promise<MailSender[]> {
  const token = await mailAccessToken(account);
  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs?fields=sendAs(sendAsEmail,displayName,isPrimary,isDefault,verificationStatus)", {
    headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store",
  });
  if (!response.ok) throw new MailAccountError("Unable to load Gmail senders. Reconnect Gmail if access has expired.", response.status === 401 || response.status === 403 ? 401 : 503);
  const payload = await response.json() as { sendAs?: Array<{ sendAsEmail?: unknown; displayName?: unknown; isPrimary?: boolean; isDefault?: boolean; verificationStatus?: string }> };
  if (!Array.isArray(payload.sendAs) || !payload.sendAs.some(sender => sender.isPrimary && typeof sender.sendAsEmail === "string" && sender.sendAsEmail.toLowerCase() === account.email.toLowerCase())) {
    throw new MailAccountError("Gmail sender identity could not be verified.", 409);
  }
  const seen = new Set<string>();
  return payload.sendAs.flatMap(sender => {
    if (!validEmail(sender.sendAsEmail)) return [];
    const email = sender.sendAsEmail.toLowerCase();
    if (seen.has(email)) return [];
    seen.add(email);
    return [{ email, displayName: typeof sender.displayName === "string" ? sender.displayName.replace(/[\r\n]/g, " ").slice(0, 200) : "",
      isPrimary: sender.isPrimary === true, isDefault: sender.isDefault === true,
      verified: sender.isPrimary === true || sender.verificationStatus === "accepted" }];
  });
}
export async function listMailSenderGroups(userId: string): Promise<MailSenderGroup[]> {
  // A read-only Outlook account offers no From address.
  const accounts = (await listMailAccounts(userId)).filter(account => account.status === "connected" && account.enabled !== false && account.capabilities?.send !== false);
  // Bound provider concurrency independently of the number of connected accounts.
  const results = await runWithConcurrency(accounts, 3, async (account) => {
    const group: MailSenderGroup = { accountId: account.id, accountEmail: account.email, senders: [primaryMailSender(account.email)] };
    if (account.provider === "gmail" && account.transport === "gmail_api") {
      try { group.senders = await gmailMailSenders(await loadMailAccount(userId, account.id)); }
      catch (error) { group.error = error instanceof MailAccountError && error.status === 401 ? "reconnect" : "unavailable"; }
    }
    if (account.provider === "gmail" && account.transport !== "gmail_api") group.error = "reconnect";
    return group;
  });
  const groups = results.map(result => { if (result instanceof Error) throw result; return result; });
  if (process.env.ALBARQUE_INDEPENDENT_SMTP !== "true") return groups;
  const { smtpSettings } = await import("./independent-smtp");
  const { mergeSmtpSenderOptions } = await import("@/lib/smtp-sender-options");
  const { identities, profiles } = await smtpSettings(userId);
  for (const group of groups) group.senders = mergeSmtpSenderOptions(group.accountId, group.senders, identities, profiles);
  const standalone = mergeSmtpSenderOptions(null, [], identities, profiles);
  if (standalone.length) groups.push({accountId:"",accountEmail:"Independent SMTP",senders:standalone});
  return groups;
}
/** Validate against the bound account again at send time, including queued sends. */
export async function requireMailSender(account: StoredMailAccount, requested: unknown): Promise<string> {
  if (account.status !== "connected" || account.enabled === false) throw new MailAccountError("Connect and enable this sending account.", 409);
  if (!validEmail(requested)) throw new MailAccountError("Choose a valid From address.", 400);
  const email = requested.toLowerCase();
  if (email === account.email.toLowerCase()) return account.email;
  if (account.provider !== "gmail" || account.transport !== "gmail_api") throw new MailAccountError("This From address is not available for the sending account.", 409);
  const sender = (await gmailMailSenders(account)).find(item => item.email === email && item.verified);
  if (!sender) throw new MailAccountError("This Gmail alias is unavailable or not verified. Refresh senders and choose another From address.", 409);
  return sender.email;
}
