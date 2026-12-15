export const PROJECT_EMAIL_LIMIT = 60;
export type ProjectEmail = {
  id: string;
  subject: string;
  sender: string;
  recipients: string[];
  receivedAt: string;
  direction: "incoming" | "outgoing";
  accountKey: string;
  threadKey: string;
};
export type ProjectEmailMatch = ProjectEmail & {
  example: boolean;
  sameConversation: boolean;
  participant: boolean;
  matchedTerms: string[];
  relevanceEvidence?: string;
};
export type ProjectFile = { id: string; messageId: string; filename: string };
export type ProjectHandoff = {
  conflictReply?: { messageId: string; sender: string };
  state: "your_turn" | "waiting" | "no_open_step" | "needs_review";
  status: string;
  nextStep: string | null;
  sourceIds: string[];
};
export type ProjectMilestone = { title: string; summary: string; sourceId: string };
export type ProjectCorrespondence = {
  emails: Array<ProjectEmail & { summary: string; fromLinkedConversation?: true; aiPaused?: true }>;
  files: ProjectFile[];
  milestones: ProjectMilestone[];
  handoff: ProjectHandoff | null;
  unavailableCount: number;
  /** New replies in linked conversations are being added to the saved project and its status. */
  updating?: boolean;
};
export type EmailProjectRevision = { id: string; updatedAt: string };
export type EmailProjectOption = EmailProjectRevision & {
  title: string;
  linked: boolean;
  canAdd: boolean;
};
