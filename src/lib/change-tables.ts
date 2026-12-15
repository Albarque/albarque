/** Tables whose row changes the desktop app streams to open windows (migration 0007 adds their triggers). */
export const CHANGE_TABLES = [
  "email_messages",
  "email_drafts",
  "email_labels",
  "email_message_labels",
  "email_action_jobs",
  "today_project_attention_changes"
] as const;
export type ChangeTable = (typeof CHANGE_TABLES)[number];
