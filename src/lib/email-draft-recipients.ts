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
/** What a caller can tell a host's send about the draft it hands over. */
export type DraftSendContext = {
  /** The draft exactly as the caller's own save just returned it. */
  savedDraft?: PendingEmailDraft;
};
const savedDraftPatchKeys = new Set(["suggestedReply", "expectedUpdatedAt", "toEmails", "ccEmails", "bccEmails", "replyMode", "smtpIdentityId"]);
/**
 * Whether `saved` already holds everything a save of `patch` would write, at the version the
 * patch expects, so saving it again before the send would change nothing the send reads.
 * Anything it cannot compare (an unknown field, an address that does not validate) counts as
 * a change, so the caller saves as before.
 */
export function savedDraftHolds(saved: PendingEmailDraft, patch: Record<string, unknown>): boolean {
  if (Object.entries(patch).some(([key, value]) => value !== undefined && !savedDraftPatchKeys.has(key))) return false;
  if (typeof patch.expectedUpdatedAt !== "string" || !patch.expectedUpdatedAt || patch.expectedUpdatedAt !== saved.updatedAt) return false;
  if (saved.state !== "draft" || patch.suggestedReply !== saved.suggestedReply) return false;
  if (patch.replyMode !== undefined && patch.replyMode !== saved.replyMode) return false;
  if (patch.smtpIdentityId !== undefined && patch.smtpIdentityId !== saved.smtpIdentityId) return false;
  const savedLists = { toEmails: saved.toEmails?.length ? saved.toEmails : saved.toEmail ? [saved.toEmail] : [], ccEmails: saved.ccEmails ?? [], bccEmails: saved.bccEmails ?? [] };
  try {
    return (["toEmails", "ccEmails", "bccEmails"] as const).every(key => {
      if (patch[key] === undefined) return true;
      const written = validateRecipientAddresses(patch[key], key);
      const held = validateRecipientAddresses(savedLists[key], key);
      return written.length === held.length && written.every((email, index) => email === held[index]);
    });
  } catch {
    return false;
  }
}
