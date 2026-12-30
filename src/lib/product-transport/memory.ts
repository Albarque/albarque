import { ApiError } from "@/lib/api/client";
import type { BulkMessageActionBody, BulkMessageActionResult, EmailMessageListResult } from "@/lib/api/email-messages";
import type { GmailSyncHealth, GmailSyncResult } from "@/lib/api/gmail";
import { changesMailStatus, emailCommandForBulkAction, patchForEmailMessageCommandOn } from "@/lib/email-command-status";
import { compareInboxMessages } from "@/lib/inbox-order";
import { inboxAccountIds, parseInboxQueryBody, parseInboxQueryParams, regularMailStatuses, storedInboxWorkflows, type InboxQuery } from "@/lib/inbox-query";
import { mailStatusFor } from "@/lib/triage-decision";
import type { BulkEmailMessageAction, EmailMessageCommand, EmailTriagePatch, EmailTriageV2, InboxMessageListItem, InboxViewCounts, ReviewPacketSummary } from "@/lib/types";
import type { ProductTransport } from "./types";
/**
 * The in-memory product transport: the second adapter of `ProductTransport`, for Guidance and tests.
 *
 * It answers from a disposable mailbox held in memory. The mailbox covers what the Inbox projection
 * reads and writes: listing and counting messages, one-message commands, bulk actions, marking a
 * message opened, Today's restore of a settled request to its queue and the Done list it reads, and
 * Gmail sync health and sync requests. It applies the same status rules as the
 * product (`email-command-status`), so a command moves a message where the server would.
 *
 * It also holds Proposals, so a decision (`proposals.decide`) can be answered: approving or rejecting
 * the selected changes, suppressing or superseding, refused when the Proposal changed since the
 * `expectedUpdatedAt` the caller saw. Other decisions, such as edits and merges, are unsupported.
 *
 * Every other operation rejects with `MemoryTransportUnsupportedError` naming it, so a test that
 * reaches past the mailbox fails loudly rather than silently. Pass `overrides` to answer another
 * area; areas move in here one domain at a time, as they do in the HTTP adapter.
 *
 * The mailbox is deliberately simple. Lists filter by Mail status, read state, flag, priority,
 * triage flag, account, snooze, mute and a plain text match; they ignore category filters and
 * structured search, and they do not group conversations.
 */

