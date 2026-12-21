import type { CompletedEmailRequest } from "@/lib/email-types";
import { emailHasState, emailPresentationKeys } from "@/lib/email-attention";
import { emailSenderKind } from "@/lib/email-sender-kind";
import { actionsForUpdate, updateNewsPreview, type SharedUpdateAction } from "@/lib/shared-update-actions";
import { emailPrimaryAction, proposalCalendarChange, proposalPrimaryAction, triageFailedNeedsCheck, type TodayActionKind } from "@/lib/today-activity";
import type { TodayFocus, TodaySource } from "@/lib/today-context";
import type { TodayCalendarEvent, TodayProjectAttention } from "@/lib/today-model";
import { todayEmailAction, todayManualTaskDate } from "@/lib/today-sections";
import { proposalSubject } from "@/lib/today-thread";
import type { ChatMessage, InboxMessageListItem, ReviewPacketSummary, WorkspaceTask } from "@/lib/types";
import { updateMessageParts } from "@/lib/update-message";
import { emailUpdateNoteFiles, emailUpdateNoteText } from "@/lib/update-note-files";
import { formatInboxSender } from "../manager-workspace/inbox/inbox-format";
import { emailKey, projectKey, projectTodayActivity, proposalKey, taskKey, type TodayProjection } from "./today-projection";
import type { DismissedTodayItem, DoneTodayItem, TodayState } from "./today-state";
/**
 * The Today feed: what each row on Today says and does, as plain data.
 *
 * It takes the projection, the User's Today state and the confirmed requests,
 * and returns the finished rows of the activity feed and of Do next, the Done
 * and Dismissed lists, and the counts the page shows. Each row carries its
 * title, summary, time, urgency, pin, unread mark, what opening it shows and
 * which item actions apply. The page supplies the words (`TodayFeedWords`) and
 * draws the rows; every choice of which words, which order and which actions
 * is made here, so it can be tested without rendering.
 */

/** What a Today window shows. */
export type TodayDetail =
  | { kind: "proposal"; packet: ReviewPacketSummary }
  | { kind: "project"; project: TodayProjectAttention }
  | { kind: "task"; task: WorkspaceTask }
  | { kind: "email"; emailId: string; project?: TodayProjectAttention; conversation?: boolean }
  | { kind: "calendar"; event: TodayCalendarEvent }
  | { kind: "calendar-color"; groupKey: string; title: string }
  | { kind: "update"; message: ChatMessage; conversationId: string; colorGroup?: { groupKey: string; title: string } };
/**
 * What opening a row does: mark its parts as seen on a card, then show a window,
 * or open an Update (its recurring finding, or its window).
 */
export type TodayFeedOpen =
  | { seen?: { card: "mail" | "work"; keys: string[] }; detail: TodayDetail }
  | { update: string };
/** The item actions of a row (pin, Done, Dismiss, ask the assistant), and what they act on. */
export type TodayItemTarget = {
  card: "work" | "mail";
  key: string;
  title: string;
  /** A to-do: Done saves the to-do's status. */
  task?: WorkspaceTask;
  /** A Proposal: Dismiss rejects it, and there is no Done. */
  proposal?: ReviewPacketSummary;
  /** The email behind a mail row: its pin aliases and the Inbox change of Done and Dismiss. */
  email?: InboxMessageListItem;
  pinned: boolean;
  /** Whether the item is one the Today chat can discuss. */
  chat: boolean;
};
/** The controls at the end of an activity row. */
export type TodayFeedControls =
  | { type: "item"; item: TodayItemTarget }
  /** A confirmed request: view the confirmation, and Undo (today) or Reopen (earlier). */
  | { type: "completion"; request: CompletedEmailRequest; today: boolean }
  /** A project whose correspondence conflicts: draft the reply to `sender`. */
  | { type: "draft-reply"; project: TodayProjectAttention; sender: string }
  | { type: "publication"; message: ChatMessage };
