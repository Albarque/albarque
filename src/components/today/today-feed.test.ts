import { describe, expect, it, vi } from "vitest";
import { fixtureCompleted, fixtureSources } from "./__fixtures__/today-sources";
import { todayDetailWindow, todayFeed, todayProjectAction, todayTaskDeadline, type TodayDetailWords, type TodayFeedControls, type TodayFeedInput, type TodayFeedOpen, type TodayFeedWords } from "./today-feed";
import { reconcileToday, type TodaySources } from "./today-projection";
import type { TodayFocus } from "@/lib/today-context";
import type { TodayProjectAttention } from "@/lib/today-model";

// The open-source sender rules call no one automated; one test below needs a company notice.
const automated = vi.hoisted(() => ({ senders: new Set<string>() }));
vi.mock("@/lib/email-sender-kind", async original => ({
  ...(await original<typeof import("@/lib/email-sender-kind")>()),
  emailSenderKind: (mail: { fromEmail: string }) => automated.senders.has(mail.fromEmail) ? "automated" : "person",
}));

// The fixture uses local wall times. Keep the snapshot's UTC spelling while
// preserving the exact local date, time and milliseconds from each instant.
function snapshotTime(value: string) {
  if (!value.endsWith("Z")) return value; // Date-only proposals use local noon without an offset.
  const instant = new Date(value);
  expect(instant.toISOString()).toBe(value);
  return new Date(instant.getTime() - instant.getTimezoneOffset() * 60_000).toISOString();
}

const words: TodayFeedWords = {
  reviewOverdueTarget: "Review the overdue target", reviewHandoff: "Review handoff", projectUpdated: "Project updated",
  projectTargetOverdue: "Project target is overdue.", milestone: "Milestone", project: "Project", todo: "To-do",
  fromNote: "From a note", inboxFollowUp: "Inbox follow-up", manualTodo: "Manual to-do", fromUpdate: "From Alba’s update", due: "Due",
  stillOpenEarlier: "Still open from earlier in this thread", couldNotSort: "Couldn't sort automatically, check this",
  confirmAccount: sender => `Confirm your account information with ${sender}`,
  calendarColorMismatch: title => `“${title}” uses a different color from your calendar scheme.`,
  previouslyCompleted: "Previously completed item",
  date: value => Number.isFinite(Date.parse(value)) ? `[${value.slice(0, 10)}]` : "",
  colorDate: event => `<${snapshotTime(event.startsAt).slice(0, 10)}>`,
  list: values => values.join(" & "),
};
function feedFor(sources: TodaySources = fixtureSources(), extra: Partial<TodayFeedInput> = {}) {
  const projection = reconcileToday(sources);
  return todayFeed({
    projection, completed: fixtureCompleted(), state: sources.state, proposals: sources.proposals,
    sharedActions: sources.updateActions.actions, focusSources: projection.focusSources, tasks: sources.workspace.tasks, ...extra,
  }, { ...words, date: value => words.date(snapshotTime(value)) });
}
const describeOpen = (open: TodayFeedOpen) => "update" in open ? `update ${open.update}`
  : `${open.seen ? `see ${open.seen.card} [${open.seen.keys.join(", ")}], ` : ""}${open.detail.kind} ${
    open.detail.kind === "email" ? open.detail.emailId + (open.detail.conversation ? " (conversation)" : "")
    : open.detail.kind === "proposal" ? open.detail.packet.id : open.detail.kind === "project" ? open.detail.project.id
    : open.detail.kind === "task" ? open.detail.task.id : open.detail.kind === "calendar-color" ? open.detail.title : ""}`;
const describeControls = (controls?: TodayFeedControls) => !controls ? undefined
  : controls.type === "item" ? `item ${controls.item.key}${controls.item.proposal ? " (no Done)" : ""}${controls.item.pinned ? " pinned" : ""}${controls.item.chat ? " chat" : ""}`
  : controls.type === "completion" ? `completion ${controls.request.id}${controls.today ? " today" : ""}`
  : controls.type === "draft-reply" ? `draft reply to ${controls.sender}` : `publication ${controls.message.id}`;

