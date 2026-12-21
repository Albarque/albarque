import { applyGmailLabelMutation, isGmailActionSyncEnabled, type GmailActionType } from "./gmail-actions";
import type { LegacyGmailConnectorAdapter, MailAction } from "./mail-adapters";

/** Gmail's label change for each mailbox action. Deleting for good is a separate, explicit Gmail action. */
const GMAIL_LABEL_ACTIONS: Partial<Record<MailAction, Exclude<GmailActionType, "permanent_delete">>> = {
  archive: "archive",
  trash: "trash",
  spam: "spam",
  not_spam: "unspam",
  restore: "restore",
  flag: "star",
  unflag: "unstar",
  read: "mark_read",
  unread: "mark_unread",
};

/** The legacy Gmail connector as a mailbox adapter: mailbox actions become Gmail label changes. */
export const legacyGmailConnectorAdapter: LegacyGmailConnectorAdapter = {
  mirrorsActions: (userId) => isGmailActionSyncEnabled(userId),
  async action(userId, action, targets) {
    const label = GMAIL_LABEL_ACTIONS[action];
    if (!label) throw new Error(`The legacy Gmail connector cannot ${action} mail.`);
    return applyGmailLabelMutation(userId, label, targets);
  },
};
