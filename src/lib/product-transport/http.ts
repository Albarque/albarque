import { httpKnowledgeFiles } from "@/lib/knowledge-files";
import { httpCreations } from "@/lib/creations";
import { apiGet } from "@/lib/api/client";
import { createHttpProjects } from "@/lib/projects-client";
import { createHttpApp } from "@/lib/app-client";
import { createHttpDesk } from "@/lib/desk-client";
import * as calendarModule from "@/lib/api/calendar";
import * as workModule from "@/lib/api/work";
import * as approvalsModule from "@/lib/api/approvals";
import * as inboxApi from "@/lib/api/inbox";
import * as gmailApi from "@/lib/api/gmail";
import * as emailActionJobs from "@/lib/api/email-action-jobs";
import * as emailTriageRules from "@/lib/api/email-triage-rules";
import * as emailLabels from "@/lib/api/email-labels";
import * as emailDrafts from "@/lib/api/email-drafts";
import * as emailMessages from "@/lib/api/email-messages";
import { createHttpTodayActions } from "@/lib/today-client";
import { createHttpRelationships } from "@/lib/relationships-client";
import { createHttpWorkspaceOps } from "@/lib/workspace-ops-client";
import { createHttpMemory } from "@/lib/memory-client";
import { createHttpProposals } from "@/lib/proposals-client";
import { createHttpUpdateActions } from "@/lib/update-actions-client";
import { createHttpEmailTools } from "@/lib/email-tools-client";
import { createHttpMailAccounts } from "@/lib/mail-accounts-client";
import { alwaysShowSenderImages, getEmailMessageBody, getEmailMessageDetail, getEmailThreadPage, listReadWithAiSenders, listSenderImageExceptions, readSenderWithAi, removeSenderImageException, removeSenderImageExceptions, stopReadingSenderWithAi } from "@/lib/api/email-messages";
import { createManagerConversation, deleteManagerConversation, listManagerRoutines, patchManagerConversation, getManagerConversation, getUpdatesUnread, getUpdates, getUpdatesHistory, listManagerConversations, patchUpdates } from "@/lib/api/manager";
import { createHttpCalendarReview } from "@/lib/calendar-review-client";
import { createHttpProjectChat } from "@/lib/project-chat-client";
import { createHttpScheduleReview } from "@/lib/schedule-review-client";
import { apiSend } from "@/lib/api/client";
import type { ChatMessage } from "@/lib/types";
import type { ManagerChatRun } from "@/lib/manager-chat-runs";
import type { TodaySourceReads } from "@/components/today/today-source-loader";
import type { ProductTransport } from "./types";
/**
 * Today's reads are loaded on first use. The workspace provider (and so every route) reaches this
 * module, but the Today loading code must stay out of that shared bundle.
 */