describe("the activity feed", () => {
  it("words, orders and equips every row", () => {
    const rows = feedFor().activity.map(row => ({
      key: row.key, kind: row.kind, also: row.also, title: row.title, summary: row.summary, at: snapshotTime(row.at), deadline: row.deadline,
      flags: [row.unread && "unread", row.pinned && "pinned", row.urgent && "urgent", row.completed && "completed", row.deliveryProblem && "delivery problem"].filter(Boolean).join(" "),
      operation: row.operation, fileCount: row.fileCount, message: row.message?.id,
      open: describeOpen(row.open), controls: describeControls(row.controls),
      notes: Object.fromEntries(Object.entries({
        ...row.notes,
        calendar: row.notes.calendar?.date ? { ...row.notes.calendar, date: snapshotTime(row.notes.calendar.date) } : row.notes.calendar,
        sharedActions: row.notes.sharedActions?.map(action => action.id),
      }).filter(([, value]) => value !== undefined)),
    }));
    expect(rows.map(row => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined && value !== "")))).toMatchInlineSnapshot(`
      [
        {
          "at": "2026-12-16T07:45:00.000Z",
          "controls": "completion m-signed today",
          "flags": "completed",
          "key": "confirmed:m-signed",
          "kind": "task",
          "notes": {
            "completedToday": true,
          },
          "open": "email m-signed",
          "title": "Sign the venue contract",
        },
        {
          "at": "2026-12-16T08:50:00.000Z",
          "controls": "completion m-unsorted today",
          "flags": "completed",
          "key": "confirmed:m-unsorted",
          "kind": "task",
          "notes": {
            "completedToday": true,
          },
          "open": "email m-unsorted",
          "title": "Lease renewal papers",
        },
        {
          "at": "2026-12-16T03:00:00.000Z",
          "controls": "draft reply to Ben",
          "key": "project-conflict:proj-clash",
          "kind": "conflict",
          "notes": {},
          "open": "project proj-clash",
          "summary": "Podcast",
          "title": "Ben and Cara disagree on the date",
        },
        {
          "also": [
            "proposal",
          ],
          "at": "2026-12-16T08:00:00.000Z",
          "controls": "item email:m-venue chat",
          "fileCount": 0,
          "flags": "unread urgent",
          "key": "email:m-venue",
          "kind": "reply",
          "message": "m-venue",
          "notes": {
            "proposals": {
              "count": 1,
              "subjects": "Venue walkthrough",
            },
          },
          "open": "see mail [email:m-venue, proposal:p-walkthrough], email m-venue (conversation)",
          "title": "Reply to Ana with the venue choice",
        },
        {
          "at": "2026-12-15T15:00:00.000Z",
          "controls": "item email:delivery:inv-4411 chat",
          "deadline": "2026-12-17",
          "fileCount": 0,
          "key": "email:delivery:inv-4411",
          "kind": "task",
          "message": "m-invoice",
          "notes": {},
          "open": "see mail [email:delivery:inv-4411], email m-invoice (conversation)",
          "title": "Pay invoice 4411",
        },
        {
          "at": "2026-12-16T07:00:00.000Z",
          "controls": "item email:m-dinner chat",
          "fileCount": 0,
          "flags": "unread",
          "key": "email:m-dinner",
          "kind": "reply",
          "message": "m-dinner",
          "notes": {},
          "open": "see mail [email:m-dinner], email m-dinner (conversation)",
          "title": "Still open from earlier in this thread · Confirm the dinner time",
        },
        {
          "at": "2026-12-15T11:00:00.000Z",
          "controls": "item email:m-draft chat",
          "fileCount": 0,
          "key": "email:m-draft",
          "kind": "reply",
          "message": "m-draft",
          "notes": {},
          "open": "see mail [email:m-draft], email m-draft (conversation)",
          "operation": "review_reply",
          "title": "Send Lee the quote",
        },
        {
          "at": "2026-12-16T06:30:00.000Z",
          "controls": "item proposal:p-review (no Done)",
          "flags": "urgent",
          "key": "proposal:p-review",
          "kind": "proposal",
          "notes": {
            "calendar": {
              "date": "2026-12-18T12:00:00",
              "review": "invitation",
            },
            "sharedActions": [
              "a-review",
            ],
          },
          "open": "update u-review",
          "operation": "create_calendar_item",
          "summary": "Design review with the studio.",
          "title": "Invitation: Design review",
        },
        {
          "at": "2026-12-15T18:00:00.000Z",
          "controls": "item proposal:p-sync (no Done) pinned",
          "flags": "pinned",
          "key": "proposal:p-sync",
          "kind": "proposal",
          "notes": {
            "calendar": {
              "date": "2026-12-17T10:00:00.000Z",
              "review": "change",
            },
          },
          "open": "see mail [proposal:p-sync], proposal p-sync",
          "operation": "update_calendar_item",
          "summary": "Move the sync to 10:00.",
          "title": "Team sync",
        },
        {
          "at": "2026-12-16T04:00:00.000Z",
          "controls": "item proposal:p-contact (no Done)",
          "flags": "unread",
          "key": "proposal:p-contact",
          "kind": "conflict",
          "notes": {},
          "open": "see mail [proposal:p-contact], proposal p-contact",
          "operation": "identity_conflict",
          "title": "Update contact: Ana Silva",
        },
        {
          "at": "2026-12-16T04:30:00.000Z",
          "flags": "unread",
          "key": "calendar-color:["gym","","","fitness","2","#33b679","5",null,true]",
          "kind": "conflict",
          "notes": {},
          "open": "calendar-color Gym",
          "operation": "calendar_color",
          "summary": "<2026-12-17> & <2026-12-19>",
          "title": "“Gym” uses a different color from your calendar scheme.",
        },
        {
          "at": "2026-12-16T05:00:00.000Z",
          "controls": "publication u-scan",
          "key": "update:u-scan",
          "kind": "task",
          "notes": {
            "sharedActions": [],
          },
          "open": "update u-scan",
          "title": "Your weekly market scan is ready.",
        },
        {
          "at": "2026-12-16T03:00:00.000Z",
          "key": "update:u-ferry",
          "kind": "proposal",
          "notes": {
            "sharedActions": [],
          },
          "open": "update u-ferry",
          "operation": "create_calendar_item",
          "title": "Your ferry ticket is for Saturday.",
        },
      ]
    `);
  });

  it("names a company's account check after the sender, and prefixes other company actions with it", () => {
    automated.senders.add("billing@northwind.example");
    automated.senders.add("office@mori.example");
    try {
      const sources = fixtureSources();
      sources.inboxMessages = sources.inboxMessages.map(message => message.id === "m-invoice"
        ? { ...message, triage: { ...message.triage, suggestedAction: "Review and confirm your account information via the official website or app." } } : message);
      const titles = Object.fromEntries(feedFor(sources, { completed: [] }).activity.filter(row => row.message).map(row => [row.message!.id, row.title]));
      expect(titles).toMatchInlineSnapshot(`
        {
          "m-dinner": "Still open from earlier in this thread · Confirm the dinner time",
          "m-draft": "Send Lee the quote",
          "m-invoice": "Confirm your account information with Northwind Billing",
          "m-unsorted": "Mori Office · Couldn't sort automatically, check this · Lease renewal papers",
          "m-venue": "Reply to Ana with the venue choice",
        }
      `);
    } finally {
      automated.senders.clear();
    }
  });

  it("shows a calendar Proposal's date-only day at local noon, so it keeps its day west of UTC", () => {
    const review = feedFor().activity.find(row => row.key === "proposal:p-review")!;
    expect(review.notes.calendar).toEqual({ date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T12:00:00$/), review: "invitation" });
  });

  it("counts every open row, not confirmed requests, separately from the Manager greeting", () => {
    const sources = fixtureSources();
    const feed = feedFor(sources);
    expect(feed.counts.open).toBe(feed.activity.filter(row => !row.completed).length);
    expect({ ...feed.counts, needsActionCount: reconcileToday(sources).needsActionCount }).toMatchInlineSnapshot(`
      {
        "dismissed": 3,
        "doNext": 8,
        "done": 7,
        "needsActionCount": 9,
        "open": 11,
      }
    `);
  });
});