/** A request the mailbox is about to answer, as `beforeRequest` sees it. */
export type MemoryTransportRequest = {
  area: "mailMessages" | "mailInbox" | "mailGmail" | "proposals";
  operation: string;
  args: readonly unknown[];
};
export type MemoryTransportOptions = {
  /** The Proposals a decision can act on. */
  proposals?: ReviewPacketSummary[];
  /** The mailbox's starting messages. */
  messages?: InboxMessageListItem[];
  /** What Gmail sync health reads return, and what a sync request answers. */
  gmail?: Partial<MemoryGmail>;
  /**
   * Runs before each mailbox request is answered. Return a promise to hold the answer until it
   * settles; throw, or reject, to fail the request with that error.
   */
  beforeRequest?: (request: MemoryTransportRequest) => void | Promise<void>;
  /** The mailbox's clock, for snooze checks and saved timestamps. */
  now?: () => number;
  /** Areas answered by the caller instead of the mailbox or the unsupported fallback. */
  overrides?: Partial<ProductTransport>;
};
export type MemoryGmail = {
  health: GmailSyncHealth | null;
  /** Whether a sync request is answered as a success. */
  syncOk: boolean;
  sync: GmailSyncResult | null;
};
export type InMemoryMailbox = {
  /** Every message, in no particular order. Copies: changing them changes nothing. */
  list(): InboxMessageListItem[];
  get(id: string): InboxMessageListItem | undefined;
  /** Adds a message, or replaces the one with the same id, as new mail arriving would. */
  put(message: InboxMessageListItem): void;
  remove(id: string): void;
  gmail: MemoryGmail;
  /** Every request the mailbox has answered or is answering, oldest first. */
  readonly requests: MemoryTransportRequest[];
};
/** The Proposals the memory transport holds. Copies: changing them changes nothing. */
export type InMemoryProposals = { list(): ReviewPacketSummary[]; get(id: string): ReviewPacketSummary | undefined };
export type InMemoryProductTransport = ProductTransport & { readonly mailbox: InMemoryMailbox; readonly proposalStore: InMemoryProposals };
export class MemoryTransportUnsupportedError extends Error {
  constructor(readonly operation: string) {
    super(`The in-memory transport does not answer ${operation}.`);
    this.name = "MemoryTransportUnsupportedError";
  }
}
// Names a caller may probe for on any object without meaning an operation.
const reservedNames = new Set(["then", "toJSON", "constructor", "asymmetricMatch", "nodeType", "tagName", "valueOf", "toString"]);
const operationName = /^[a-z][A-Za-z0-9]*$/;
/** A callable stand-in for an operation or a namespace of operations: calling it rejects. */
function unsupported(path: string): unknown {
  const target = () => undefined;
  return new Proxy(target, {
    get(_target, property) {
      if (typeof property !== "string" || reservedNames.has(property) || !operationName.test(property)) return undefined;
      return unsupported(`${path}.${property}`);
    },
    apply() {
      return Promise.reject(new MemoryTransportUnsupportedError(path));
    },
  });
}
type Area<K extends keyof ProductTransport> = NonNullable<ProductTransport[K]>;
/** One transport area: the operations given, and the unsupported stand-in for the rest. */
function area<K extends keyof ProductTransport>(name: K, implemented: Partial<Area<K>> = {}): Area<K> {
  const fallback = unsupported(name) as Record<string, unknown>;
  return new Proxy(implemented as object, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
      return typeof property === "string" ? fallback[property] : undefined;
    },
  }) as unknown as Area<K>;
}
function emptyCounts(): InboxViewCounts {
  return { suggestions: 0, important: 0, waiting: 0, fyi: 0, done: 0, spam: 0, trash: 0 };
}
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
function abortError() {
  return new DOMException("The operation was aborted.", "AbortError");
}
/** A complete Inbox message for tests and Guidance; anything given replaces the default. */
export function memoryInboxMessage(
  input: { id: string; triage?: Partial<EmailTriageV2> } & Partial<Omit<InboxMessageListItem, "id" | "triage">>,
): InboxMessageListItem {
  const { triage: triageInput, ...fields } = input;
  const triage: EmailTriageV2 = {
    queue: "review",
    priority: "medium",
    disposition: "inbox",
    flags: [],
    reason: "Example message.",
    summary: fields.subject ?? "Example message",
    suggestedAction: "Review it.",
    labels: [],
    suggestedLabels: [],
    dismissedLabels: [],
    source: "system",
    userLockedFields: [],
    version: 1,
    ...triageInput,
  };
  return {
    fromEmail: "sender@example.com",
    sender: "Example Sender",
    recipients: ["owner@example.com"],
    subject: "Example message",
    preview: "",
    cardPreview: "",
    cardContentFlags: [],
    verificationMatched: false,
    attachments: [],
    receivedAt: "2026-01-01T00:00:00.000Z",
    isUnread: false,
    recommendedAction: "review",
    urgencyReasons: [],
    managerSentence: "",
    replyState: "none",
    workState: "none",
    linkedRecordCount: 0,
    ...fields,
    triage,
    workflowState: mailStatusFor(triage),
  };
}
type ApplyOutcome = { ok: true } | { ok: false; error: string };
export function createMemoryTransport(options: MemoryTransportOptions = {}): InMemoryProductTransport {
  const now = options.now ?? Date.now;
  const store = new Map<string, InboxMessageListItem>();
  const put = (message: InboxMessageListItem) => {
    store.set(message.id, { ...copy(message), workflowState: mailStatusFor(message.triage) });
  };
  for (const message of options.messages ?? []) put(message);
  const mailbox: InMemoryMailbox = {
    list: () => [...store.values()].map(copy),
    get: id => {
      const message = store.get(id);
      return message ? copy(message) : undefined;
    },
    put,
    remove: id => { store.delete(id); },
    gmail: { health: null, syncOk: true, sync: { imported: 0 }, ...options.gmail },
    requests: [],
  };
  /** Logs the request, lets the caller hold or fail it, and honours an abort. */
  async function answer(request: MemoryTransportRequest, signal?: AbortSignal | null) {
    mailbox.requests.push(request);
    await options.beforeRequest?.(request);
    if (signal?.aborted) throw signal.reason ?? abortError();
  }
  const isoNow = () => new Date(now()).toISOString();
  const snoozed = (message: InboxMessageListItem) =>
    Boolean(message.snoozedUntil && Date.parse(message.snoozedUntil) > now());
  /** Everything but the Mail status, read state and the Snoozed or Muted view: the count scope. */
  function inScope(message: InboxMessageListItem, query: InboxQuery) {
    if (message.direction === "outgoing" && !query.includeOutgoing) return false;
    const accounts = inboxAccountIds(query);
    if (accounts.length && !accounts.includes(message.accountId ?? "")) return false;
    if (query.flagged && message.isFlagged !== true) return false;
    if (query.priority !== "all" && message.triage.priority !== query.priority) return false;
    if (query.flag !== "all" && !message.triage.flags.includes(query.flag)) return false;
    if (query.q) {
      const text = query.q.toLowerCase();
      if (![message.subject, message.sender, message.fromEmail, message.preview].some(field => field?.toLowerCase().includes(text))) return false;
    }
    return true;
  }
  function inView(message: InboxMessageListItem, query: InboxQuery) {
    if (!inScope(message, query)) return false;
    if (query.unread && message.isUnread !== true) return false;
    if (query.muted) return Boolean(message.mutedAt);
    if (query.snoozed) return snoozed(message);
    if (snoozed(message)) return false;
    const statuses = query.workflows.length ? storedInboxWorkflows(query.workflows) : regularMailStatuses;
    return statuses.includes(mailStatusFor(message.triage));
  }
  function countsFor(query: InboxQuery) {
    const counts = emptyCounts();
    const unreadCounts = emptyCounts();
    for (const message of store.values()) {
      if (!inScope(message, query) || (query.muted ? !message.mutedAt : snoozed(message) !== Boolean(query.snoozed))) continue;
      const status = mailStatusFor(message.triage);
      counts[status]++;
      if (message.isUnread === true) unreadCounts[status]++;
    }
    return { counts, unreadCounts };
  }
  /** The messages of the conversation the message heads, itself included. */
  function conversation(message: InboxMessageListItem) {
    const head = message.conversationHeadId ?? message.id;
    return [...store.values()].filter(item => item.id === message.id || (item.conversationHeadId ?? item.id) === head);
  }
  function save(message: InboxMessageListItem, change: Partial<InboxMessageListItem>, triage?: EmailTriagePatch) {
    const updatedAt = isoNow();
    let nextTriage = message.triage;
    if (triage) {
      nextTriage = {
        ...nextTriage,
        ...(triage.queue ? { queue: triage.queue } : {}),
        ...(triage.disposition ? { disposition: triage.disposition } : {}),
        ...(triage.priority ? { priority: triage.priority } : {}),
        ...(triage.flags ? { flags: triage.flags } : {}),
        ...(triage.reason ? { reason: triage.reason } : {}),
        source: "user",
        version: nextTriage.version + 1,
        updatedAt,
      };
      if (triage.dueAt === null) delete nextTriage.dueAt;
      else if (triage.dueAt) nextTriage.dueAt = triage.dueAt;
    }
    const next = { ...message, ...change, triage: nextTriage, workflowState: mailStatusFor(nextTriage), updatedAt };
    // A field set to undefined is cleared, as the route leaves it out of its answer.
    const fields = next as Record<string, unknown>;
    for (const [key, value] of Object.entries(change)) if (value === undefined) delete fields[key];
    store.set(next.id, next);
    return next;
  }
  /** Applies one command to one message, as the product's command route would. */
  function applyCommand(message: InboxMessageListItem, command: EmailMessageCommand, input: { conversation: boolean; until?: string }): ApplyOutcome {
    const at = isoNow();
    if (changesMailStatus(command)) {
      save(message, {}, patchForEmailMessageCommandOn(command, message.triage, { conversation: input.conversation }));
      return { ok: true };
    }
    switch (command) {
      case "flag": save(message, { isFlagged: true, flaggedAt: message.flaggedAt ?? at }); return { ok: true };
      case "unflag": save(message, { isFlagged: false, flaggedAt: undefined }); return { ok: true };
      case "pin": save(message, { isPinned: true, pinnedAt: message.pinnedAt ?? at }); return { ok: true };
      case "unpin": save(message, { isPinned: false, pinnedAt: undefined }); return { ok: true };
      case "snooze":
        if (!input.until) return { ok: false, error: "Choose when the snooze ends." };
        save(message, { snoozedUntil: input.until });
        return { ok: true };
      case "unsnooze": save(message, { snoozedUntil: undefined }); return { ok: true };
      case "mute":
        // Muting archives an Inbox conversation and ends its snooze.
        save(message, { mutedAt: at, snoozedUntil: undefined }, message.triage.disposition === "inbox" ? { disposition: "archived" } : undefined);
        return { ok: true };
      case "unmute": save(message, { mutedAt: undefined }); return { ok: true };
      case "permanent_delete": store.delete(message.id); return { ok: true };
      case "add_to_work_queue":
      case "reactivate_work_queue": save(message, { workQueueStatus: "active", workQueueAddedAt: message.workQueueAddedAt ?? at }); return { ok: true };
      case "defer_work_queue": save(message, { workQueueStatus: "deferred" }); return { ok: true };
      case "complete_work_queue": save(message, { workQueueStatus: "done" }); return { ok: true };
      case "remove_from_work_queue": save(message, { workQueueStatus: undefined, workQueueAddedAt: undefined }); return { ok: true };
      default: return { ok: false, error: `The in-memory transport does not run ${command}.` };
    }
  }
  const bulkMarkers: Partial<Record<BulkEmailMessageAction, EmailMessageCommand>> = {
    flag: "flag", unflag: "unflag", pin: "pin", unpin: "unpin", snooze: "snooze", unsnooze: "unsnooze", mute: "mute", unmute: "unmute",
  };

  async function queryEmailMessages(params: URLSearchParams, init?: RequestInit): Promise<{ ok: boolean; payload: EmailMessageListResult }> {
    await answer({ area: "mailMessages", operation: "queryEmailMessages", args: [params.toString()] }, init?.signal);
    const parsed = parseInboxQueryParams(params);
    if (!parsed.ok) return { ok: false, payload: { error: parsed.error } };
    const query = parsed.query;
    const matching = [...store.values()].filter(message => inView(message, query))
      .sort((left, right) => compareInboxMessages(left, right, query.sort));
    const offset = Math.max(0, Number(params.get("cursor") ?? 0) || 0);
    const limit = Math.max(1, Number(params.get("limit") ?? 50) || 50);
    const messages = matching.slice(offset, offset + limit).map(copy);
    const payload: EmailMessageListResult = {
      messages,
      hasPinned: matching.some(message => message.isPinned === true),
      hasUnpinned: matching.some(message => message.isPinned !== true),
      ...(offset + limit < matching.length ? { nextCursor: String(offset + limit) } : {}),
      ...(params.get("includeCounts") === "false" ? {} : countsFor(query)),
    };
    return { ok: true, payload };
  }
  async function runEmailMessageCommand<TMessage = unknown>(
    id: string,
    command: EmailMessageCommand,
    expectedUpdatedAt: string | undefined,
    fallbackMessage?: string,
    expectedConversationHeadId?: string,
    until?: string,
  ): Promise<{ message?: TMessage; error?: string }> {
    await answer({ area: "mailMessages", operation: "runEmailMessageCommand", args: [id, command, expectedUpdatedAt, fallbackMessage, expectedConversationHeadId, until] });
    const message = store.get(id);
    if (!message) throw new ApiError(404, fallbackMessage ?? "Email message not found.");
    for (const item of conversation(message)) {
      const outcome = applyCommand(item, command, { conversation: true, until });
      if (!outcome.ok) return { error: outcome.error };
    }
    const saved = store.get(id) ?? message;
    return { message: copy(saved) as unknown as TMessage };
  }
  async function runBulkMessageAction(body: BulkMessageActionBody): Promise<BulkMessageActionResult> {
    await answer({ area: "mailMessages", operation: "runBulkMessageAction", args: [copy(body)] });
    const action = body.action as BulkEmailMessageAction;
    const selection = (body as { selection?: { mode?: string; query?: unknown; excludedMessageIds?: string[] } }).selection;
    let ids = body.messageIds ?? [];
    if (selection?.mode === "query") {
      const query = parseInboxQueryBody(selection.query);
      if (!query) throw new ApiError(400, "Invalid inbox query.");
      const excluded = new Set(selection.excludedMessageIds ?? []);
      ids = [...store.values()].filter(message => inView(message, query) && !excluded.has(message.id)).map(message => message.id);
    }
    const updated: string[] = [];
    const errors: Array<{ messageId: string; error: string }> = [];
    for (const id of ids) {
      const message = store.get(id);
      if (!message) {
        errors.push({ messageId: id, error: "Email message not found." });
        continue;
      }
      let outcome: ApplyOutcome;
      if (action === "mark_read" || action === "mark_unread") {
        const unread = action === "mark_unread";
        save(message, { isUnread: unread, openedAt: unread ? undefined : message.openedAt ?? isoNow() });
        outcome = { ok: true };
      } else {
        const command = emailCommandForBulkAction(action) ?? bulkMarkers[action];
        outcome = command
          ? applyCommand(message, command, { conversation: false, until: body.until })
          : { ok: false, error: `The in-memory transport does not run ${action}.` };
      }
      if (outcome.ok) updated.push(id);
      else errors.push({ messageId: id, error: outcome.error });
    }
    return { updatedCount: updated.length, updated, ...(errors.length ? { errors } : {}) };
  }
  async function markEmailMessageOpened(id: string): Promise<{ openedAt: string }> {
    await answer({ area: "mailMessages", operation: "markEmailMessageOpened", args: [id] });
    const message = store.get(id);
    if (!message) throw new ApiError(404, "Could not mark email opened.");
    const openedAt = isoNow();
    save(message, { isUnread: false, openedAt });
    return { openedAt };
  }
  async function reopenEmailInQueue(id: string, queue: "needs_reply" | "to_do") {
    await answer({ area: "mailMessages", operation: "reopenEmailInQueue", args: [id, queue] });
    const message = store.get(id);
    if (!message) throw new ApiError(404, "Could not restore the email.");
    save(message, {}, { disposition: "inbox", queue });
  }
  async function listDoneEmailConversations(limit: number, fallback: string, init: { signal?: AbortSignal }) {
    await answer({ area: "mailMessages", operation: "listDoneEmailConversations", args: [limit, fallback] }, init.signal);
    const messages = [...store.values()].filter(message => mailStatusFor(message.triage) === "done" && !snoozed(message))
      .sort((left, right) => compareInboxMessages(left, right, "newest")).slice(0, limit).map(copy);
    return { messages };
  }
  async function getInboxCountSnapshot(query: InboxQuery, signal?: AbortSignal) {
    await answer({ area: "mailInbox", operation: "getInboxCountSnapshot", args: [copy(query)] }, signal);
    return countsFor(query);
  }
  async function getInboxUnreadCounts() {
    await answer({ area: "mailInbox", operation: "getInboxUnreadCounts", args: [] });
    const unreadCounts = emptyCounts();
    for (const message of store.values()) {
      if (message.isUnread === true && !snoozed(message) && message.direction !== "outgoing") unreadCounts[mailStatusFor(message.triage)]++;
    }
    return unreadCounts;
  }
  async function getGmailSyncHealth() {
    await answer({ area: "mailGmail", operation: "getGmailSyncHealth", args: [] });
    return mailbox.gmail.health ? copy(mailbox.gmail.health) : null;
  }
  async function requestGmailSync(syncOptions: { force?: boolean } = {}) {
    await answer({ area: "mailGmail", operation: "requestGmailSync", args: [syncOptions] });
    return { ok: mailbox.gmail.syncOk, payload: mailbox.gmail.sync ? copy(mailbox.gmail.sync) : null };
  }
  async function permanentDeleteMessages(messageIds: string[]) {
    await answer({ area: "mailGmail", operation: "permanentDeleteMessages", args: [messageIds] });
    for (const id of messageIds) store.delete(id);
  }

  const mailMessages: Partial<Area<"mailMessages">> = {
    queryEmailMessages, runEmailMessageCommand, runBulkMessageAction, markEmailMessageOpened, reopenEmailInQueue, listDoneEmailConversations,
  };
  const mailInbox: Partial<Area<"mailInbox">> = {
    getInboxCountSnapshot,
    getInboxUnreadCounts,
    // Both reads are best-effort in the product and answer null when unavailable.
    getInboxPreferenceFilters: async () => null,
    getInboxStartupPreferences: async () => null,
  };
  const mailGmail: Partial<Area<"mailGmail">> = { getGmailSyncHealth, requestGmailSync, permanentDeleteMessages };
  const proposalById = new Map((options.proposals ?? []).map(packet => [packet.id, copy(packet)]));
  const proposalStore: InMemoryProposals = {
    list: () => [...proposalById.values()].map(copy),
    get: id => { const packet = proposalById.get(id); return packet ? copy(packet) : undefined; },
  };
  const settledProposal = ["approved", "rejected", "superseded"];
  async function decide(proposalId: string, body: Record<string, unknown>) {
    await answer({ area: "proposals", operation: "decide", args: [proposalId, copy(body)] });
    const packet = proposalById.get(proposalId);
    if (!packet) throw new ApiError(404, "Proposal not found.");
    if (settledProposal.includes(packet.status) || body.expectedUpdatedAt !== packet.updatedAt) {
      throw new ApiError(409, "This proposal changed. Reopen it and try again.");
    }
    const action = String(body.action);
    const selected = new Set(Array.isArray(body.selectedMutationIds) ? body.selectedMutationIds as string[] : packet.mutations.map(mutation => mutation.id));
    const rest = packet.mutations.filter(mutation => !selected.has(mutation.id));
    let next: ReviewPacketSummary;
    if (action === "supersede") next = { ...packet, status: "superseded" };
    else if (action === "approve" || action === "approve_selected") next = { ...packet, mutations: rest, status: rest.length ? "partially_approved" : "approved" };
    else if (action === "reject" || action === "reject_selected" || action === "suppress_similar") next = rest.length ? { ...packet, mutations: rest } : { ...packet, status: "rejected" };
    else throw new MemoryTransportUnsupportedError(`proposals.decide ${action}`);
    next = { ...next, updatedAt: isoNow() };
    proposalById.set(proposalId, next);
    return { proposal: copy(next) };
  }
  const proposals: Partial<Area<"proposals">> = { decide };
  // Optional reads: without a history service an item has no history and no email is related to another.
  const todayActions: Partial<Area<"todayActions">> = {
    threadHistory: async () => null,
    relatedThreads: async () => ({ threads: [] }),
  };
  const transport: ProductTransport = {
    today: area("today"),
    updates: area("updates"),
    conversations: area("conversations"),
    chat: area("chat"),
    // Plain, so the optional sender-image and read-with-AI operations read as absent.
    email: {
      message: () => Promise.reject(new MemoryTransportUnsupportedError("email.message")),
      body: () => Promise.reject(new MemoryTransportUnsupportedError("email.body")),
      threadPage: () => Promise.reject(new MemoryTransportUnsupportedError("email.threadPage")),
    },
    mailAccounts: area("mailAccounts"),
    emailTools: area("emailTools"),
    updateActions: area("updateActions"),
    proposals: area("proposals", proposals),
    memory: area("memory"),
    workspaceOps: area("workspaceOps"),
    relationships: area("relationships"),
    todayActions: area("todayActions", todayActions),
    desk: area("desk"),
    app: area("app"),
    projectsApi: area("projectsApi"),
    mailMessages: area("mailMessages", mailMessages),
    mailDrafts: area("mailDrafts"),
    mailLabels: area("mailLabels"),
    mailTriageRules: area("mailTriageRules"),
    mailActionJobs: area("mailActionJobs"),
    mailGmail: area("mailGmail", mailGmail),
    mailInbox: area("mailInbox", mailInbox),
    approvalsApi: area("approvalsApi"),
    workApi: area("workApi"),
    calendarApi: area("calendarApi"),
    scheduleReview: area("scheduleReview"),
    calendarReview: area("calendarReview"),
    ...options.overrides,
  };
  return Object.assign(transport, { mailbox, proposalStore });
}