/** The status lines under an activity row's title, in the order they show. */
export type TodayFeedNotes = {
  completedToday?: true;
  /** A calendar Proposal's date (a date-only event at local noon) and which review it asks for. */
  calendar?: { date?: string; review: "change" | "invitation" | "entry" };
  /** The other Proposals the row holds. */
  proposals?: { count: number; subjects: string };
  /** The shared decisions linked to an Update. */
  sharedActions?: SharedUpdateAction[];
};
export type TodayFeedRow = {
  key: string;
  kind: TodayActionKind;
  /** Other kinds of work inside this row, so each filter finds it. */
  also?: TodayActionKind[];
  title: string;
  summary?: string;
  at: string;
  deadline?: string;
  unread: boolean;
  pinned?: boolean;
  urgent?: boolean;
  operation?: string;
  deliveryProblem?: boolean;
  fileCount?: number;
  completed?: boolean;
  /** The email behind a mail row, whose deliveries the row lists. */
  message?: InboxMessageListItem;
  open: TodayFeedOpen;
  controls?: TodayFeedControls;
  notes: TodayFeedNotes;
};
export type TodayWorkRow = {
  key: string;
  title: string;
  meta: string;
  label: string;
  sourceKind: "project" | "default";
  sourceTitle: string;
  unread: boolean;
  pinned?: true;
  open: TodayFeedOpen;
  item: TodayItemTarget;
};
/** A row of the Done or Dismissed list, newest first. */
export type TodayArchiveItem =
  | { type: "confirmation"; key: string; at: string; request: CompletedEmailRequest }
  | (DoneTodayItem & { type: "done"; at?: string })
  | { type: "task"; key: string; card: "work"; title: string; at?: string; task: WorkspaceTask }
  | (DismissedTodayItem & { type: "dismissed"; at: string });
/** The page's words for the phrases the feed chooses. */
export type TodayFeedWords = {
  reviewOverdueTarget: string;
  reviewHandoff: string;
  projectUpdated: string;
  projectTargetOverdue: string;
  milestone: string;
  project: string;
  todo: string;
  fromNote: string;
  inboxFollowUp: string;
  manualTodo: string;
  fromUpdate: string;
  due: string;
  stillOpenEarlier: string;
  couldNotSort: string;
  confirmAccount: (sender: string) => string;
  calendarColorMismatch: (title: string) => string;
  previouslyCompleted: string;
  /** Month and day, or "" for a value that is not a date. */
  date: (value: string) => string;
  /** The date of a calendar colour row's event. */
  colorDate: (event: { startsAt: string; allDay: boolean }) => string;
  list: (values: string[]) => string;
};
export type TodayFeedInput = {
  projection: TodayProjection;
  completed: CompletedEmailRequest[];
  /** The User's Today state; absent until read. */
  state?: TodayState;
  /** Every loaded Proposal, for the item actions and the titles of legacy Done records. */
  proposals: ReviewPacketSummary[];
  sharedActions: SharedUpdateAction[];
  /** The items the Today chat can discuss. */
  focusSources: TodaySource[];
  assessment?: TodayFocus;
  /** The workspace's to-dos, for the done ones the Done list shows. */
  tasks: WorkspaceTask[];
};
export type TodayFeed = {
  activity: TodayFeedRow[];
  doNext: TodayWorkRow[];
  done: TodayArchiveItem[];
  dismissed: TodayArchiveItem[];
  counts: {
    /** Open rows in the activity feed: every row but confirmed requests. */
    open: number;
    done: number;
    dismissed: number;
    doNext: number;
  };
};

/** What a project row asks for. The projection keeps only the saved next step; this picks the words. */
export function todayProjectAction(project: TodayProjectAttention, words: Pick<TodayFeedWords, "reviewOverdueTarget" | "reviewHandoff">) {
  if (project.reason === "target") return words.reviewOverdueTarget;
  if (project.reason === "milestone") return project.detail;
  return project.nextStep.trim() || project.detail.trim() || words.reviewHandoff;
}
/** "Due Dec 16" for a to-do with a deadline, else "". A date-only deadline is its local midnight. */
export function todayTaskDeadline(task: WorkspaceTask, words: Pick<TodayFeedWords, "due" | "date">) {
  const deadline = task.deadlineDate ? task.deadlineDate + "T00:00:00" : task.deadlineAt ?? task.dueAt;
  if (!deadline || !Number.isFinite(Date.parse(deadline))) return "";
  return words.due + " " + words.date(deadline);
}
const confirmAccountAction = /^review and confirm your (?:account )?information (?:through|via|using) the official (?:app or website|website or app)\.?$/i;
const invitationTitle = /\binvitation\b|招待|邀请/iu;