describe("Do next", () => {
  it("puts pinned rows first, then manual to-dos, keeps the projection's order otherwise, and words each row", () => {
    expect(feedFor().doNext.map(row => `${row.pinned ? "📌 " : ""}${row.unread ? "• " : ""}${row.label} · ${row.sourceTitle}: ${row.title} — ${row.meta} → ${describeOpen(row.open)} / ${describeControls({ type: "item", item: row.item })}`))
      .toMatchInlineSnapshot(`
        [
          "📌 To-do · Manual to-do: Renew the domain — Due [2026-12-25] → see work [task:t-pinned], task t-pinned / item task:t-pinned pinned",
          "• To-do · From a note: Draft the newsletter outline —  → see work [task:t-note], task t-note / item task:t-note",
          "To-do · Inbox follow-up: Book the van — Due [2026-12-15] → see work [task:t-inbox], task t-inbox / item task:t-inbox",
          "To-do · Manual to-do: File the quarterly tax form — Due [2026-12-16] → see work [task:t-tax], task t-tax / item task:t-tax",
          "Project · Spring shoot: Send the revised quote — Client sent a revised scope → see work [project:proj-quote:m-scope], project proj-quote / item project:proj-quote:m-scope chat",
          "Project · Brand refresh: Review the new moodboard — Review handoff · Project updated [2026-12-15] → see work [project:proj-review:], project proj-review / item project:proj-review: chat",
          "Project · Website: Review the overdue target — Project target is overdue. → see work [project:proj-target:], project proj-target / item project:proj-target: chat",
          "To-do · From Alba’s update: Call the printer —  → see work [task:t-update], task t-update / item task:t-update chat",
        ]
      `);
  });

  it("follows the assessment's order after pins and manual to-dos, and shows its reason", () => {
    const assessment: TodayFocus = { work: [{ key: "task:t-update", reason: "The printer closes at 5" }, { key: "project:proj-review:", reason: "The studio is waiting" }, { key: "project:proj-quote:m-scope", reason: "Quote due" }], mail: [], assessedAt: "", incomplete: false };
    expect(feedFor(fixtureSources(), { assessment }).doNext.map(row => `${row.key}: ${row.meta}`)).toMatchInlineSnapshot(`
      [
        "task:t-pinned: Due [2026-12-25]",
        "task:t-note: ",
        "task:t-inbox: Due [2026-12-15]",
        "task:t-tax: Due [2026-12-16]",
        "project:proj-target:: Project target is overdue.",
        "task:t-update: The printer closes at 5",
        "project:proj-review:: Review handoff · Project updated [2026-12-15]",
        "project:proj-quote:m-scope: Quote due",
      ]
    `);
  });
});

