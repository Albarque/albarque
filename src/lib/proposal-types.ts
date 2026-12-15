import type { EmailProvider } from "./email-types";
export type WorkspaceProposalBatch = {
  id: string;
  sourceType: "email" | "chat" | "note" | "manual" | "system";
  sourceId?: string;
  sourceMessageId?: string;
  /** Stable provider-thread/reply-chain identity for email proposal bundles. */
  conversationKey?: string;
  /** Kind-specific identity used by unresolved canonical Proposals. */
  canonicalIdentityKey?: string;
  primaryItemKind?: string;
  topicKey?: string;
  proposalRevision?: number;
  canonicalizedAt?: string;
  userEditedFields?: string[];
  /** Suggested memory entries reviewed as part of this proposal. */
  memoryEntryIds?: string[];
  title: string;
  summary: string;
  reason: string;
  confidence?: number;
  dedupeKey: string;
  status:
    "pending" | "partially_approved" | "approved" | "rejected" | "superseded";
  suppressRuleKey?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
};
export type ProposalSource = {
  id: string;
  type: WorkspaceProposalBatch["sourceType"];
  sourceKey: string;
  sourceId?: string;
  label: string;
  relation: "source" | "update" | "evidence";
  emailMessageId?: string;
  conversationKey?: string;
  senderIdentity?: string;
  provider?: EmailProvider;
  subject?: string;
  overview?: string;
  preview?: string;
  receivedAt?: string;
};
export type ProposalFieldEvidence = {
  id: string;
  proposalId: string;
  mutationId?: string;
  sourceId: string;
  field: string;
  excerpt: string;
  quotedEmail?: { id: string; sender: string; receivedAt: string };
  value?: unknown;
  confidence?: number;
};
export type ProposalDependency = {
  id: string;
  proposalId: string;
  dependsOnProposalId: string;
  destination?: "relationships" | "work" | "knowledge" | "inbox";
  relation: "requires" | "related";
  status?: WorkspaceProposalBatch["status"];
  title?: string;
};
export type ProposalMatchCandidate = {
  id: string;
  proposalId: string;
  candidateProposalId: string;
  status: "possible" | "merged" | "kept_separate";
  reason: string;
  confidence?: number;
  candidateTitle?: string;
};
export type ProposalConversationSummary = {
  conversationKey: string;
  sender: string;
  subject: string;
  messageCount: number;
  proposalCount: number;
  proposalIds: string[];
  sourceIds: string[];
  latestReceivedAt?: string;
};
export type ProposalSummary = WorkspaceProposalBatch & {
  primaryItemKind?: string;
  topicKey?: string;
  sourceCount: number;
};
