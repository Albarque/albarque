import { emailNeedsOlderReview, emailPresentationKey, groupEmailDeliveries } from "@/lib/email-attention";
import type { CompletedEmailRequest } from "@/lib/email-types";
import { emailIdsOf } from "./today-mail-sync";
import { actionsForUpdate, type SharedUpdateAction } from "@/lib/shared-update-actions";
import { activityProposalSources, calendarAlreadyContains, calendarProposalEventKey, calendarProposalScore, emailPrimaryAction, proposalPrimaryAction, retainActivityProposal, selectTodayEmailObligations, todayCalendarColorGroups, todayCalendarConflictKeys, updateFromAutomatedNotice, updatePrimaryAction, type TodayActionKind } from "@/lib/today-activity";
import { matchableCalendarEvents } from "@/lib/calendar-occurrence-match";
import type { TodayFocus, TodaySource } from "@/lib/today-context";
import { addLocalDays, localDateKey, selectTodayCalendarEvents, selectTodayProjectAttention, selectTodayProjectEvents, selectTodayRelationshipFollowUps, selectTodayUpdates, sortTodayCalendarEvents, type TodayCalendarEvent, type TodayGoogleCalendarEvent, type TodayProject, type TodayProjectAttention, type TodayUpdateItem } from "@/lib/today-model";
import { groupTodayThreadRows } from "@/lib/today-thread";
import { defaultScheduleDay, type ScheduleDay } from "@/lib/today-schedule";
import { todayChangeUpdates, todayEmailAction, todayMailDuplicatesWork, todayManualTaskDate, todayManualTaskIsDue, todayRequestWasSaved, todayTaskIsCurrent } from "@/lib/today-sections";
import type { ChatMessage, InboxMessageListItem, ReviewPacketSummary, WorkspaceCalendarItem, WorkspaceContact, WorkspaceTask } from "@/lib/types";
import { observeTodayCard, seeTodayItem, type TodayCard, type TodayState } from "./today-state";
/**
 * The Today projection's reconciliation core: source snapshots in, what Today
 * shows out. Pure and synchronous. Loading and freshness live with the caller.
 */

export const emailKey = emailPresentationKey;
export const proposalKey = (packet: ReviewPacketSummary) => `proposal:${packet.id}`;
export const taskKey = (task: WorkspaceTask) => `task:${task.id}`;
export const projectKey = (project: TodayProjectAttention) =>
  `project:${project.id}:${project.reason === "handoff" ? project.sourceIds?.[0] ?? project.nextStep : ""}`;
export const eventKey = (event: TodayCalendarEvent) => `${event.external ? "google" : "local"}:${event.id}:${event.startsAt}`;
export type TodaySources = {
  now: Date;
  projects: TodayProject[];
  calendarEvents: TodayGoogleCalendarEvent[];
  inboxMessages: InboxMessageListItem[];
  pinnedEmails: InboxMessageListItem[];
  proposals: ReviewPacketSummary[];
  /** Emails the server placed in the same correspondence, by id. */
  emailThreads?: string[][];
  updates?: { messages: ChatMessage[]; readAt: string; dismissedEventIds: string[] };
  updateActions: {
    actions: SharedUpdateAction[];
    hiddenMessageIds: string[];
    knownMessageIds?: string[];
    ready: boolean;
    error: boolean;
  };
  workspace: { tasks: WorkspaceTask[]; calendarItems: WorkspaceCalendarItem[]; contacts: WorkspaceContact[] };
  /** The User's own Today state. Absent until it has been read. */
  state?: TodayState;
};
const relationshipFollowUpIdPrefix = "relationship-follow-up:";
/**
 * The projection names a Relationship follow-up event by the Relationship; the
 * page words it ("Follow up: Clara") and this puts the schedule back in order
 * by the words shown, as it has always been.
 */
export function wordFollowUps(events: TodayCalendarEvent[], word: (relationship: string) => string) {
  return sortTodayCalendarEvents(events.map(event =>
    event.id.startsWith(relationshipFollowUpIdPrefix) ? { ...event, title: word(event.title) } : event));
}
/**
 * What a project row says for the purpose of telling a request from mail that
 * asks for the same thing: the saved next step, or the milestone. A project
 * that has none says nothing here, so no email can duplicate it.
 */