describe("Done and Dismissed", () => {
  it("lists confirmed requests, Done records (legacy ones titled from what is loaded), done to-dos, newest first", () => {
    const feed = feedFor();
    expect(feed.done.map(item => `${item.type} ${item.key} ${item.type === "confirmation" ? item.request.title : `${item.card}: ${item.title}`} @ ${item.at == null ? "-" : snapshotTime(item.at)}`)).toMatchInlineSnapshot(`
      [
        "done email:m-paid mail: Pay the deposit @ 2026-12-16T08:30:00.000Z",
        "task task:t-done-manual work: Pay rent @ 2026-12-16T07:30:00.000Z",
        "confirmation confirmed:m-answered Answer Rui about dates @ 2026-12-15T19:00:00.000Z",
        "task task:t-done-update work: Send the deck @ 2026-12-15T17:00:00.000Z",
        "done proposal:p-done mail: Old meeting @ 2026-12-15T09:00:00.000Z",
        "done email:delivery:gone mail: Sign the form @ 2026-12-14T09:00:00.000Z",
        "done project:proj-legacy: work: Previously completed item @ -",
      ]
    `);
    expect(feed.dismissed.map(item => `${item.key}: ${item.type === "dismissed" ? item.title : ""}`)).toMatchInlineSnapshot(`
      [
        "email:m-spam: Win a prize",
        "task:t-hidden: Hidden twice",
        "proposal:p-gone: Old proposal",
      ]
    `);
  });
});

