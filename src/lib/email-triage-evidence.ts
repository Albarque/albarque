export type TriageEvidenceSource = {
  id: string;
  kind: "current" | "thread" | "attachment" | "related" | "calendar" | "project" | "record";
  title: string;
  text: string;
  direction?: "incoming" | "outgoing";
  receivedAt?: string;
};
export type TriageEvidencePacket = {
  sources: TriageEvidenceSource[];
  coverage: { current: "complete" | "partial" | "unavailable"; conversation: "complete" | "partial"; attachments: "complete" | "partial"; related: "checked" | "unavailable" };
};
type EvidenceQuote = { sourceId: string; quote: string };
type OpenDeadline = { date: string; deadline: EvidenceQuote; continuation: EvidenceQuote };
export type ConfirmedCalendarCommitment = {
  title: string;
  startsAt: string;
  endsAt?: string;
  location: string;
  /**
   * Tentative placeholder: the date is stated but the time is not confirmed. startsAt is then a
   * local YYYY-MM-DD date, and the event is saved as an all-day entry.
   */
  allDay?: true;
  confirmation: EvidenceQuote;
  timing: EvidenceQuote;
};
export type TriageAssessment = {
  relationship: "directed" | "commitment" | "relevant" | "general" | "unknown";
  consequence: "material" | "routine" | "uncertain";
  next: "reply" | "act" | "other" | "none";
  urgency: "high" | "medium" | "low";
  resolution: "open" | "resolved" | "unknown";
  confidence: number;
  independentOfMissingContext?: boolean;
  conditionalAction?: boolean;
  routineEvidenceExcerpt?: number;
  calendarCommitment?: ConfirmedCalendarCommitment;
  evidence: EvidenceQuote[];
  openDeadlines?: OpenDeadline[];
};
export const evidenceTriageMode = () => false;
