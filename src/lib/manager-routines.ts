import { type AppLocale } from "./preferences";
export type ManagerConversation = {
  kind?: "ordinary" | "proactive";
  id: string;
  title: string;
  titleSource: "pending" | "automatic" | "manual";
  createdAt: string;
  updatedAt: string;
  pinnedAt?: string;
  archivedAt?: string;
};
type ManagerRoutineCadence = "weekdays" | "daily" | "weekly";
type ManagerRoutineStatus = "active" | "paused";
type EmailBriefingLanguage = "default" | AppLocale;
export type EmailBriefingSettings = {
  selection?: EmailBriefingSelection;
  cadence: ManagerRoutineCadence;
  localTime: string;
  timeZone: string;
  scope: "actionable_since_last" | "all_recent";
  detail: "concise" | "detailed";
  format: "priorities_actions_waiting_fyi" | "grouped_inbox";
  language: EmailBriefingLanguage;
};
export type EmailBriefingSelection = {
  instructionText: string;
  instructionVersion: string;
  settingsSignature: string;
  categoryIds: string[];
  categoryNames: string[];
  confirmed: boolean;
};
export type ManagerRoutine = {
  id: string;
  kind: "email_briefing";
  title: string;
  description: string;
  status: ManagerRoutineStatus;
  deletedAt?: string;
  settings: EmailBriefingSettings;
  conversationId?: string;
  nextRunAt?: string;
  lastRunAt?: string;
  lastRunStatus?: "succeeded" | "failed";
  lastError?: string;
  createdAt: string;
  updatedAt: string;
};