describe("the words a row is built from", () => {
  const project = (input: Partial<TodayProjectAttention>): TodayProjectAttention =>
    ({ id: "p", title: "Spring shoot", detail: "", nextStep: "", reason: "handoff", href: "", updatedAt: "", ...input });
  it("asks for a project's saved next step, else its status, else a review", () => {
    expect([
      todayProjectAction(project({ nextStep: " Send the quote ", detail: "Scope changed" }), words),
      todayProjectAction(project({ detail: "Scope changed" }), words),
      todayProjectAction(project({}), words),
      todayProjectAction(project({ reason: "target", detail: "Project target overdue" }), words),
      todayProjectAction(project({ reason: "milestone", detail: "Moodboard" }), words),
    ]).toEqual(["Send the quote", "Scope changed", "Review handoff", "Review the overdue target", "Moodboard"]);
  });
  it("dates a to-do by its date-only deadline first, then its deadline, then its due time", () => {
    expect([
      todayTaskDeadline({ id: "t", title: "", status: "open", updatedAt: "", deadlineDate: "2026-12-20", deadlineAt: "2026-12-21T10:00:00Z" }, words),
      todayTaskDeadline({ id: "t", title: "", status: "open", updatedAt: "", dueAt: "2026-12-22T10:00:00Z" }, words),
      todayTaskDeadline({ id: "t", title: "", status: "open", updatedAt: "", dueAt: "soon" }, words),
    ]).toEqual(["Due [2026-12-20]", "Due [2026-12-22]", ""]);
  });
});

describe("the Today window", () => {
  const detailWords: TodayDetailWords = { projectNextStep: "Project next step", todo: "To-do", calendarEvent: "Calendar event", updateFromAlba: "Update from Alba", email: "Email", backToProject: "Back to project", backToEventDates: "Back to event dates" };
  const sources = fixtureSources();
  const { groupedInbox, projectAttention, activeProposals, previewUpdates } = reconcileToday(sources);
  const reader = groupedInbox.find(message => message.id === "m-venue");
  it("titles each kind of window, widens conversations and attributes them", () => {
    const view = (detail: Parameters<typeof todayDetailWindow>[0], options: { unread?: true } = {}) => {
      const { title, wide, attributed, back } = todayDetailWindow(detail, { readerMessage: options.unread ? undefined : reader, groupedInbox }, detailWords);
      return [title, wide && "wide", attributed && "attributed", back && `${back.label} → ${back.to.kind}`].filter(Boolean).join(" | ");
    };
    const project = projectAttention[0];
    const ferry = previewUpdates.find(message => message.id === "u-ferry")!;
    const review = previewUpdates.find(message => message.id === "u-review")!;
    expect([
      view({ kind: "project", project }),
      view({ kind: "task", task: sources.workspace.tasks[0] }),
      view({ kind: "calendar-color", groupKey: "g", title: "Gym" }),
      view({ kind: "proposal", packet: activeProposals.find(packet => packet.id === "p-walkthrough")! }),
      view({ kind: "proposal", packet: activeProposals.find(packet => packet.id === "p-sync")! }),
      view({ kind: "update", message: ferry, conversationId: "c", colorGroup: { groupKey: "g", title: "Gym" } }),
      view({ kind: "update", message: review, conversationId: "c" }),
      view({ kind: "update", message: { ...review, proactive: undefined }, conversationId: "c" }),
      view({ kind: "email", emailId: "m-venue", conversation: true }),
      view({ kind: "email", emailId: "m-venue", conversation: true }, { unread: true }),
      view({ kind: "email", emailId: "m-venue", project }),
    ]).toMatchInlineSnapshot(`
      [
        "Project next step",
        "To-do",
        "Gym | attributed",
        "Venue for the launch | wide | attributed",
        "Team sync | wide | attributed",
        "Ferry to Oshima | wide | attributed | Back to event dates → calendar-color",
        "Update from Alba | wide | attributed",
        "Update from Alba | wide | attributed",
        "Venue for the launch | wide | attributed",
        "Email | wide | attributed",
        "Email | Back to project → project",
      ]
    `);
  });
});
