import type { AgentChatRequest } from "@/lib/api/manager";
import type { ProjectsTransport } from "@/lib/projects-client";
import type { AppTransport } from "@/lib/app-client";
import type { DeskTransport } from "@/lib/desk-client";
import type { TodayActionsTransport } from "@/lib/today-client";
import type { RelationshipsTransport } from "@/lib/relationships-client";
import type { WorkspaceOpsTransport } from "@/lib/workspace-ops-client";
import type { MemoryTransport } from "@/lib/memory-client";
import type { ProposalsTransport } from "@/lib/proposals-client";
import type { UpdateActionsTransport } from "@/lib/update-actions-client";
import type { EmailToolsTransport } from "@/lib/email-tools-client";
import type { MailAccountsTransport } from "@/lib/mail-accounts-client";
import type { CalendarReviewTransport } from "@/lib/calendar-review-client";
import type { ProjectChatTransport } from "@/lib/project-chat-client";
import type { ScheduleReviewTransport } from "@/lib/schedule-review-client";
import type { UpdateHistoryPage } from "@/lib/api/manager";
import type { ManagerChatRun } from "@/lib/manager-chat-runs";
import type { ManagerConversation, ManagerRoutine } from "@/lib/manager-routines";
import type { UpdatesState } from "@/lib/server/manager-updates";
import type { ChatMessage, InboxMessageBody, InboxMessageDetail } from "@/lib/types";
import type { TodaySourceReads } from "@/components/today/today-source-loader";
/**
 * The product transport: what surfaces ask of the product, in domain operations rather than URLs.
 *
 * Two adapters implement it. `createHttpTransport` (production) talks to the product's routes
 * through `src/lib/api`; `createMemoryTransport` (Guidance and tests) answers from disposable
 * in-memory state. Surfaces take the transport from the workspace provider
 * (`useProductTransport`) and never reach for `fetch` themselves, so a shape that drifts between
 * the example workspace and the real product is a type error rather than a surprise.
 *
 * Areas not listed here are still read with `fetch` directly; they move in here one domain at a time.
 */

/** What the Updates feed and its monitor need. */
export type UpdatesTransport = {
  state(): Promise<UpdatesState>;
  /** Just the unread count, for the navigation badge. */
  unread(): Promise<{ unread: number }>;
  history(before?: string, signal?: AbortSignal): Promise<UpdateHistoryPage>;
  /** The messages of one Update thread, as saved. */
  messageHistory(messageId: string, signal?: AbortSignal): Promise<{ messages: ChatMessage[] }>;
  patch(body: UpdatesPatch): Promise<UpdatesState>;
};
export type UpdatesPatch = { action: "pause" | "resume" | "read" | "dismiss" | "mute"; eventId?: string; messageId?: string };
/** Manager conversations and the runs answering in them. */
export type ConversationsTransport = {
  list(fallbackMessage?: string, archived?: boolean): Promise<ManagerConversation[]>;
  get(id: string, fallbackMessage?: string, signal?: AbortSignal): Promise<{ conversation?: ManagerConversation; messages?: ChatMessage[] }>;
  create(fallbackMessage?: string): Promise<{ conversation?: ManagerConversation }>;
  patch(id: string, patch: Record<string, unknown>, fallbackMessage?: string): Promise<{ conversation?: ManagerConversation }>;
  remove(id: string, fallbackMessage?: string): Promise<void>;
  routines(fallbackMessage?: string, includeDeleted?: boolean): Promise<ManagerRoutine[]>;
};
/**
 * The Manager chat protocol: runs are admitted under a request ID the caller owns
 * (`src/lib/submission-identity.ts` decides when an ID is reused), and read back until they finish.
 */