function lazyTodayReads(owner: string): TodaySourceReads {
  let reads: Promise<TodaySourceReads> | undefined;
  const load = () => reads ??= import("@/components/today/today-source-loader").then(module => module.createHttpTodayReads(owner));
  return {
    proposals: async signal => (await load()).proposals(signal),
    projects: async signal => (await load()).projects(signal),
    calendar: async (start, end, signal) => (await load()).calendar(start, end, signal),
    inboxFirstPage: async signal => (await load()).inboxFirstPage(signal),
    inboxAll: async (signal, onPage) => (await load()).inboxAll(signal, onPage),
    emailDetail: async (id, signal) => (await load()).emailDetail(id, signal),
    updatesState: async signal => (await load()).updatesState(signal),
    updatesHistory: async (before, signal) => (await load()).updatesHistory(before, signal),
  };
}
/** The production adapter: the product's HTTP routes, through the existing `src/lib/api` calls. `owner` scopes shared in-flight reads. */
export function createHttpTransport(owner: string): ProductTransport {
  return {
    knowledgeFiles: httpKnowledgeFiles,
    creations: httpCreations,
    today: lazyTodayReads(owner),
    updates: {
      state: () => getUpdates(), unread: getUpdatesUnread, history: getUpdatesHistory, patch: patchUpdates,
      messageHistory: (messageId, signal) => apiGet<{ messages: ChatMessage[] }>("/api/manager/updates/history?message=" + encodeURIComponent(messageId), undefined, { cache: "no-store", signal }),
    },
    conversations: {
      list: listManagerConversations,
      get: getManagerConversation,
      create: createManagerConversation,
      patch: patchManagerConversation,
      remove: deleteManagerConversation,
      routines: listManagerRoutines,
    },
    chat: {
      runs: async () => [],
      submit: async payload => {
        const { run } = await apiSend<{ run: ManagerChatRun }>("/api/manager/chat-runs", "POST", payload, "Could not accept the request. Retry with the same request ID.");
        if (!run) throw new Error("Could not confirm acceptance. Retry with the same request ID.");
        return run;
      },
      retry: async runId => (await apiSend<{ run: ManagerChatRun }>(`/api/manager/chat-runs/${runId}/retry`, "POST")).run,
    },
    email: {
      message: (id, fallbacks, init) => getEmailMessageDetail(id, fallbacks, init),
      body: (id, fallbacks, init) => getEmailMessageBody(id, fallbacks, init),
      threadPage: (id, query, fallbacks, init) => getEmailThreadPage(id, query, fallbacks, init),
      alwaysShowSenderImages: (id, fallback) => alwaysShowSenderImages(id, fallback),
      listSenderImageExceptions: (fallback, init) => listSenderImageExceptions(fallback, init),
      removeSenderImageException: (address, fallback) => removeSenderImageException(address, fallback),
      removeSenderImageExceptions: (addresses, fallback) => removeSenderImageExceptions(addresses, fallback),
      readSenderWithAi: (id, fallback) => readSenderWithAi(id, fallback),
      readWithAiSenders: fallback => listReadWithAiSenders(fallback),
      stopReadingSenderWithAi: (address, fallback) => stopReadingSenderWithAi(address, fallback),
    },
    mailAccounts: createHttpMailAccounts(),
    emailTools: createHttpEmailTools(),
    updateActions: createHttpUpdateActions(),
    proposals: createHttpProposals(),
    memory: createHttpMemory(),
    recurringTasks: {
      list: signal => apiGet("/api/manager/recurring-tasks", undefined, { signal }),
      change: input => apiSend("/api/manager/recurring-tasks", "POST", input),
      conversation: (input, signal) => apiSend("/api/manager/recurring-tasks/conversation", "POST", input, undefined, { signal }),
      draft: input => apiSend("/api/manager/recurring-tasks/conversation/draft", "POST", input),
    },
    workspaceOps: createHttpWorkspaceOps(),
    relationships: createHttpRelationships(),
    todayActions: createHttpTodayActions(),
    noteConversation: {
      read: (noteId, signal, before) => apiGet("/api/notes/conversation?note=" + encodeURIComponent(noteId) +
        (before ? "&before=" + before : ""), undefined, { signal, cache: "no-store" }),
      send: (body, signal) => apiSend("/api/notes/conversation", "POST", body, undefined, { signal }),
    },
    desk: createHttpDesk(),
    app: createHttpApp(),
    projectsApi: createHttpProjects(),
    // The existing API modules are the HTTP layer for these operation families.
    mailMessages: emailMessages, mailDrafts: emailDrafts, mailLabels: emailLabels, mailTriageRules: emailTriageRules,
    mailActionJobs: emailActionJobs, mailGmail: gmailApi, mailInbox: inboxApi, approvalsApi: approvalsModule, workApi: workModule, calendarApi: calendarModule,
    projectChat: createHttpProjectChat(),
    scheduleReview: createHttpScheduleReview(),
    calendarReview: createHttpCalendarReview(),
  };
}
