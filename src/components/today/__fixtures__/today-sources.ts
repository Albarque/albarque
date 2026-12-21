import { memoryInboxMessage } from "@/lib/product-transport/memory";
import type { CompletedEmailRequest } from "@/lib/email-types";
import type { SharedUpdateAction } from "@/lib/shared-update-actions";
import type { TodayProject } from "@/lib/today-model";
import type { ChatMessage, InboxMessageListItem, ReviewPacketSummary, WorkspaceTask } from "@/lib/types";
import type { TodaySources } from "../today-projection";
import type { TodayState } from "../today-state";
/**
 * One realistic Today for tests: pinned requests and a draft reply, calendar and contact
 * Proposals (one from a thread's email, two siblings for one event), project hand-offs, to-dos,
 * Updates (a recurring publication, a colour pair, a calendar gap, one presenting a Proposal),
 * the User's Done, Dismissed and pins, and confirmed requests. Times are local, so the fixture
 * means the same day in every time zone.
 */

/** 9:00 local on Wednesday 16 December 2026, the fixture's "now". */
export const fixtureNow = new Date(2026, 11, 16, 9, 0, 0);
/** A local time `days` from the fixture's day, as an ISO string. */
export const localAt = (days: number, hour: number, minute = 0) => new Date(2026, 11, 16 + days, hour, minute).toISOString();
const localDay = (days: number) => {
  const date = new Date(2026, 11, 16 + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
export const fixtureDay = localDay(0);

export function fixtureMail(): InboxMessageListItem[] {
  return [
    memoryInboxMessage({
      id: "m-venue", accountId: "acct-1", conversationHeadId: "thread-venue", isPinned: true,
      sender: "Ana Silva <ana@studio.example>", fromEmail: "ana@studio.example", subject: "Venue for the launch",
      receivedAt: localAt(0, 8), preview: "Could you confirm the venue by Thursday?",
      triage: { queue: "needs_reply", priority: "high", suggestedAction: "Reply to Ana with the venue choice", summary: "Ana needs the venue." },
    }),
    memoryInboxMessage({
      id: "m-invoice", accountId: "acct-1", deliveryKey: "inv-4411", isPinned: true,
      deliveryCopies: [{ id: "m-invoice-copy", accountId: "acct-2", isUnread: false, workflowState: "important" }],
      sender: "Northwind Billing <billing@northwind.example>", fromEmail: "billing@northwind.example", subject: "Invoice 4411",
      receivedAt: localAt(-1, 15),
      triage: { queue: "to_do", priority: "medium", suggestedAction: "Pay invoice 4411", dueAt: localDay(1), summary: "Invoice due tomorrow." },
    }),
    memoryInboxMessage({
      id: "m-dinner", accountId: "acct-1", conversationHeadId: "thread-dinner", isPinned: true,
      sender: "Kenji <kenji@friends.example>", fromEmail: "kenji@friends.example", subject: "Re: Dinner",
      receivedAt: localAt(0, 7),
      triage: { queue: "review", priority: "low", suggestedAction: "Read if useful", summary: "Kenji says thanks." },
      openRequest: { messageId: "m-dinner-earlier", queue: "needs_reply", subject: "Dinner", sender: "Kenji", receivedAt: localAt(-1, 20), suggestedAction: "Confirm the dinner time" },
    }),
    memoryInboxMessage({
      id: "m-unsorted", accountId: "acct-1", isPinned: true,
      sender: "Mori Office <office@mori.example>", fromEmail: "office@mori.example", subject: "Lease renewal papers",
      receivedAt: localAt(0, 6),
      triage: { queue: "to_do", priority: "medium", source: "fallback", reviewState: "delayed", suggestedAction: "Complete the requested action or turn it into a task" },
    }),
    memoryInboxMessage({
      id: "m-draft", accountId: "acct-1", conversationHeadId: "thread-quote", isPinned: true, replyState: "draft_ready",
      sender: "Lee <lee@client.example>", fromEmail: "lee@client.example", subject: "Quote for the shoot",
      receivedAt: localAt(-1, 11), attachments: [{ id: "a1", filename: "brief.pdf", mimeType: "application/pdf", size: 1200 }] as never,
      triage: { queue: "needs_reply", priority: "medium", suggestedAction: "Send Lee the quote", summary: "Lee wants a quote." },
    }),
  ];
}

const calendarMutation = (id: string, kind: string, item: Record<string, unknown>) =>
  kind === "update_calendar_item" ? { id, kind, patch: item } : { id, kind, calendarItem: item };
function packet(input: Partial<ReviewPacketSummary> & Pick<ReviewPacketSummary, "id" | "title" | "mutations">): ReviewPacketSummary {
  return { summary: "", reason: "", status: "pending", updatedAt: localAt(0, 7), ...input } as ReviewPacketSummary;
}
export function fixtureProposals(): ReviewPacketSummary[] {
  return [
    packet({
      id: "p-walkthrough", title: "Create calendar item: Venue walkthrough", summary: "Walk the venue with Ana.", updatedAt: localAt(0, 8, 5),
      source: { type: "email", email: { id: "m-venue", sender: "ana@studio.example", subject: "Venue for the launch", summary: "", preview: "", receivedAt: localAt(0, 8) } },
      mutations: [calendarMutation("mu-walk", "create_calendar_item", { title: "Venue walkthrough", startsAt: localAt(2, 14), endsAt: localAt(2, 15) })] as never,
    }),
    packet({
      id: "p-review", title: "Invitation: Design review", summary: "Design review with the studio.", priority: "high", updatedAt: localAt(0, 6),
      source: { type: "email", messageId: "m-review-invite" },
      mutations: [calendarMutation("mu-review", "create_calendar_item", { title: "Invitation: Design review", startsAt: localDay(2), allDay: true, location: "Studio" })] as never,
    }),
    packet({
      id: "p-review-sibling", title: "Invitation: Design review", summary: "Same event, from the reminder.", updatedAt: localAt(0, 5),
      source: { type: "email", messageId: "m-review-reminder" },
      mutations: [calendarMutation("mu-review-2", "create_calendar_item", { title: "Invitation: Design review", startsAt: localDay(2), allDay: true })] as never,
    }),
    packet({
      id: "p-sync", title: "Update calendar item: Team sync", summary: "Move the sync to 10:00.", updatedAt: localAt(-1, 18),
      mutations: [calendarMutation("mu-sync", "update_calendar_item", { title: "Team sync", startsAt: localAt(1, 10) })] as never,
    }),
    packet({
      id: "p-contact", title: "Update contact: Ana Silva", summary: "Two phone numbers.", updatedAt: localAt(0, 4),
      identityConflicts: [{ field: "phone" }] as never,
      mutations: [{ id: "mu-contact", kind: "update_contact" }] as never,
    }),
    packet({
      id: "p-done", title: "Create calendar item: Old meeting", updatedAt: localAt(-1, 9),
      mutations: [calendarMutation("mu-old", "create_calendar_item", { title: "Old meeting", startsAt: localAt(3, 9) })] as never,
    }),
  ];
}

export function fixtureProjects(): TodayProject[] {
  const project = (input: Partial<TodayProject> & Pick<TodayProject, "id" | "title">): TodayProject =>
    ({ kind: "other", status: "active", goalIds: [], summary: "", updatedAt: localAt(-1, 12), handoff: null, ...input }) as TodayProject;
  return [
    project({ id: "proj-quote", title: "Spring shoot", updatedAt: localAt(-1, 16),
      handoff: { state: "your_turn", status: "Client sent a revised scope", nextStep: "Send the revised quote", sourceIds: ["m-scope"] } }),
    project({ id: "proj-review", title: "Brand refresh",
      handoff: { state: "needs_review", status: "Review the new moodboard", nextStep: null, sourceIds: [] } }),
    project({ id: "proj-clash", title: "Podcast", updatedAt: localAt(0, 3),
      handoff: { state: "your_turn", status: "Ben and Cara disagree on the date", nextStep: "Pick a recording date", sourceIds: ["m-clash"], conflictReply: { messageId: "m-clash", sender: "Ben" } } }),
    project({ id: "proj-target", title: "Website", targetAt: localDay(-2) }),
  ];
}

export function fixtureTasks(): WorkspaceTask[] {
  const task = (input: Partial<WorkspaceTask> & Pick<WorkspaceTask, "id" | "title">): WorkspaceTask =>
    ({ status: "open", updatedAt: localAt(-1, 10), ...input });
  return [
    task({ id: "t-tax", title: "File the quarterly tax form", deadlineDate: fixtureDay }),
    task({ id: "t-note", title: "Draft the newsletter outline", sourceType: "note", sourceId: "note-1", updatedAt: localAt(-1, 9) }),
    task({ id: "t-update", title: "Call the printer", sourceType: "update", sourceId: "u-old", status: "in_progress" }),
    task({ id: "t-inbox", title: "Book the van", sourceEmailMessageId: "m-van", deadlineDate: localDay(-1) }),
    task({ id: "t-pinned", title: "Renew the domain", deadlineDate: localDay(9) }),
    task({ id: "t-done-update", title: "Send the deck", sourceType: "update", sourceId: "u-deck", status: "done", completedAt: localAt(-1, 17) }),
    task({ id: "t-done-manual", title: "Pay rent", deadlineDate: localDay(-2), status: "done", completedAt: localAt(0, 7, 30) }),
    task({ id: "t-done-plan", title: "Plan step", sourceType: "plan", status: "done", completedAt: localAt(0, 6) }),
  ];
}

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
function update(input: Partial<ChatMessage> & Pick<ChatMessage, "id">): ChatMessage {
  return { role: "assistant", body: "", createdAt: localAt(0, 6), ...input } as ChatMessage;
}
const finding = (input: Partial<NonNullable<ChatMessage["updateFinding"]>>) =>
  ({ id: "f", summary: "", significance: "", nextStep: "", urgent: false, sources: [], ...input }) as NonNullable<ChatMessage["updateFinding"]>;
const colour = (key: string, startsAt: string) => ({
  kind: "color" as const, key, retainedId: key, fields: [], preserveNotes: "", warnings: [], schemeVersion: "1", manualColor: false,
  suggestedCategory: "fitness", suggestedColorId: "2", suggestedColor: "#33b679",
  events: [{ id: key, title: "Gym", startsAt, endsAt: startsAt, colorId: "5", canEdit: true }],
});
export function fixtureUpdates(): ChatMessage[] {
  return [
    update({ id: "u-scan", createdAt: localAt(0, 5), recurringPublication: { taskId: uuid(1), runId: uuid(2) },
      updateFinding: finding({ id: "f-scan", summary: "Your weekly market scan is ready." }) }),
    update({ id: "u-gym-1", createdAt: localAt(0, 4), updateFinding: finding({ id: "f-gym-1", summary: "Gym uses another colour.", calendarComparison: colour("gym-1", localAt(1, 18)) as never }) }),
    update({ id: "u-gym-2", createdAt: localAt(0, 4, 30), updateFinding: finding({ id: "f-gym-2", summary: "Gym uses another colour.", calendarComparison: colour("gym-2", localAt(3, 18)) as never }) }),
    update({ id: "u-ferry", createdAt: localAt(0, 3), body: "Your ferry ticket is for Saturday. Would you like me to add it?",
      calendarGap: { sourceId: "m-ferry", sourceVersion: "1", event: { title: "Ferry to Oshima", startsAt: localAt(3, 7), location: "Takeshiba", timeZone: "Asia/Tokyo" } } }),
    update({ id: "u-review", createdAt: localAt(0, 6, 30),
      proactive: { eventId: "e-review", sourceMessageId: "m-review-invite", sender: "studio@design.example", receivedAt: localAt(0, 6),
        highlight: { kind: "development", summary: "The studio invited you to a design review.", significance: "", nextStep: "", replyAppropriate: false, evidence: [], urgent: true } } }),
  ];
}
export function fixtureUpdateActions(): SharedUpdateAction[] {
  return [{ id: "a-review", proposalId: "p-review", title: "Design review", kind: "calendar", state: "review", sourceIds: ["m-review-invite"] } as SharedUpdateAction];
}

export function fixtureState(): TodayState {
  return {
    pinned: { "task:t-pinned": true, "proposal:p-sync": true },
    done: {
      "proposal:p-done": { key: "proposal:p-done", card: "mail", title: "Old meeting", completedAt: localAt(-1, 9) },
      "project:proj-legacy:": true,
      "email:m-paid": { key: "email:m-paid", card: "mail", title: "Pay the deposit", emailId: "m-paid", emailIds: ["m-paid"], queue: "to_do", completedAt: localAt(0, 8, 30) },
      "email:delivery:gone": { key: "email:delivery:gone", card: "mail", title: "Sign the form", completedAt: localAt(-2, 9) },
      "task:t-hidden": { key: "task:t-hidden", card: "work", title: "Hidden twice", completedAt: localAt(-1, 8) },
    },
    dismissed: {
      "task:t-hidden": { key: "task:t-hidden", card: "work", title: "Hidden twice", dismissedAt: localAt(-1, 9) },
      "email:m-spam": { key: "email:m-spam", card: "mail", title: "Win a prize", emailId: "m-spam", dismissedAt: localAt(0, 5) },
      "proposal:p-gone": { key: "proposal:p-gone", card: "mail", title: "Old proposal", dismissedAt: localAt(-3, 9) },
    },
    cards: {
      mail: { day: fixtureDay, ids: ["email:m-venue", "proposal:p-walkthrough", "email:m-dinner", "proposal:p-contact"], unseen: ["proposal:p-walkthrough", "email:m-dinner", "proposal:p-contact"], seen: ["email:m-venue"] },
      work: { day: fixtureDay, ids: ["task:t-tax", "task:t-note"], unseen: ["task:t-note"], seen: ["task:t-tax"] },
      updates: { day: fixtureDay, ids: ["u-gym-1", "u-scan"], unseen: ["u-gym-1"], seen: ["u-scan"] },
    },
  };
}

export function fixtureCompleted(): CompletedEmailRequest[] {
  return [
    { id: "m-signed", title: "Sign the venue contract", queue: "to_do", confirmationId: "m-signed-reply", completedAt: localAt(0, 7, 45), reason: "Confirmed by reply." },
    { id: "m-answered", title: "Answer Rui about dates", queue: "needs_reply", confirmationId: "m-answered-reply", completedAt: localAt(-1, 19), reason: "Sent." },
    { id: "m-unsorted", title: "Lease renewal papers", queue: "to_do", confirmationId: "m-unsorted-reply", completedAt: localAt(0, 8, 50), reason: "Sent." },
  ];
}

export function fixtureSources(overrides: Partial<TodaySources> = {}): TodaySources {
  return {
    now: fixtureNow,
    projects: fixtureProjects(),
    calendarEvents: [],
    inboxMessages: fixtureMail(),
    pinnedEmails: [],
    proposals: fixtureProposals(),
    emailThreads: [],
    updates: { messages: fixtureUpdates(), readAt: localAt(-1, 0), dismissedEventIds: [] },
    updateActions: { actions: fixtureUpdateActions(), hiddenMessageIds: [], ready: true, error: false },
    workspace: { tasks: fixtureTasks(), calendarItems: [], contacts: [] },
    state: fixtureState(),
    ...overrides,
  };
}
