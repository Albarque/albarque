import { describe, expect, it } from "vitest";
import { fixtureCompleted, fixtureSources, fixtureState } from "./__fixtures__/today-sources";
import { projectTodayActivity, reconcileToday } from "./today-projection";
/** Characterization: what the projection shows for one realistic Today, as it stood before the Today feed module. */

describe("reconcileToday", () => {
  const projection = reconcileToday(fixtureSources());

  it("picks the Do next rows, the mail shortlist and the Proposals that earn a row", () => {
    expect({
      day: projection.day,
      projectAttention: projection.projectAttention.map(project => [project.id, project.reason, Boolean(project.conflictReply)]),
      manualTasks: projection.manualTasks.map(task => task.id),
      updateTasks: projection.updateTasks.map(task => task.id),
      visibleWorkIds: projection.visibleWorkIds,
      visibleMail: projection.visibleMail.map(message => message.id),
      olderEmails: projection.olderEmails.map(message => message.id),
      activeProposals: projection.activeProposals.map(packet => packet.id),
      mailIds: projection.mailIds,
      threadRows: [...projection.threadRows],
    }).toMatchInlineSnapshot(`
      {
        "activeProposals": [
          "p-walkthrough",
          "p-review",
          "p-sync",
          "p-contact",
        ],
        "day": "2026-12-16",
        "mailIds": [
          "email:m-venue",
          "email:delivery:inv-4411",
          "email:m-dinner",
          "email:m-unsorted",
          "email:m-draft",
          "proposal:p-walkthrough",
          "proposal:p-review",
          "proposal:p-sync",
          "proposal:p-contact",
        ],
        "manualTasks": [
          "t-note",
          "t-inbox",
          "t-tax",
          "t-pinned",
        ],
        "olderEmails": [],
        "projectAttention": [
          [
            "proj-clash",
            "handoff",
            true,
          ],
          [
            "proj-quote",
            "handoff",
            false,
          ],
          [
            "proj-review",
            "handoff",
            false,
          ],
          [
            "proj-target",
            "target",
            false,
          ],
        ],
        "threadRows": [
          [
            "email:m-venue",
            [
              "email:m-venue",
              "proposal:p-walkthrough",
            ],
          ],
          [
            "email:m-dinner",
            [
              "email:m-dinner",
            ],
          ],
          [
            "email:m-unsorted",
            [
              "email:m-unsorted",
            ],
          ],
          [
            "email:delivery:inv-4411",
            [
              "email:delivery:inv-4411",
            ],
          ],
          [
            "email:m-draft",
            [
              "email:m-draft",
            ],
          ],
          [
            "proposal:p-review",
            [
              "proposal:p-review",
            ],
          ],
          [
            "proposal:p-contact",
            [
              "proposal:p-contact",
            ],
          ],
          [
            "proposal:p-sync",
            [
              "proposal:p-sync",
            ],
          ],
        ],
        "updateTasks": [
          "t-update",
        ],
        "visibleMail": [
          "m-venue",
          "m-invoice",
          "m-dinner",
          "m-unsorted",
          "m-draft",
        ],
        "visibleWorkIds": [
          "project:proj-quote:m-scope",
          "project:proj-review:",
          "project:proj-target:",
          "task:t-note",
          "task:t-inbox",
          "task:t-tax",
          "task:t-pinned",
          "task:t-update",
        ],
      }
    `);
  });

  it("curates the Updates and names the Proposal each presents", () => {
    expect({
      previewUpdates: projection.previewUpdates.map(message => message.id),
      visibleUpdates: projection.visibleUpdates.map(message => message.id),
      latestUpdates: projection.latestUpdates.map(item => item.id),
      updateRows: [...projection.updateRows],
      proposalByUpdate: [...projection.proposalByUpdate].map(([id, packet]) => [id, packet.id]),
      colorGroups: [...projection.colorGroups.values()].map(group => group.map(({ message }) => message.id)),
    }).toMatchInlineSnapshot(`
      {
        "colorGroups": [
          [
            "u-gym-1",
            "u-gym-2",
          ],
        ],
        "latestUpdates": [
          "u-review",
          "u-scan",
          "u-gym-2",
          "u-gym-1",
          "u-ferry",
        ],
        "previewUpdates": [
          "u-review",
          "u-scan",
          "u-gym-2",
          "u-gym-1",
          "u-ferry",
        ],
        "proposalByUpdate": [
          [
            "u-review",
            "p-review",
          ],
        ],
        "updateRows": [
          [
            "u-review",
            "proposal",
          ],
          [
            "u-scan",
            "task",
          ],
          [
            "u-gym-2",
            "conflict",
          ],
          [
            "u-gym-1",
            "conflict",
          ],
          [
            "u-ferry",
            "proposal",
          ],
        ],
        "visibleUpdates": [
          "u-review",
          "u-scan",
          "u-gym-2",
          "u-gym-1",
          "u-ferry",
        ],
      }
    `);
  });

  it("counts and reports what is new", () => {
    expect({
      doNextCount: projection.doNextCount,
      needsActionCount: projection.needsActionCount,
      unseen: projection.unseen,
      unseenTotal: projection.unseenTotal,
      focusSources: projection.focusSources.map(source => source.key),
    }).toMatchInlineSnapshot(`
      {
        "doNextCount": 8,
        "focusSources": [
          "project:proj-quote:m-scope",
          "project:proj-review:",
          "project:proj-target:",
          "task:t-update",
          "email:m-venue",
          "email:delivery:inv-4411",
          "email:m-dinner",
          "email:m-unsorted",
          "email:m-draft",
        ],
        "needsActionCount": 9,
        "unseen": {
          "mail": [
            "email:m-venue",
            "email:m-dinner",
            "proposal:p-contact",
          ],
          "schedule": [],
          "updates": [
            "u-gym-1",
          ],
          "work": [
            "task:t-note",
          ],
        },
        "unseenTotal": 5,
      }
    `);
  });

  it("lets the focus assessment hide reviewed work it left out, but never pinned or unreviewed work", () => {
    const sources = fixtureSources();
    const reviewed = reconcileToday(sources).focusSources;
    const focused = reconcileToday(sources, {
      assessment: { work: [{ key: "project:proj-quote:m-scope", reason: "The client is waiting" }], mail: [], assessedAt: "", incomplete: false },
      reviewedSources: [...reviewed, { key: "task:t-pinned", kind: "task", id: "t-pinned", version: "" }],
    });
    expect(focused.visibleWorkIds).toMatchInlineSnapshot(`
      [
        "project:proj-quote:m-scope",
        "task:t-note",
        "task:t-inbox",
        "task:t-tax",
        "task:t-pinned",
      ]
    `);
  });

  it("shows nothing as new before the User's state has been read", () => {
    const projection = reconcileToday(fixtureSources({ state: undefined }));
    expect([projection.unseenTotal, projection.visibleWorkIds.length, projection.activeProposals.length]).toMatchInlineSnapshot(`
      [
        0,
        7,
        5,
      ]
    `);
  });
});