const projectActionKey = (project: TodayProjectAttention) =>
  project.reason === "milestone" ? project.detail : project.reason === "handoff" ? project.nextStep : "";
/** A completed focus assessment and the source revisions it reviewed. */
export type TodayFocusReview = { assessment?: TodayFocus; reviewedSources: TodaySource[] };
export type TodayProjection = {
  day: string;
  projectAttention: TodayProjectAttention[];
  manualTasks: WorkspaceTask[];
  updateTasks: WorkspaceTask[];
  /** Keys of the Do next rows, before ordering. */
  visibleWorkIds: string[];
  schedule: TodayCalendarEvent[];
  scheduleTomorrow: TodayCalendarEvent[];
  defaultScheduleDay: ScheduleDay;
  groupedInbox: InboxMessageListItem[];
  visibleMail: InboxMessageListItem[];
  olderEmails: InboxMessageListItem[];
  activeProposals: ReviewPacketSummary[];
  /** Curated Updates for today, including ones that do not earn a row. */
  previewUpdates: ChatMessage[];
  /** Updates that earn a row, in preview order. */
  visibleUpdates: ChatMessage[];
  latestUpdates: TodayUpdateItem[];
  updateRows: Map<string, TodayActionKind>;
  /** The Proposal an Update row stands for, by Update id. */
  proposalByUpdate: Map<string, ReviewPacketSummary>;
  colorGroups: ReturnType<typeof todayCalendarColorGroups>;
  /** One entry per correspondence with mail or Proposals: the key of its only row, then every key that row stands for. */
  threadRows: Map<string, string[]>;
  mailIds: string[];
  updatesReadAt?: string;
  focusSources: TodaySource[];
  doNextCount: number;
  /** Email and Proposal attention available to the Manager greeting before Activity loads. */
  needsActionCount: number;
  unseen: Record<TodayCard, string[]>;
  unseenTotal: number;
};
type Draft = ReturnType<typeof draft>;
const drafts = new WeakMap<TodaySources, Draft>();
function draftFor(sources: TodaySources) {
  let value = drafts.get(sources);
  if (!value) drafts.set(sources, value = draft(sources));
  return value;
}
/** Everything that does not depend on the focus assessment. */
function draft(sources: TodaySources) {
  const { now, state, workspace } = sources;
  const { tasks, calendarItems, contacts } = workspace;
  const pinned = state?.pinned, done = state?.done, dismissed = state?.dismissed;

  const projectAttention = selectTodayProjectAttention(sources.projects, now);
  // Overdue follow-ups belong to today only; tomorrow lists just the ones due then.
  const scheduleFor = (date: Date, includeOverdue = false) => sortTodayCalendarEvents([
    ...selectTodayCalendarEvents(calendarItems, sources.calendarEvents, date),
    ...selectTodayProjectEvents(sources.projects, calendarItems, date),
    ...selectTodayRelationshipFollowUps(contacts, date, contact => contact.label, { includeOverdue }),
  ]);
  const schedule = scheduleFor(now, true);

  const savedRequests = tasks.filter(task =>
    task.sourceType === "update" && task.sourceId && task.sourceEmailMessageId &&
    (task.status === "open" || task.status === "in_progress" || task.status === "done"));
  const updateTasks = tasks.filter(task =>
    task.sourceType === "update" && (todayTaskIsCurrent(task, now) ||
      ((task.status === "open" || task.status === "in_progress") && pinned?.[taskKey(task)])));
  const manualTasks = tasks.filter(task =>
    (!task.sourceType || task.sourceType === "note") && (todayManualTaskIsDue(task, now) ||
      (task.sourceType === "note" && !todayManualTaskDate(task) && todayTaskIsCurrent(task, now)) ||
      (pinned?.[taskKey(task)] && todayTaskIsCurrent(task, now))))
    .sort((a, b) => (todayManualTaskDate(a) ?? "").localeCompare(todayManualTaskDate(b) ?? "") ||
      b.updatedAt.localeCompare(a.updatedAt));
  const workIds = [
    ...projectAttention.filter(project => !project.conflictReply).map(projectKey), ...manualTasks.map(taskKey), ...updateTasks.map(taskKey),
  ];
  const activeWorkIds = workIds.filter(id => !dismissed?.[id] && !done?.[id]);

  const groupedInbox = groupEmailDeliveries([...sources.inboxMessages, ...sources.pinnedEmails]);
  const shortlist = selectTodayEmailObligations(groupedInbox, now, state,
    message => todayRequestWasSaved(message, savedRequests));
  const olderEmails = groupedInbox.filter(message => emailNeedsOlderReview(message, now, state));

  // Declined events and instances of a recurring series do not show that a proposed one-off is already booked.
  const activityCalendar = [...calendarItems, ...matchableCalendarEvents(sources.calendarEvents)];
  const seen = new Set<string>();
  const retainedProposals = sources.proposals.filter(packet => {
    const identity = packet.canonicalIdentityKey || packet.id;
    if (seen.has(identity) || done?.[proposalKey(packet)] || dismissed?.[proposalKey(packet)] ||
        !retainActivityProposal(packet, now, Boolean(pinned?.[proposalKey(packet)]), activityCalendar)) return false;
    seen.add(identity);
    return true;
  });
  const bestByCalendarEvent = new Map<string, ReviewPacketSummary>();
  for (const packet of retainedProposals) {
    const key = calendarProposalEventKey(packet);
    if (!key) continue;
    const current = bestByCalendarEvent.get(key);
    if (!current) {
      bestByCalendarEvent.set(key, packet);
      continue;
    }
    const nextScore = calendarProposalScore(packet, Boolean(pinned?.[proposalKey(packet)]));
    const currentScore = calendarProposalScore(current, Boolean(pinned?.[proposalKey(current)]));
    const better = nextScore.findIndex((value, index) => value !== currentScore[index]);
    if (better !== -1 && nextScore[better] > currentScore[better]) bestByCalendarEvent.set(key, packet);
  }
  const activeProposals = retainedProposals.filter(packet => {
    const key = calendarProposalEventKey(packet);
    return !key || bestByCalendarEvent.get(key) === packet;
  });

  const focusSources: TodaySource[] = [
    ...projectAttention.filter(item => activeWorkIds.includes(projectKey(item))).map(item => ({ key: projectKey(item), kind: "project" as const, id: item.id, version: item.updatedAt })),
    ...updateTasks.filter(item => activeWorkIds.includes(taskKey(item))).map(item => ({ key: taskKey(item), kind: "task" as const, id: item.id, version: item.updatedAt })),
    ...shortlist.map(item => ({ key: emailKey(item), kind: "email" as const, id: item.id, version: item.updatedAt ?? item.conversationActivityAt ?? item.receivedAt })),
  ].slice(0, 60);

  return {
    day: localDateKey(now)!,
    projectAttention, manualTasks, updateTasks, savedRequests, activeWorkIds,
    schedule, scheduleTomorrow: scheduleFor(addLocalDays(now, 1)), defaultScheduleDay: defaultScheduleDay(schedule, now),
    groupedInbox, shortlist, olderEmails, activityCalendar, activeProposals, focusSources,
    latestUpdatesUnfiltered: sources.updates
      ? selectTodayUpdates(sources.updates.messages, sources.updates.readAt, sources.updates.dismissedEventIds, true)
      : [],
  };
}
/** The shortlist the focus assessment reviews. It never depends on a previous assessment. */
export function todayFocusSources(sources: TodaySources) {
  return draftFor(sources).focusSources;
}
/** Reconcile the Today sources into the rows, counts and unseen ids Today shows. */
export function reconcileToday(sources: TodaySources, focus?: TodayFocusReview): TodayProjection {
  const base = draftFor(sources);
  const { now, state, updateActions } = sources;
  const { projectAttention, updateTasks, activeWorkIds, activeProposals, activityCalendar } = base;
  const pinned = state?.pinned;
  const assessment = focus?.assessment;

  const savedWorkKeys = new Set(base.savedRequests.map(taskKey));
  const visibleWorkIds = assessment
    ? activeWorkIds.filter(key => savedWorkKeys.has(key) || pinned?.[key] ||
      !focus.reviewedSources.some(source => source.key === key) || assessment.work.some(row => row.key === key))
    : activeWorkIds;

  const selectedWork = [
    ...projectAttention.filter(item => visibleWorkIds.includes(projectKey(item))).map(item => ({ title: projectActionKey(item), emailIds: item.sourceIds ?? [] })),
    ...updateTasks.filter(item => visibleWorkIds.includes(taskKey(item))).map(item => ({ title: item.title, emailIds: item.sourceEmailMessageId ? [item.sourceEmailMessageId] : [] })),
  ];
  const taskProposals = activeProposals.filter(packet =>
    packet.mutations.some(mutation => mutation.kind === "create_task" || mutation.kind === "update_task"));
  const calendarEdits = activeProposals.filter(packet => packet.mutations.some(mutation => mutation.kind === "update_calendar_item"));
  const workProposals = [...taskProposals, ...calendarEdits];
  const proposalTaskSources = new Set(workProposals.flatMap(activityProposalSources));
  const proposalTaskIds = new Set(workProposals.map(packet => packet.id));
  // Prioritization must not hide unfinished requests: mail is never filtered by the assessment.
  const visibleMail = base.shortlist.filter(message => !todayMailDuplicatesWork(message, selectedWork) &&
    (emailPrimaryAction(message) === "reply" || !(
      (message.workPacketId && proposalTaskIds.has(message.workPacketId)) ||
      [message.id, ...(message.deliveryCopies ?? []).map(copy => copy.id)].some(id => proposalTaskSources.has(id))
    )));

  const previewUpdates = todayChangeUpdates(sources.updates?.messages ?? [], [
    ...selectedWork,
    ...visibleMail.map(message => ({ title: todayEmailAction(message), emailIds: [message.id, ...(message.deliveryCopies ?? []).map(copy => copy.id)] })),
  ], updateTasks.filter(task => visibleWorkIds.includes(taskKey(task))).flatMap(task => task.sourceId ? [task.sourceId] : []),
  now, updateActions.actions).filter(message => !updateActions.hiddenMessageIds.includes(message.id));

  const activeProposalMap = new Map(activeProposals.map(packet => [packet.id, packet]));
  const proposalByUpdate = new Map<string, ReviewPacketSummary>();
  for (const message of previewUpdates) {
    const action = actionsForUpdate(message, updateActions.actions)
      .find(action => action.state === "review" && activeProposalMap.has(action.proposalId));
    if (action) proposalByUpdate.set(message.id, activeProposalMap.get(action.proposalId)!);
  }

  const updateRows = new Map<string, TodayActionKind>();
  const representedProposalIds = new Set<string>();
  const conflictKeys = new Set<string>();
  for (const message of previewUpdates) {
    if (message.recurringPublication) {
      updateRows.set(message.id, "task");
      continue;
    }
    const calendarConflict = todayCalendarConflictKeys(message, now);
    // A refreshed schedule review may already have a dismissed proposal on the server.
    if (message.updateFinding?.calendarReview && !updateActions.ready &&
        !updateActions.knownMessageIds?.includes(message.id)) continue;
    if (!calendarConflict.length && !(updateActions.ready || updateActions.error || updateActions.knownMessageIds?.includes(message.id))) continue;
    const linked = actionsForUpdate(message, updateActions.actions);
    const packet = proposalByUpdate.get(message.id);
    if (message.calendarGap && !packet && calendarAlreadyContains(activityCalendar, message.calendarGap.event, message.calendarGap.event.timeZone)) continue;
    if (packet && representedProposalIds.has(packet.id)) continue;
    const kind = updatePrimaryAction(message, updateActions.actions, now);
    if (kind === "conflict") {
      if (calendarConflict.every(key => conflictKeys.has(key))) continue;
      calendarConflict.forEach(key => conflictKeys.add(key));
    } else if (kind === "task") {
      // A next step from an update that is due later today; nothing else represents it.
    } else if (kind !== "proposal" || (!packet && linked.length > 0)) {
      continue;
    } else if (updateFromAutomatedNotice(message) && !message.calendarGap &&
        !packet?.mutations.some(mutation => mutation.calendarItem)) {
      // A company or system notice reaches Today only as a dated event; otherwise it stays in Updates.
      continue;
    }
    if (packet) representedProposalIds.add(packet.id);
    updateRows.set(message.id, kind === "conflict" || !packet ? kind : proposalPrimaryAction(packet));
  }

  const latestUpdates = base.latestUpdatesUnfiltered.filter(item => updateRows.has(item.id));
  const visibleUpdates = previewUpdates.filter(message => updateRows.has(message.id));
  const mailIds = [...visibleMail.map(emailKey), ...activeProposals.map(proposalKey)];
  // One correspondence is one row: the reply it needs and the Proposals it led to are not separate items.
  const threadRows = groupTodayThreadRows([
    ...visibleMail.map(message => ({ key: emailKey(message), kind: "email" as const, emailIds: emailIdsOf(message),
      at: message.conversationActivityAt ?? message.receivedAt })),
    ...activeProposals.map(packet => ({ key: proposalKey(packet), kind: "proposal" as const,
      emailIds: activityProposalSources(packet), at: packet.updatedAt })),
  ], sources.emailThreads ?? []);

  // A Proposal inside an email's row is new with that row, not with the Update that mentions it.
  const absorbed = new Set([...threadRows].flatMap(([lead, members]) => members.filter(key => key !== lead)));
  // Other mounted views may observe a different shortlist. Count only rows
  // belonging to this view; shared storage owns acknowledgment, not layout.
  const visibleByCard: Partial<Record<TodayCard, string[]>> = {
    work: visibleWorkIds,
    mail: mailIds.filter(id => !id.startsWith("proposal:") || absorbed.has(id) || !representedProposalIds.has(id.slice("proposal:".length))),
    updates: latestUpdates.filter(item => {
      const packet = proposalByUpdate.get(item.id);
      return !packet || !absorbed.has(proposalKey(packet));
    }).map(item => item.id),
  };
  const unseenFor = (card: TodayCard) => {
    const snapshot = state?.cards[card];
    if (snapshot?.day !== base.day) return [];
    const visible = visibleByCard[card];
    return visible ? snapshot.unseen.filter(id => visible.includes(id)) : snapshot.unseen;
  };
  // A row with several new parts is still one new item.
  const unseenMail = new Set(unseenFor("mail"));
  const unseenRows = [...threadRows].flatMap(([lead, members]) => members.some(key => unseenMail.has(key)) ? [lead] : []);
  const unseen = { work: unseenFor("work"), mail: base.day === state?.cards.mail?.day ? unseenRows : unseenFor("mail"), schedule: unseenFor("schedule"), updates: unseenFor("updates") };

  return {
    day: base.day,
    projectAttention, manualTasks: base.manualTasks, updateTasks, visibleWorkIds,
    schedule: base.schedule, scheduleTomorrow: base.scheduleTomorrow, defaultScheduleDay: base.defaultScheduleDay,
    groupedInbox: base.groupedInbox, visibleMail, olderEmails: base.olderEmails, activeProposals,
    previewUpdates, visibleUpdates, latestUpdates, updateRows, proposalByUpdate,
    colorGroups: todayCalendarColorGroups(visibleUpdates, now),
    threadRows,
    mailIds, updatesReadAt: sources.updates?.readAt, focusSources: base.focusSources,
    doNextCount: visibleWorkIds.length,
    needsActionCount: threadRows.size + projectAttention.filter(project => project.conflictReply).length,
    unseen, unseenTotal: unseen.work.length + unseen.mail.length + unseen.updates.length,
  };
}
/** Activity uses a Proposal's key even when its supporting Update supplies the row. */
export function projectTodayActivity(projection: TodayProjection, completed: CompletedEmailRequest[]) {
  const completedIds = new Set(completed.map(request => request.id));
  const confirmedToday = completed.filter(request => localDateKey(request.completedAt) === projection.day);
  const confirmedEarlier = completed.filter(request => {
    const day = localDateKey(request.completedAt);
    return day && day < projection.day;
  });
  const unreadMail = new Set(projection.unseen.mail);
  const unreadUpdates = new Set(projection.unseen.updates);
  const proposalsByKey = new Map(projection.activeProposals.map(packet => [proposalKey(packet), packet]));
  const settled = new Set(projection.visibleMail
    .filter(message => emailIdsOf(message).some(id => completedIds.has(id))).map(emailKey));
  // A settled email no longer leads its correspondence; the next open part takes the row.
  const threads = new Map([...projection.threadRows].flatMap(([, members]) => {
    const open = members.filter(key => !settled.has(key));
    return open.length ? [[open[0], open] as const] : [];
  }));
  const represented = new Set([...threads].flatMap(([lead, members]) => members.filter(key => key !== lead)));
  const proposalsOf = (key: string) => (threads.get(key) ?? []).flatMap(member => proposalsByKey.get(member) ?? []);
  const unreadRow = (key: string) => (threads.get(key) ?? [key]).some(member => unreadMail.has(member)) ||
    [...projection.threadRows].some(([lead, members]) => unreadMail.has(lead) && members.includes(key));
  const mail = projection.visibleMail
    .filter(message => threads.has(emailKey(message)))
    .map(message => {
      const key = emailKey(message);
      return { message, key, unread: unreadRow(key), members: threads.get(key)!, proposals: proposalsOf(key) };
    });
  type Row = { key: string; unread: boolean; members?: string[]; proposals?: ReviewPacketSummary[] } & (
    | { type: "proposal"; proposal: ReviewPacketSummary }
    | { type: "color"; groupKey: string }
    | { type: "update"; message: ChatMessage; proposal?: ReviewPacketSummary; kind: TodayActionKind; operation?: string; urgent: boolean; presentsCalendarProposal: boolean }
  );
  const rows = new Map<string, Row>();
  for (const proposal of projection.activeProposals) {
    const key = proposalKey(proposal);
    if (represented.has(key)) continue;
    rows.set(key, { key, type: "proposal", proposal, unread: unreadRow(key), members: threads.get(key), proposals: proposalsOf(key) });
  }
  const groupedMessages = new Set<string>();
  for (const [groupKey, group] of projection.colorGroups) {
    const key = `calendar-color:${groupKey}`;
    rows.set(key, { key, type: "color", groupKey, unread: group.some(({ message }) => unreadUpdates.has(message.id)) });
    for (const { message } of group) groupedMessages.add(message.id);
  }
  for (const message of projection.visibleUpdates) {
    if (groupedMessages.has(message.id)) continue;
    const proposal = projection.proposalByUpdate.get(message.id);
    const key = proposal ? proposalKey(proposal) : `update:${message.id}`;
    // The email this Proposal came from already has the row.
    if (represented.has(key)) continue;
    const identityConflict = proposal && proposalPrimaryAction(proposal) === "conflict";
    const updateKind = projection.updateRows.get(message.id)!;
    const finding = message.updateFinding;
    let operation = finding?.calendarComparison?.kind === "color" ? "calendar_color"
      : finding?.calendarReview || finding?.scheduleRisks?.length ? "schedule_conflict"
      : message.calendarGap ? "create_calendar_item" : undefined;
    if (identityConflict) operation = "identity_conflict";
    else if (proposal?.mutations.length === 1) operation = proposal.mutations[0].kind;
    rows.set(key, {
      key, type: "update", message, proposal, unread: unreadUpdates.has(message.id), members: threads.get(key), proposals: proposalsOf(key),
      kind: identityConflict ? "conflict" : updateKind,
      operation,
      presentsCalendarProposal: updateKind === "proposal" && !identityConflict && proposal?.mutations.length === 1 &&
        proposal.mutations[0].kind === "create_calendar_item",
      urgent: Boolean(finding?.urgent || message.proactive?.highlight?.urgent || proposal?.priority === "high"),
    });
  }
  const openCount = mail.length + rows.size + projection.projectAttention.filter(project => project.conflictReply).length;
  return { confirmedToday, confirmedEarlier, mail, rows: [...rows.values()], openCount };
}
/**
 * Record what the projection currently shows in the User's Today state, so new
 * rows can be told from acknowledged ones. A card is observed only once the
 * sources behind it have settled without error.
 */
export function observeTodayProjection(
  state: TodayState,
  projection: TodayProjection,
  settled: Record<TodayCard, boolean>,
) {
  const { day } = projection;
  let next = state;
  if (settled.work) next = observeTodayCard(next, "work", day, projection.visibleWorkIds);
  if (settled.mail) next = observeTodayCard(next, "mail", day, projection.mailIds);
  if (settled.schedule) next = observeTodayCard(next, "schedule", day, projection.schedule.map(eventKey));
  if (settled.updates) {
    const readTime = Date.parse(projection.updatesReadAt ?? "") || 0;
    const ids = projection.latestUpdates.map(item => item.id);
    const unread = new Set(projection.latestUpdates.filter(item => {
      const message = projection.previewUpdates.find(message => message.id === item.id);
      return message?.updateThread ? !message.updateThread.read : Date.parse(item.createdAt) > readTime;
    }).map(item => item.id));
    next = observeTodayCard(next, "updates", day, ids, [...unread]);
    // Action state may make a row visible after its server read marker arrived.
    for (const id of ids) if (!unread.has(id)) next = seeTodayItem(next, "updates", id);
  }
  return next;
}