export function todayFeed(input: TodayFeedInput, words: TodayFeedWords): TodayFeed {
  const { projection, completed, state, proposals, sharedActions, focusSources, assessment, tasks } = input;
  const { projectAttention, manualTasks, updateTasks, visibleWorkIds, groupedInbox, activeProposals, colorGroups } = projection;
  const activity = projectTodayActivity(projection, completed);
  const pinned = state?.pinned;
  const done = state?.done;
  const dismissed = state?.dismissed;

  function item(card: "work" | "mail", key: string, title: string, task?: WorkspaceTask): TodayItemTarget {
    const proposal = card === "mail" ? proposals.find(packet => proposalKey(packet) === key) : undefined;
    const email = card === "mail" ? groupedInbox.find(message => emailKey(message) === key) : undefined;
    return {
      card, key, title, task, proposal, email,
      pinned: email ? emailHasState(email, pinned) : Boolean(pinned?.[key]),
      chat: focusSources.some(source => source.key === key),
    };
  }
  /** Names the Proposals a row holds besides the one it is named after. */
  function proposalParts(packets: ReviewPacketSummary[] = [], namedAfter?: string): { also?: TodayActionKind[]; proposals?: TodayFeedNotes["proposals"] } {
    const rest = packets.filter(packet => packet.id !== namedAfter);
    if (!rest.length) return {};
    return {
      also: [...new Set(rest.map(proposalPrimaryAction))],
      proposals: { count: rest.length, subjects: rest.map(packet => proposalSubject(packet.title)).join(" · ") },
    };
  }

  const proposalRows = new Map(activeProposals.map(packet => {
    const key = proposalKey(packet);
    const kind = proposalPrimaryAction(packet);
    const mutation = packet.mutations.length === 1 ? packet.mutations[0] : undefined;
    const event = kind === "proposal" && mutation ? proposalCalendarChange(mutation) : undefined;
    const title = event?.title?.trim() || packet.title;
    const review = mutation?.kind === "update_calendar_item" ? "change" as const
      : invitationTitle.test(title) ? "invitation" as const : "entry" as const;
    // A date-only placeholder must keep the source's local day, including west of UTC.
    const date = event?.startsAt && (event.allDay || event.startsAt.length === 10)
      ? event.startsAt.slice(0, 10) + "T12:00:00" : event?.startsAt;
    return [packet.id, {
      key, kind, title, operation: kind === "conflict" ? "identity_conflict" : mutation?.kind,
      urgent: packet.priority === "high", at: packet.updatedAt, pinned: Boolean(pinned?.[key]),
      summary: event ? packet.summary.trim() : undefined,
      calendar: event ? { date, review } : undefined,
      item: item("mail", key, title),
    }] as const;
  }));

  const rows: TodayFeedRow[] = [
    ...activity.confirmedToday.map((request): TodayFeedRow => ({
      key: `confirmed:${request.id}`, kind: request.queue === "needs_reply" ? "reply" : "task",
      title: request.title, at: request.completedAt, unread: false, completed: true,
      open: { detail: { kind: "email", emailId: request.id } },
      notes: { completedToday: true },
      controls: { type: "completion", request, today: true },
    })),
    ...projectAttention.flatMap((project): TodayFeedRow[] => project.conflictReply ? [{
      key: `project-conflict:${project.id}`, kind: "conflict", title: project.detail, summary: project.title,
      at: project.updatedAt, urgent: false, unread: false, open: { detail: { kind: "project", project } },
      notes: {}, controls: { type: "draft-reply", project, sender: project.conflictReply.sender },
    }] : []),
    ...activity.mail.map(({ message, key, unread, members, proposals: rowProposals }): TodayFeedRow => {
      const fileCount = emailUpdateNoteFiles(message, emailUpdateNoteText(message), true).length;
      const open = message.openRequest;
      const action = open
        ? `${words.stillOpenEarlier} · ${open.suggestedAction || open.summary || open.subject}`
        : triageFailedNeedsCheck(message)
        ? `${words.couldNotSort} · ${message.subject}`
        : todayEmailAction(message) || message.triage.summary || message.subject;
      const sender = emailSenderKind(message) === "automated" ? formatInboxSender(message, true) : "";
      const title = sender && confirmAccountAction.test(action)
        ? words.confirmAccount(sender)
        : sender && !action.toLowerCase().includes(sender.toLowerCase()) ? `${sender} · ${action}` : action;
      const parts = proposalParts(rowProposals);
      return {
        key, kind: emailPrimaryAction(message)!, message, operation: message.replyState === "draft_ready" ? "review_reply" : undefined,
        urgent: message.triage.priority === "high" || message.triage.flags.some(flag => flag === "risk" || flag === "security"),
        title, fileCount, deadline: message.triage.dueAt,
        deliveryProblem: message.replyState === "failed" || message.replyState === "delivery_problem",
        at: message.conversationActivityAt ?? message.receivedAt, unread, pinned: Boolean(pinned?.[emailKey(message)]),
        ...(parts.also ? { also: parts.also } : {}),
        notes: parts.proposals ? { proposals: parts.proposals } : {},
        open: { seen: { card: "mail", keys: members }, detail: { kind: "email", emailId: message.id, conversation: true } },
        controls: { type: "item", item: item("mail", emailKey(message), title) },
      };
    }),
    ...activity.rows.map((row): TodayFeedRow => {
      if (row.type === "proposal") {
        const { item: own, calendar, ...fields } = proposalRows.get(row.proposal.id)!;
        const parts = proposalParts(row.proposals, row.proposal.id);
        return {
          ...fields, ...(parts.also ? { also: parts.also } : {}), unread: row.unread,
          notes: { calendar, proposals: parts.proposals },
          open: { seen: { card: "mail", keys: row.members ?? [row.key] }, detail: { kind: "proposal", packet: row.proposal } },
          controls: { type: "item", item: own },
        };
      }
      if (row.type === "color") {
        const { groupKey } = row;
        const group = colorGroups.get(groupKey)!;
        const title = group[0].event.title;
        const dates = [...new Set(group.map(({ event }) => words.colorDate(event)))];
        return {
          key: row.key, kind: "conflict", operation: "calendar_color",
          title: words.calendarColorMismatch(title),
          summary: words.list(dates),
          at: group.map(({ message }) => message.createdAt ?? "").sort().at(-1) ?? "",
          unread: row.unread,
          notes: {},
          open: group.length === 1 ? { update: group[0].message.id } : { detail: { kind: "calendar-color", groupKey, title } },
        };
      }
      const { message, proposal } = row;
      const finding = message.updateFinding;
      const proposalRow = proposal && proposalRows.get(proposal.id);
      const calendarRow = row.presentsCalendarProposal ? proposalRow : undefined;
      return {
        key: row.key, kind: row.kind, operation: row.operation, urgent: row.urgent,
        pinned: proposal ? Boolean(pinned?.[row.key]) : undefined,
        title: calendarRow?.title || updateNewsPreview(finding?.summary || message.proactive?.highlight?.summary || updateMessageParts(message)[0]?.text || message.body, Boolean(message.calendarGap)),
        summary: calendarRow?.summary || (finding?.calendarReview ? finding.significance : undefined),
        deadline: (finding?.importance ?? message.proactive?.highlight?.importance)?.actionBy,
        at: message.createdAt ?? "", unread: row.unread,
        notes: { calendar: calendarRow?.calendar, sharedActions: actionsForUpdate(message, sharedActions) },
        controls: message.recurringPublication ? { type: "publication", message }
          : proposalRow ? { type: "item", item: proposalRow.item } : undefined,
        open: { update: message.id },
      };
    }),
  ];

  const isPinned = (key: string) => Number(Boolean(pinned?.[key]));
  const workRows = [
    ...projectAttention.map(project => ({
      key: projectKey(project),
      title: todayProjectAction(project, words),
      meta: project.reason === "handoff"
        ? (project.nextStep && project.detail !== project.nextStep ? project.detail : [project.detail.trim() && words.reviewHandoff, project.updatedAt && words.projectUpdated + " " + words.date(project.updatedAt)].filter(Boolean).join(" · "))
        : project.reason === "target"
          ? words.projectTargetOverdue
          : `${words.milestone} · ${project.title}`,
      label: words.project,
      sourceKind: "project" as const,
      sourceTitle: project.title,
      project,
    })),
    ...[...manualTasks, ...updateTasks].map(task => ({
      key: taskKey(task),
      title: task.title,
      meta: todayTaskDeadline(task, words),
      label: words.todo,
      sourceKind: "default" as const,
      sourceTitle: task.sourceType === "note" ? words.fromNote :
        !task.sourceType ? (task.sourceEmailMessageId ? words.inboxFollowUp : words.manualTodo) : words.fromUpdate,
      task,
    })),
  ].filter(row => visibleWorkIds.includes(row.key)).sort((a, b) => {
    const aManual = "task" in a && (!a.task.sourceType || a.task.sourceType === "note");
    const bManual = "task" in b && (!b.task.sourceType || b.task.sourceType === "note");
    return isPinned(b.key) - isPinned(a.key) || Number(bManual) - Number(aManual) ||
      (assessment ? assessment.work.findIndex(item => item.key === a.key) -
        assessment.work.findIndex(item => item.key === b.key) : 0);
  });
  const unseenWork = projection.unseen.work;
  const doNext = workRows.map(({ project, task, ...row }: (typeof workRows)[number] & { project?: TodayProjectAttention; task?: WorkspaceTask }): TodayWorkRow => ({
    ...row,
    // A hand-off with no saved next step keeps its own description; otherwise the assessment's reason leads.
    meta: (project && project.reason === "handoff" && !project.nextStep.trim()) ? row.meta : assessment?.work.find(item => item.key === row.key)?.reason || row.meta,
    unread: unseenWork.includes(row.key),
    ...(pinned?.[row.key] ? { pinned: true as const } : {}),
    open: { seen: { card: "work", keys: [row.key] }, detail: project ? { kind: "project", project } : { kind: "task", task: task! } },
    item: item("work", row.key, row.title, task),
  }));

  const doneTasks = tasks.filter(task => (task.sourceType === "update" || task.sourceType === "note" || !task.sourceType && todayManualTaskDate(task)) && task.status === "done");
  const doneEntries = Object.entries(done ?? {}).filter(([key]) => !dismissed?.[key]);
  const dismissedItems = Object.values(dismissed ?? {});
  const legacyTitles = new Map<string, string>([
    ...projectAttention.map(project => [projectKey(project), todayProjectAction(project, words)] as const),
    ...groupedInbox.flatMap(message => emailPresentationKeys(message).map(key => [key, message.subject] as const)),
    ...proposals.map(packet => [proposalKey(packet), packet.title] as const),
  ]);
  const doneList: TodayArchiveItem[] = [
    ...activity.confirmedEarlier.map(request => ({ type: "confirmation" as const, key: `confirmed:${request.id}`, at: request.completedAt, request })),
    ...doneEntries.map(([key, saved]) => {
      const entry: DoneTodayItem = saved === true ? {
        key,
        card: key.startsWith("email:") || key.startsWith("proposal:") ? "mail" : "work",
        title: legacyTitles.get(key) || words.previouslyCompleted,
      } : saved;
      return { ...entry, type: "done" as const, at: entry.completedAt };
    }),
    ...doneTasks.map(task => ({ type: "task" as const, key: taskKey(task), card: "work" as const, title: task.title, at: task.completedAt, task })),
  ];
  const dismissedList: TodayArchiveItem[] = dismissedItems.map(saved => ({ ...saved, type: "dismissed" as const, at: saved.dismissedAt }));
  const newestFirst = (a: TodayArchiveItem, b: TodayArchiveItem) => (b.at ?? "").localeCompare(a.at ?? "");

  return {
    activity: rows,
    doNext,
    done: doneList.sort(newestFirst),
    dismissed: dismissedList.sort(newestFirst),
    counts: {
      open: activity.openCount,
      done: doneEntries.length + doneTasks.length + activity.confirmedEarlier.length,
      dismissed: dismissedItems.length,
      doNext: projection.doNextCount,
    },
  };
}

