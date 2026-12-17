import { updateMessageText } from "./update-message";
import { isTicketConfirmation } from "./ticket-calendar";
import type { ProjectHandoff } from "./project-correspondence";
import { relationshipFollowUpDate } from "./relationship-follow-ups";
import type { ChatMessage, ReviewPacketSummary, WorkspaceCalendarItem, WorkspaceContact, WorkspaceProject } from "./types";
export type TodayGoogleCalendarEvent = {
  id: string;
  title: string;
  startsAt: string;
  endsAt?: string;
  allDay: boolean;
  location?: string;
  description?: string;
  htmlLink?: string;
  icalUid?: string;
  albarqueEvent: boolean;
  /** The user declined this event. */
  declined?: boolean;
  /** The recurring series this event is one instance of. */
  seriesId?: string;
};
export type TodayCalendarEvent = {
  id: string;
  title: string;
  startsAt: string;
  endsAt?: string;
  allDay: boolean;
  location?: string;
  description?: string;
  external: boolean;
  href?: string;
};
export type TodayProject = WorkspaceProject & { handoff: ProjectHandoff | null };
export type TodayProjectAttention = {
  id: string;
  title: string;
  detail: string;
  nextStep: string;
  conflictReply?: ProjectHandoff["conflictReply"];
  sourceIds?: string[];
  reason: "handoff" | "target" | "milestone";
  href: string;
  updatedAt: string;
};
export type TodayUpdateItem = {
  id: string;
  title: string;
  detail: string;
  nextStep: string;
  createdAt: string;
  href: string;
  important: boolean;
};
export function todayProjectHref(projectId: string) {
  return `/projects?project=${encodeURIComponent(projectId)}`;
}
export function selectTodayProjectAttention(
  projects: TodayProject[],
  now: Date,
): TodayProjectAttention[] {
  return projects.flatMap((project) => {
    if (project.status !== "planned" && project.status !== "active") return [];
    const handoff = project.handoff;
    const hasHandoff = handoff?.state === "your_turn" || handoff?.state === "needs_review";
    const targetOverdue = Boolean(project.targetAt && overdueDeadline(project.targetAt, now));
    const overdueMilestone = (project.milestones ?? [])
      .filter((milestone) =>
        (milestone.status === "open" || milestone.status === "in_progress") &&
        milestone.dueAt && overdueDeadline(milestone.dueAt, now))
      .sort((a, b) => calendarTime(a.dueAt!) - calendarTime(b.dueAt!))[0];
    if (!hasHandoff && !targetOverdue && !overdueMilestone) return [];
    const reason: TodayProjectAttention["reason"] = hasHandoff ? "handoff" : targetOverdue ? "target" : "milestone";
    return [{
      id: project.id,
      title: project.title,
      detail: hasHandoff ? handoff.status : targetOverdue ? "Project target overdue" : overdueMilestone!.title,
      nextStep: handoff?.nextStep ?? "",
      ...(hasHandoff && handoff.conflictReply ? {conflictReply:handoff.conflictReply} : {}),
      sourceIds: hasHandoff ? handoff.sourceIds : undefined,
      reason,
      href: todayProjectHref(project.id),
      updatedAt: project.updatedAt,
    }];
  }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export function selectTodayProjectEvents(
  projects: TodayProject[],
  existingItems: WorkspaceCalendarItem[],
  now: Date,
): TodayCalendarEvent[] {
  const linkedProjectOccurrences = new Set(existingItems
    .filter((item) => item.sourceType === "plan" && item.sourceId)
    .map((item) => `${item.sourceId}:${deadlineDayKey(item.startsAt)}`));
  const dayStart = startOfLocalDay(now).getTime();
  const dayEnd = startOfLocalDay(addLocalDays(now, 1)).getTime();
  const events = projects.flatMap((project): TodayCalendarEvent[] => {
    if (project.status !== "planned" && project.status !== "active") return [];
    const target = project.targetAt && !linkedProjectOccurrences.has(`${project.id}:${deadlineDayKey(project.targetAt)}`) ? [{
      id: `project-target:${project.id}`,
      title: project.title,
      startsAt: project.targetAt,
      allDay: true,
      external: false,
      href: todayProjectHref(project.id),
    }] : [];
    const milestones = (project.milestones ?? [])
      .filter((milestone) => (milestone.status === "open" || milestone.status === "in_progress") && milestone.dueAt)
      .map((milestone) => ({
        id: `project-milestone:${milestone.id}`,
        title: milestone.title,
        startsAt: milestone.dueAt!,
        allDay: true,
        external: false,
        href: todayProjectHref(project.id),
      }));
    return [...target, ...milestones];
  });
  return sortTodayCalendarEvents(events.filter((event) => occursDuringLocalDay(event, dayStart, dayEnd)));
}
export function selectTodayRelationshipFollowUps(
  contacts: WorkspaceContact[],
  now: Date,
  formatTitle: (contact: WorkspaceContact) => string = contact => `Follow up: ${contact.label}`,
  /** A follow-up date is a due date: one that passed unacted stays on the day being viewed until it is cleared. */
  options: { includeOverdue?: boolean } = {},
): TodayCalendarEvent[] {
  const today = localDateKey(now);
  return contacts.flatMap(contact => {
    if (contact.status === "archived") return [];
    const date = relationshipFollowUpDate(contact.nextFollowUpAt);
    if (!date || !today || (options.includeOverdue ? date > today : date !== today)) return [];
    return [{
      id: `relationship-follow-up:${contact.id}`,
      title: formatTitle(contact),
      startsAt: date,
      allDay: true,
      external: false,
      href: `/relationships/${encodeURIComponent(contact.id)}`,
    }];
  });
}
export function selectTodayCalendarEvents(
  items: WorkspaceCalendarItem[],
  googleEvents: TodayGoogleCalendarEvent[],
  now: Date,
): TodayCalendarEvent[] {
  const linkedGoogleIds = new Set(
    items.map((item) => item.externalEventId).filter((id): id is string => Boolean(id)),
  );
  const events: TodayCalendarEvent[] = [
    ...items.map((item) => ({
      id: item.id,
      title: item.title,
      startsAt: item.startsAt,
      endsAt: item.endsAt,
      allDay: item.allDay === true,
      location: item.location,
      description: item.notes,
      external: false,
    })),
    ...googleEvents
      .filter(
        (event) => !event.albarqueEvent && !linkedGoogleIds.has(event.id),
      )
      .map((event) => ({
        id: `google:${event.id}`,
        title: event.title,
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        allDay: event.allDay,
        location: event.location,
        description: event.description,
        external: true,
      })),
  ];
  const dayStart = startOfLocalDay(now).getTime();
  const dayEnd = startOfLocalDay(addLocalDays(now, 1)).getTime();
  return sortTodayCalendarEvents(events.filter((event) => occursDuringLocalDay(event, dayStart, dayEnd)));
}
export function sortTodayCalendarEvents(events: TodayCalendarEvent[]) {
  return events.sort((a, b) => {
    const allDayDifference = Number(b.allDay) - Number(a.allDay);
    return (
      allDayDifference ||
      calendarTime(a.startsAt) - calendarTime(b.startsAt) ||
      a.title.localeCompare(b.title)
    );
  });
}
export function todayCalendarHref(event: TodayCalendarEvent) {
  if (event.href) return event.href;
  const key = event.external ? "googleEvent" : "itemId";
  const id = event.external ? event.id.replace(/^google:/, "") : event.id;
  return `/calendar?${new URLSearchParams({ [key]: id, date: event.startsAt })}`;
}
export function selectTodayProposals(packets: ReviewPacketSummary[]) {
  return packets
    .filter(
      (packet) =>
        (packet.status === "pending" || packet.status === "partially_approved"),
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export function selectTodayUpdates(
  messages: ChatMessage[],
  readAt: string,
  dismissedEventIds: string[],
  includeRead = false,
): TodayUpdateItem[] {
  const readTime = Date.parse(readAt);
  const unreadAfter = Number.isFinite(readTime) ? readTime : 0;
  const dismissed = new Set(dismissedEventIds);
  return messages
    .filter((message) => {
      const createdTime = Date.parse(message.createdAt ?? "");
      return (
        message.role === "assistant" &&
        Number.isFinite(createdTime) &&
        (includeRead || createdTime > unreadAfter) &&
        (message.updateFinding || message.proactive || message.calendarGap) &&
        (includeRead || (!message.updateFinding?.dismissed && !dismissed.has(message.proactive?.eventId ?? "")))
      );
    })
    .map((message) => {
      const finding = message.updateFinding ?? message.proactive?.highlight;
      return {
        id: message.id,
        title: updateMessageText(message),
        important: Boolean(message.updateFinding?.urgent || isTicketUpdate(message)),
        detail: finding?.significance ?? "",
        nextStep: finding?.nextStep ?? "",
        createdAt: message.createdAt!,
        href: `/updates?message=${encodeURIComponent(message.id)}`,
      };
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function isTicketUpdate(message: ChatMessage) {
  const title = message.updateFinding?.sources[0]?.type === "email"
    ? message.updateFinding.sources[0].title
    : message.proactive?.highlight?.sourceReferences?.find(source => source.messageId === message.proactive?.sourceMessageId)?.label
      ?? message.citations?.find(source => source.id === message.proactive?.sourceMessageId)?.label;
  return typeof title === "string" && isTicketConfirmation(title);
}
export function localDateKey(value?: string | Date) {
  if (!value) return undefined;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return undefined;
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, "0")).join("-");
}
export function todayUpdateHeadline(title: string) {
  return title.replace(/\*\*([^*]+)\*\*/g, "$1");
}
export function startOfLocalDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
export function addLocalDays(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + amount);
}
function occursDuringLocalDay(
  event: TodayCalendarEvent,
  dayStart: number,
  dayEnd: number,
) {
  const start = calendarTime(event.startsAt);
  if (!Number.isFinite(start)) return false;
  const rawEnd = event.endsAt ? calendarTime(event.endsAt) : Number.NaN;
  if (event.allDay) {
    if (!Number.isFinite(rawEnd) || rawEnd <= start) return start >= dayStart && start < dayEnd;
    return start < dayEnd && rawEnd > dayStart;
  }
  if (Number.isFinite(rawEnd) && rawEnd > start) {
    return start < dayEnd && rawEnd > dayStart;
  }
  return start >= dayStart && start < dayEnd;
}
function overdueDeadline(value: string, now: Date) {
  const timestamp = calendarTime(value);
  if (!Number.isFinite(timestamp)) return false;
  const cutoff = /^\d{4}-\d{2}-\d{2}$/.test(value) ? startOfLocalDay(now).getTime() : now.getTime();
  return timestamp < cutoff;
}
function deadlineDayKey(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "invalid";
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function calendarTime(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split("-").map(Number);
    return new Date(year, month - 1, day).getTime();
  }
  return Date.parse(value);
}
