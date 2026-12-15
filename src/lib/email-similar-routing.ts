import type { EmailTriageRuleProposal, MailStatus } from "./types";
import { isExcludableMailStatus } from "./mail-status-exclusions";
/**
 * A rule draft seeded from one email: its sender or mailing list, sent to the
 * status the email is in, or with `keepOut`, kept out of that status.
 */
export function similarEmailRuleDraft(matchType: string | null, matchValue: string | null, view: string | null, options: { keepOut?: boolean } = {}): EmailTriageRuleProposal | null {
  if ((matchType !== "list_id" && matchType !== "exact_sender") || !matchValue?.trim() || matchValue.length > 1000) return null;
  if (!view || !["suggestions", "important", "waiting", "fyi", "done", "spam", "trash"].includes(view)) return null;
  if (options.keepOut && !isExcludableMailStatus(view)) return null;
  return {
    groups: [{ conditions: [{ matchType, matchValue: matchValue.trim() }] }],
    target: options.keepOut && isExcludableMailStatus(view) ? { kind: "exclude_workflow", view } : { kind: "workflow", view: view as MailStatus },
    originalIntent: "", summary: "", warnings: [],
  };
}