/** The page's words for the Today window's title and its way back. */
export type TodayDetailWords = {
  projectNextStep: string;
  todo: string;
  calendarEvent: string;
  updateFromAlba: string;
  email: string;
  backToProject: string;
  backToEventDates: string;
};
/** How the Today window shows a detail: its title, width, attribution and the window it goes back to. */
export function todayDetailWindow(
  detail: TodayDetail,
  context: { readerMessage?: InboxMessageListItem; groupedInbox: InboxMessageListItem[] },
  words: TodayDetailWords,
): { title: string; wide: boolean; attributed: boolean; back?: { label: string; to: TodayDetail } } {
  const { readerMessage, groupedInbox } = context;
  const title = detail.kind === "project" ? words.projectNextStep
    : detail.kind === "task" ? words.todo
    : detail.kind === "calendar" ? words.calendarEvent
    : detail.kind === "calendar-color" ? detail.title
    : detail.kind === "proposal" ? detail.packet.source?.email?.subject || proposalSubject(detail.packet.title)
    : detail.kind === "update" ? detail.message.updateFinding?.sources.find(source => source.type === "email" && source.quotes?.some(quote => quote.trim().length >= 8 && source.body.includes(quote)))?.title
      || detail.message.calendarGap?.event.title
      || groupedInbox.find(source => source.id === detail.message.proactive?.sourceMessageId)?.subject
      || detail.message.citations?.find(source => source.id === detail.message.proactive?.sourceMessageId)?.label
      || words.updateFromAlba
    : detail.kind === "email" && detail.conversation && readerMessage?.subject ? readerMessage.subject : words.email;
  const conversation = detail.kind === "email" && Boolean(detail.conversation);
  return {
    title,
    wide: detail.kind === "proposal" || detail.kind === "update" || conversation,
    attributed: detail.kind === "update" || detail.kind === "calendar-color" || detail.kind === "proposal" || conversation,
    back: detail.kind === "email" && detail.project ? { label: words.backToProject, to: { kind: "project", project: detail.project } }
      : detail.kind === "update" && detail.colorGroup ? { label: words.backToEventDates, to: { kind: "calendar-color", ...detail.colorGroup } }
      : undefined,
  };
}
