import { describe, expect, it } from "vitest";
import { mailCapabilities, mirrorsMailboxActions, type MailTransport } from "./email-accounts";

// The transport-string checks that the mail modules made before they asked capabilities.
// Each capability must answer exactly as its check did, for every transport.
const before = {
  sync: (transport: string) => transport !== "legacy_smtp",
  mirrors: (account: { enabled?: boolean; sync_actions: boolean; transport: string }) =>
    !(account.enabled === false || !account.sync_actions || account.transport === "legacy_smtp"),
  stateFromLabels: (transport: string) => transport === "gmail_api",
  folderScopedIds: (transport: string) => transport === "imap_smtp",
  batchReadMirror: (transport: string) => transport === "gmail_api" || transport === "graph",
};

const table: Array<[MailTransport, { sync: boolean; mirrors: boolean; stateFromLabels: boolean; folderScopedIds: boolean; batchReadMirror: boolean }]> = [
  ["gmail_api", { sync: true, mirrors: true, stateFromLabels: true, folderScopedIds: false, batchReadMirror: true }],
  ["graph", { sync: true, mirrors: true, stateFromLabels: false, folderScopedIds: false, batchReadMirror: true }],
  ["imap_smtp", { sync: true, mirrors: true, stateFromLabels: false, folderScopedIds: true, batchReadMirror: false }],
  ["legacy_smtp", { sync: false, mirrors: false, stateFromLabels: false, folderScopedIds: false, batchReadMirror: false }],
];

describe("mail capabilities", () => {
  it.each(table)("answer for %s as the transport checks did", (transport, expected) => {
    const capabilities = mailCapabilities(transport);
    const account = { enabled: true, sync_actions: true, transport };
    const actual = {
      sync: capabilities.sync,
      mirrors: mirrorsMailboxActions(account),
      stateFromLabels: capabilities.stateFromLabels,
      folderScopedIds: capabilities.folderScopedIds,
      batchReadMirror: capabilities.batchReadMirror,
    };
    expect(actual).toEqual(expected);
    expect(actual).toEqual({
      sync: before.sync(transport),
      mirrors: before.mirrors(account),
      stateFromLabels: before.stateFromLabels(transport),
      folderScopedIds: before.folderScopedIds(transport),
      batchReadMirror: before.batchReadMirror(transport),
    });
  });

  it("answer an unknown stored transport as the transport checks did", () => {
    const transport = "unknown_transport" as MailTransport;
    const capabilities = mailCapabilities(transport);
    expect(capabilities.sync).toBe(before.sync(transport));
    expect(capabilities.stateFromLabels).toBe(before.stateFromLabels(transport));
    expect(capabilities.folderScopedIds).toBe(before.folderScopedIds(transport));
    expect(capabilities.batchReadMirror).toBe(before.batchReadMirror(transport));
    expect(mirrorsMailboxActions({ sync_actions: true, transport })).toBe(before.mirrors({ sync_actions: true, transport }));
  });

  it.each(table)("mirror nothing for a %s account that is off or keeps actions local", (transport) => {
    for (const account of [
      { enabled: false, sync_actions: true, transport },
      { enabled: true, sync_actions: false, transport },
      { sync_actions: false, transport },
    ]) {
      expect(mirrorsMailboxActions(account)).toBe(false);
      expect(mirrorsMailboxActions(account)).toBe(before.mirrors(account));
    }
    // An account with no enabled setting stored counts as on.
    expect(mirrorsMailboxActions({ sync_actions: true, transport })).toBe(before.mirrors({ sync_actions: true, transport }));
  });

  it("leave the existing capabilities as they were", () => {
    expect(mailCapabilities("graph", { readOnly: true }).send).toBe(false);
    expect(mailCapabilities("gmail_api").labels).toBe(true);
    expect(mailCapabilities("imap_smtp").mailboxActions).toBe("server_dependent");
    expect(mailCapabilities("legacy_smtp")).toMatchObject({ sync: false, folders: false, mailboxActions: "unavailable" });
  });
});