describe("projectTodayActivity", () => {
  it("splits confirmed requests by day, lets the next open part lead a settled thread, and counts open rows", () => {
    const activity = projectTodayActivity(reconcileToday(fixtureSources()), fixtureCompleted());
    expect({
      confirmedToday: activity.confirmedToday.map(request => request.id),
      confirmedEarlier: activity.confirmedEarlier.map(request => request.id),
      mail: activity.mail.map(row => ({ key: row.key, unread: row.unread, members: row.members, proposals: row.proposals.map(packet => packet.id) })),
      rows: activity.rows.map(row => ({
        key: row.key, type: row.type, unread: row.unread, members: row.members, proposals: row.proposals?.map(packet => packet.id),
        ...(row.type === "update" ? { kind: row.kind, operation: row.operation, urgent: row.urgent, presentsCalendarProposal: row.presentsCalendarProposal, proposal: row.proposal?.id } : {}),
        ...(row.type === "color" ? { groupKey: row.groupKey } : {}),
      })),
      openCount: activity.openCount,
    }).toMatchInlineSnapshot(`
      {
        "confirmedEarlier": [
          "m-answered",
        ],
        "confirmedToday": [
          "m-signed",
          "m-unsorted",
        ],
        "mail": [
          {
            "key": "email:m-venue",
            "members": [
              "email:m-venue",
              "proposal:p-walkthrough",
            ],
            "proposals": [
              "p-walkthrough",
            ],
            "unread": true,
          },
          {
            "key": "email:delivery:inv-4411",
            "members": [
              "email:delivery:inv-4411",
            ],
            "proposals": [],
            "unread": false,
          },
          {
            "key": "email:m-dinner",
            "members": [
              "email:m-dinner",
            ],
            "proposals": [],
            "unread": true,
          },
          {
            "key": "email:m-draft",
            "members": [
              "email:m-draft",
            ],
            "proposals": [],
            "unread": false,
          },
        ],
        "openCount": 11,
        "rows": [
          {
            "key": "proposal:p-review",
            "kind": "proposal",
            "members": [
              "proposal:p-review",
            ],
            "operation": "create_calendar_item",
            "presentsCalendarProposal": true,
            "proposal": "p-review",
            "proposals": [
              "p-review",
            ],
            "type": "update",
            "unread": false,
            "urgent": true,
          },
          {
            "key": "proposal:p-sync",
            "members": [
              "proposal:p-sync",
            ],
            "proposals": [
              "p-sync",
            ],
            "type": "proposal",
            "unread": false,
          },
          {
            "key": "proposal:p-contact",
            "members": [
              "proposal:p-contact",
            ],
            "proposals": [
              "p-contact",
            ],
            "type": "proposal",
            "unread": true,
          },
          {
            "groupKey": "["gym","","","fitness","2","#33b679","5",null,true]",
            "key": "calendar-color:["gym","","","fitness","2","#33b679","5",null,true]",
            "members": undefined,
            "proposals": undefined,
            "type": "color",
            "unread": true,
          },
          {
            "key": "update:u-scan",
            "kind": "task",
            "members": undefined,
            "operation": undefined,
            "presentsCalendarProposal": false,
            "proposal": undefined,
            "proposals": [],
            "type": "update",
            "unread": false,
            "urgent": false,
          },
          {
            "key": "update:u-ferry",
            "kind": "proposal",
            "members": undefined,
            "operation": "create_calendar_item",
            "presentsCalendarProposal": false,
            "proposal": undefined,
            "proposals": [],
            "type": "update",
            "unread": false,
            "urgent": false,
          },
        ],
      }
    `);
  });

  it("keeps the email row when nothing in its thread was confirmed", () => {
    const activity = projectTodayActivity(reconcileToday(fixtureSources()), []);
    expect([activity.mail.map(row => row.key), activity.openCount]).toMatchInlineSnapshot(`
      [
        [
          "email:m-venue",
          "email:delivery:inv-4411",
          "email:m-dinner",
          "email:m-unsorted",
          "email:m-draft",
        ],
        12,
      ]
    `);
  });

  it("counts open rows differently from the Manager greeting's needsActionCount", () => {
    const state = fixtureState();
    const projection = reconcileToday(fixtureSources({ state }));
    const activity = projectTodayActivity(projection, fixtureCompleted());
    expect({ needsActionCount: projection.needsActionCount, openCount: activity.openCount }).toMatchInlineSnapshot(`
      {
        "needsActionCount": 9,
        "openCount": 11,
      }
    `);
  });
});
