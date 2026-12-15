import type { MailAccount } from "./email-accounts";
export function resolveNewMailSender(
  selectedAccountIds: string[], primaryAccountId: string | null | undefined, accounts: MailAccount[],
): { accountId: string; reason: "current" | "primary" | "missing" | "unavailable" } {
  const ids = [...new Set(selectedAccountIds)];
  const target = ids.length === 1 ? ids[0] : primaryAccountId;
  if (!target) return { accountId: "", reason: "missing" };
  const account = accounts.find(item => item.id === target);
  if (!account || account.status !== "connected" || account.enabled === false) return { accountId: "", reason: "unavailable" };
  return { accountId: account.id, reason: ids.length === 1 ? "current" : "primary" };
}
