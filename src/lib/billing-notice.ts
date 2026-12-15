/**
 * Shared pure detectors for routine credit-card statements, regular available invoices,
 * and scheduled auto-debit notices without payment failure, overdue, or suspension risk.
 */

const billingDisclaimerClause =
  /(?:^|\s)[※*]?\s*[^。\n]*(?:ご利用いただけません|行き違いでお送りする場合がございます|送信専用です|カード解約済みの場合|すでにお支払い済み|既にお支払い済み|すでにお手続き(?:が)?完了)[^。\n]*[。]?|\bnot available if (?:you have )?(?:an )?unpaid\b[^.\n]*\.?|\bif (?:you have (?:an )?unpaid|already paid|you have already paid)\b[^.\n]*\.?/gi;
const routineScheduledBillingHeaderPattern =
  /ご利用明細確定|ご利用代金明細|ご請求金額確定|お支払予定金額のご案内|引落金額のご案内|お引き落とし(?:のご案内|のお知らせ|は\d+月\d+日)|口座振替.{0,20}(?:ご案内|お知らせ)|\b(?:(?:billing|monthly|card|account|[a-z0-9]+) statement (?:is )?(?:ready|available)|your (?:monthly )?(?:bill|invoice|statement) is (?:ready|available)|(?:auto[- ]?pay|automatic payment) (?:is )?scheduled|scheduled (?:auto[- ]?pay|auto[- ]?debit|withdrawal|payment)|review the statement and ensure payment|check the bill and payment account)\b/;
const billingConsequencePattern =
  /\b(?:(?:payment|charge|transaction|debit) (?:has )?(?:failed|declined)|overdue|past due|unpaid|delinquent|suspended?|will be (?:suspended|paused|canceled|cancelled|terminated))\b|カードのご利用を停止|利用停止|引き落としができ|引落しができ|振替ができ|残高不足|支払い.{0,10}失敗|決済.{0,10}(?:失敗|エラー)|未払い|未納|延滞|督促/;
/** Strip only conditional/boilerplate payment disclaimers so genuine ※ suspension warnings remain visible. */
export function stripBillingDisclaimers(text: string): string {
  return text.replace(billingDisclaimerClause, " ");
}
/** True when billing text reports an actual failure, overdue balance, or card/service suspension warning. */
export function hasBillingConsequence(text: string): boolean {
  const normalized = stripBillingDisclaimers(text.replace(/^\uFEFF/, "").normalize("NFKC").toLowerCase());
  return billingConsequencePattern.test(normalized);
}
/** True for routine statements, regular invoices, or scheduled auto-debit reminders with no failure or suspension risk. */
export function isRoutineScheduledBillingText(input: {
  subject?: string | null;
  body?: string | null;
  suggestedAction?: string | null;
}): boolean {
  const subject = (input.subject ?? "").replace(/^\uFEFF/, "").normalize("NFKC").toLowerCase();
  const body = stripBillingDisclaimers((input.body ?? "").normalize("NFKC").toLowerCase());
  const action = (input.suggestedAction ?? "").normalize("NFKC").toLowerCase();
  const header = `${subject} ${body.trim().slice(0, 400)} ${action}`;
  if (!routineScheduledBillingHeaderPattern.test(header)) return false;
  return !hasBillingConsequence(`${subject}\n${input.body ?? ""}\n${action}`);
}