export type ChatTransport = {
  runs(): Promise<ManagerChatRun[]>;
  /** Admit a run. Rejects when admission is not confirmed; retry under the same `clientTurnId`. */
  submit(payload: AgentChatRequest): Promise<ManagerChatRun>;
  retry(runId: string): Promise<ManagerChatRun>;
};
/** Reading one email: the message with its conversation, or just its body. */
export type EmailTransport = {
  /** Throws `ApiError` with the route's message, else `fallbacks.request` (or `.missingMessage` when the route answers without a message). */
  message(id: string, fallbacks: { request: string; missingMessage: string }, init?: { signal?: AbortSignal }): Promise<InboxMessageDetail>;
  body(id: string, fallbacks: { request: string; missingMessage: string }, init?: { signal?: AbortSignal }): Promise<InboxMessageBody>;
  /** The next page of the message's conversation; the page's messages are on the result's `conversation`. */
  threadPage(id: string, query: { offset: number; images?: "show" | "hide" }, fallbacks: { request: string; missingMessage: string }, init?: { signal?: AbortSignal }): Promise<InboxMessageDetail>;
  /** "Always show images from this sender". Absent where senders can't be remembered. */
  alwaysShowSenderImages?(id: string, fallback: string): Promise<{ sender: string }>;
  listSenderImageExceptions?(fallback: string, init?: { signal?: AbortSignal }): Promise<import("@/lib/email-types").SenderImageException[]>;
  removeSenderImageException?(address: string, fallback: string): Promise<void>;
  removeSenderImageExceptions?(addresses: readonly string[], fallback: string): Promise<void>;
  /** "Read mail from this sender with AI": their bulk mail gets AI triage and can become an Update. */
  readSenderWithAi?(id: string, fallback: string): Promise<{ sender: string; retriaged: boolean }>;
  readWithAiSenders?(fallback: string): Promise<string[]>;
  stopReadingSenderWithAi?(address: string, fallback: string): Promise<void>;
};
/** The operations an API module exports (its constants and types are not operations). */
export type OperationsOf<Module> = { [Name in keyof Module as Module[Name] extends (...args: never[]) => unknown ? Name : never]: Module[Name] };
export type ProductTransport = {
  knowledgeFiles?: import("@/lib/knowledge-files").KnowledgeFilesTransport;
  creations?: import("@/lib/creations").CreationTransport;
  recurringTasks?: {
    list(signal?: AbortSignal): Promise<{ enabled: boolean; tasks: import("@/lib/recurring-tasks").RecurringTask[] }>;
    change(input: Record<string, unknown>): Promise<{ tasks: import("@/lib/recurring-tasks").RecurringTask[] }>;
    conversation(input: { taskId: string; runId: string; locale: string; create?: boolean }, signal?: AbortSignal): Promise<{
      conversationId: string; seedId: string; messages: ChatMessage[];
      run?: import("@/lib/recurring-tasks").RecurringTaskRun; taskTitle?: string; timeZone?: string;
    }>;
    draft(input: { taskId: string; runId: string; locale: string; matchUrl: string }): Promise<{ draft: import("@/lib/types").PendingEmailDraft }>;
  };
  /** Every read the Today projection needs. */
  today: TodaySourceReads;
  updates: UpdatesTransport;
  conversations: ConversationsTransport;
  chat: ChatTransport;
  email: EmailTransport;
  mailAccounts: MailAccountsTransport;
  emailTools: EmailToolsTransport;
  updateActions: UpdateActionsTransport;
  proposals: ProposalsTransport;
  memory: MemoryTransport;
  workspaceOps: WorkspaceOpsTransport;
  relationships: RelationshipsTransport;
  todayActions: TodayActionsTransport;
  discovery?: import("@/lib/discovery").DiscoveryTransport;
  noteConversation?: import("@/lib/living-notes").NoteConversationApi;
  desk: DeskTransport;
  app: AppTransport;
  projectsApi: ProjectsTransport;
  /** The mailbox: messages and their commands, drafts, labels, triage rules, action jobs, Gmail sync and Inbox counts. */
  mailMessages: OperationsOf<typeof import("@/lib/api/email-messages")>;
  mailDrafts: OperationsOf<typeof import("@/lib/api/email-drafts")>;
  mailLabels: OperationsOf<typeof import("@/lib/api/email-labels")>;
  mailTriageRules: OperationsOf<typeof import("@/lib/api/email-triage-rules")>;
  mailActionJobs: OperationsOf<typeof import("@/lib/api/email-action-jobs")>;
  mailGmail: OperationsOf<typeof import("@/lib/api/gmail")>;
  mailInbox: OperationsOf<typeof import("@/lib/api/inbox")>;
  approvalsApi: OperationsOf<typeof import("@/lib/api/approvals")>;
  workApi: OperationsOf<typeof import("@/lib/api/work")>;
  calendarApi: OperationsOf<typeof import("@/lib/api/calendar")>;
  projectChat?: ProjectChatTransport;
  scheduleReview: ScheduleReviewTransport;
  calendarReview: CalendarReviewTransport;
};
