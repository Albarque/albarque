import type { PendingEmailDraft } from "./types";
export type DraftRecipientUpdate = {
  toEmails: string[];
  ccEmails: string[];
  bccEmails: string[];
  replyMode: NonNullable<PendingEmailDraft["replyMode"]>;
  expectedUpdatedAt?: string;
  suggestedReply?: string;
};
/** Reject invalid input rather than silently removing intended recipients. */
export function validateRecipientAddresses(values: unknown, label: string): string[] {
  if (!Array.isArray(values) || values.some(value => typeof value !== "string")) {
    throw new Error(`${label} must be a list of email addresses.`);
  }
  const seen = new Set<string>();
  return values.flatMap((value: string) => {
    if (/[\r\n]/u.test(value)) throw new Error(`Invalid ${label} email address.`);
    const raw = value.trim();
    const match = raw.match(/^(.*?)\s*<([^<>]+)>$/u);
    const email = (match?.[2] ?? raw).trim().toLowerCase();
    if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/u.test(email)) {
      throw new Error(`Invalid ${label} email address: ${raw}`);
    }
    if (seen.has(email)) return [];
    seen.add(email);
    return [email];
  });
}
