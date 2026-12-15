import type { Workspace } from "./types";
import { DEFAULT_ONBOARDING_TODOS } from "./onboarding-defaults";
import { defaultEmailConnectors } from "./email-connector-defaults";
import { DEFAULT_EMAIL_DRAFTING_PREFERENCES } from "./manual-email-drafting-preferences";
const now = "2026-05-24T00:00:00.000Z";
export const initialWorkspace: Workspace = {
  onboardingComplete: false,
  bootstrapStep: "creator",
  memoryAutoMode: "safe",
  emailDraftingPreferences: DEFAULT_EMAIL_DRAFTING_PREFERENCES,
  settingsOpen: false,
  onboardingTodos: [...DEFAULT_ONBOARDING_TODOS],
  pendingMutations: [],
  connectors: defaultEmailConnectors(),
  emailDrafts: [],
  emailMessages: [],
  noteFolders: [],
  sessions: [
    {
      id: "session-daily",
      kind: "daily_briefing",
      title: "Daily briefing",
      description: "Morning summary of messages, deadlines, opportunities, and tasks.",
      status: "monitoring",
      updatedAt: now,
      items: []
    },
    {
      id: "session-email-live",
      kind: "live_email_summary",
      title: "Live email summaries",
      description: "Periodically checks important routed emails and lists them for action.",
      status: "waiting_to_reply",
      updatedAt: now,
      items: []
    },
    {
      id: "session-memory",
      kind: "memory_review",
      title: "Memory",
      description: "Facts Alba wants to save before using them as trusted memory.",
      status: "needs_review",
      updatedAt: now,
      items: []
    }
  ],
  notes: [],
  memoryCandidates: [],
  memoryFacts: [],
  canonicalMemoryEntries: [],
  contacts: [],
  opportunities: [],
  tasks: [],
  calendarItems: [],
  plans: [],
  chatMessages: []
};
