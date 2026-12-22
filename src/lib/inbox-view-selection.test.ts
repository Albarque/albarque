import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importLegacyInboxExclusions, readInboxQueryParams, regularMailStatuses, visibleMailStatuses, type InboxQuery } from "@/lib/inbox-query";
import { folderSearchQuery } from "@/lib/mail-folders-client";
import type { MailStatus } from "@/lib/types";
import { useInboxMailboxState } from "@/components/manager-workspace/inbox/use-inbox-mailbox-state";
import {
  accountInboxPicks, backFromOnlyInboxCategory, canonicalInboxHref, categoryPicksAsSlugs, cycleInboxChip, getInboxOnlyView, hasInboxFilterParams,
  inboxChipStorageKey, inboxEffectivePicks, inboxMailboxParams, inboxMailboxView, inboxMailStatuses, inboxOnlyViewScope, inboxQueryForChipSelections,
  inboxSearchHref, inboxSearchToolsQuery, inboxSelectionHref, inboxSelectionParams, inboxSelectionTarget, inboxViewQuery, initialInboxPicks,
  legacyInboxMailbox, migratedInboxPicks, onInboxMailboxRequest, onInboxSelectionRequest, readInboxChipSelections, recentPicksBeforeClick,
  requestInboxMailbox, requestInboxSelection, resetInboxViewSelectionForTests, saveInboxChipSelections, setCategoryHidden, setLeftOutOfInbox,
  setPicksBeforeClick, setSidebarInboxAccounts, setSidebarMailbox, setSortingHidden, showOnlyInboxCategory, sortingKey, startupInboxPicks, withInboxLeaveOuts,
  type InboxAddressState, type InboxSelectionStorage,
} from "./inbox-view-selection";
import { useHiddenSorting, useInboxLeftOut, useInboxOnlyView, useSidebarInboxAccounts, useSidebarMailbox } from "./use-inbox-view-selection";
/**
 * The Inbox view selection through its interface. The address, saved-pick, device-list and query
 * expectations were pinned against main 39b95ec before the selection moved here, and still hold.
 */

type RouteView = {
  accountIds: string[]; statuses: string[]; categories: string[]; leftOut: ReadonlySet<string>; specialWorkflow: MailStatus | null;
  snoozed: boolean; muted: boolean; flag: InboxQuery["flag"]; flagged: boolean; unread: boolean; priority: InboxQuery["priority"]; q: string; sort: InboxQuery["sort"];
};
/** The queries the Inbox page derives, the way it chains them. */
function routeQueries(v: RouteView) {
  const effectiveSelection = inboxEffectivePicks({ statuses: v.statuses, categories: v.categories }, v.leftOut, v.q);
  const mailStatusFilter = inboxMailStatuses(v.specialWorkflow, effectiveSelection);
  const activeInboxQuery = inboxViewQuery(mailStatusFilter, effectiveSelection, v);
  const searchToolsQuery = inboxSearchToolsQuery(activeInboxQuery, v.categories, effectiveSelection);
  return { effectiveSelection, mailStatusFilter, activeInboxQuery, searchToolsQuery };
}
const href = (search: string, updates: Parameters<typeof canonicalInboxHref>[2]) => canonicalInboxHref("/inbox", search, updates);
const plainAddress: InboxAddressState = {
  picks: { statuses: [], categories: [] }, legacyMailbox: undefined, requestedMailbox: null,
  priority: "all", flag: "all", flagged: false, unread: false, q: "", sort: "newest",
};

const base: RouteView = {
  accountIds: [], statuses: [], categories: [], leftOut: new Set(), specialWorkflow: null, snoozed: false, muted: false,
  flag: "all", flagged: false, unread: false, priority: "all", q: "", sort: "newest",
};
const accountA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accountB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  window.localStorage.clear();
  resetInboxViewSelectionForTests();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Inbox address written by the Inbox (setParams)", () => {
  it("writes the picks and filters in canonical order, after which other parameters keep theirs", () => {
    const updates = inboxSelectionParams({
      ...plainAddress, picks: { statuses: ["important", "!fyi", "suggestions"], categories: ["work", "!news"] },
      priority: "high", flagged: true, q: "from:a b", sort: "priority",
    });
    expect(updates).toEqual({
      workflow: ["important", "suggestions"], excludeWorkflow: ["fyi"], mailView: null, view: null, action: null, priority: "high",
      flag: "all", flagged: "true", unread: null, category: ["work", "!news"], q: "from:a b", sort: "priority", label: null,
    });
    expect(href("?message=m1&mailView=inbox&accountId=" + accountA + "&label=x&view=fyi", updates))
      .toBe("/inbox?workflow=important&workflow=suggestions&excludeWorkflow=fyi&category=work&category=%21news&priority=high&flagged=true&q=from%3Aa+b&sort=priority&message=m1&accountId=" + accountA);
  });

  it("writes nothing for the plain Inbox and keeps the message", () => {
    const updates = inboxSelectionParams(plainAddress);
    expect(href("", updates)).toBe("/inbox");
    expect(href("?workflow=fyi&message=m1&q=old", updates)).toBe("/inbox?message=m1");
  });

  it("keeps a legacy spam or trash address until a mailbox is asked for", () => {
    const selection: InboxAddressState = { ...plainAddress, picks: { statuses: ["fyi"], categories: [] }, flag: "risk", unread: true };
    const legacy = inboxSelectionParams({ ...selection, legacyMailbox: "trash", requestedMailbox: null });
    expect(href("?workflow=trash", legacy)).toBe("/inbox?workflow=trash&flag=risk&unread=true");
    const requested = inboxSelectionParams({ ...selection, legacyMailbox: "trash", requestedMailbox: "sent" });
    expect(href("?workflow=trash&mailbox=sent", requested)).toBe("/inbox?workflow=fyi&flag=risk&unread=true&mailbox=sent");
    expect(legacyInboxMailbox(new URLSearchParams("workflow=fyi&workflow=trash&workflow=spam"))).toBe("trash");
    expect(legacyInboxMailbox(new URLSearchParams("workflow=fyi"))).toBeUndefined();
  });

  it("dedupes and drops empty list entries, leaves an unchanged list as it is, and moves canonical keys first", () => {
    expect(href("", { workflow: ["fyi", "", "fyi", "done"] })).toBe("/inbox?workflow=fyi&workflow=done");
    expect(href("?zeta=1&category=b&category=a&refine=filters&categoryPicker=1&workflow=x", { category: ["b", "a"] }))
      .toBe("/inbox?workflow=x&category=b&category=a&refine=filters&categoryPicker=1&zeta=1");
    expect(href("?priority=high&flag=vip&sort=priority", { priority: "all", flag: "", sort: null }))
      .toBe("/inbox");
    expect(href("?b=2&a=1", { message: "m 2" })).toBe("/inbox?b=2&a=1&message=m+2");
    expect(href("", { accountId: [accountB, accountA] }))
      .toBe("/inbox?accountId=" + accountB + "&accountId=" + accountA);
  });

  it("writes the mailbox on a mailbox switch and rewrites a legacy folder address as the picks", () => {
    expect(inboxMailboxParams("sent", undefined, ["fyi"])).toEqual({ mailbox: "sent", message: null, refine: null });
    expect(inboxMailboxParams("inbox", "spam", ["fyi", "!done", "spam"])).toEqual({ mailbox: null, workflow: ["fyi"], message: null, refine: null });
    expect(href("?workflow=spam&message=m1&refine=filters", inboxMailboxParams("inbox", "spam", ["fyi"])))
      .toBe("/inbox?workflow=fyi");
  });
});

describe("Inbox address written by the sidebar (inboxSelectionHref)", () => {
  it("writes picks in the Inbox's canonical form, so each view has one address", () => {
    expect(inboxSelectionHref([], [])).toBe("/inbox");
    expect(inboxSelectionHref(["important", "!fyi"], ["work"])).toBe("/inbox?workflow=important&excludeWorkflow=fyi&category=work");
    // An exclusion picked first still follows the picked statuses, and repeats are dropped.
    expect(inboxSelectionHref(["!fyi", "important", "important"], ["a b", "!news", "a b"]))
      .toBe("/inbox?workflow=important&excludeWorkflow=fyi&category=a+b&category=%21news");
    // The same address the Inbox page writes for the same picks.
    const picks = { statuses: ["!done", "fyi", "!done", "important"], categories: ["!news", "work"] };
    expect(inboxSelectionHref(picks.statuses, picks.categories)).toBe(href("", inboxSelectionParams({ ...plainAddress, picks })));
  });

  it("opens a mailbox folder as a search, encoded as form data the way the Inbox writes q", () => {
    expect(inboxSearchHref("a b!(c)")).toBe("/inbox?q=a+b%21%28c%29");
    expect(inboxSearchHref("a b!(c)")).toBe(href("", { q: "a b!(c)" }));
    const q = folderSearchQuery(accountA);
    expect(inboxSearchHref(q)).toBe(href("", inboxSelectionParams({ ...plainAddress, q })));
    expect(new URLSearchParams(inboxSearchHref(q).split("?")[1]).get("q")).toBe(q);
  });

  it("keeps the Inbox's account filter in the address, where the Inbox page writes it", () => {
    const accounts = [accountA, accountB].join(",");
    const picks = { statuses: ["!done", "fyi"], categories: ["work"] };
    expect(inboxSelectionHref(picks.statuses, picks.categories, accounts))
      .toBe("/inbox?workflow=fyi&excludeWorkflow=done&category=work&accountId=" + accountA + "&accountId=" + accountB);
    expect(inboxSelectionHref(picks.statuses, picks.categories, accounts))
      .toBe(href("?accountId=" + accountA + "&accountId=" + accountB, inboxSelectionParams({ ...plainAddress, picks })));
    expect(inboxSelectionHref([], [], accountA)).toBe("/inbox?accountId=" + accountA);
    expect(inboxSearchHref("a b", accountA)).toBe("/inbox?q=a+b&accountId=" + accountA);
    expect(inboxSelectionTarget({ statuses: ["fyi"], categories: [] }, true, accountA)).toBe("/inbox?workflow=fyi&accountId=" + accountA);
    expect(inboxSelectionTarget({ statuses: [], categories: [], q: "a b" }, true, accountA)).toBe("/inbox?q=a+b&accountId=" + accountA);
  });

  it("hands picks to a loaded Inbox, and otherwise or from another mailbox opens them by address", () => {
    expect(inboxSelectionTarget({ statuses: ["fyi"], categories: ["work"] }, false)).toBe("/inbox?workflow=fyi&category=work");
    const taken: unknown[] = [];
    const stop = onInboxSelectionRequest(request => taken.push(request));
    expect(inboxSelectionTarget({ statuses: ["fyi"], categories: ["work"] }, false)).toBe("/inbox");
    expect(inboxSelectionTarget({ statuses: [], categories: [], q: "a b" }, false)).toBe("/inbox");
    expect(inboxSelectionTarget({ statuses: [], categories: [], q: "a b" }, true)).toBe("/inbox?q=a+b");
    expect(inboxSelectionTarget({ statuses: ["!fyi"], categories: [] }, true)).toBe("/inbox?excludeWorkflow=fyi");
    stop();
    expect(taken).toEqual([{ statuses: ["fyi"], categories: ["work"] }, { statuses: [], categories: [], q: "a b" }]);
  });
});

describe("Inbox address read by the Inbox", () => {
  it("says which addresses carry filters", () => {
    expect(hasInboxFilterParams(new URLSearchParams(""))).toBe(false);
    expect(hasInboxFilterParams(new URLSearchParams("q=x&accountId=" + accountA + "&message=m"))).toBe(false);
    for (const key of ["mailView", "workflow", "excludeWorkflow", "view", "category", "label"]) {
      expect(hasInboxFilterParams(new URLSearchParams(key + "=x"))).toBe(true);
    }
  });

  it("reads the query, dropping what it does not support", () => {
    expect(readInboxQueryParams(new URLSearchParams(""))).toEqual({
      workflows: [], category: [], priority: "all", flag: "all", flagged: false, unread: false, q: "", sort: "newest",
    });
    expect(readInboxQueryParams(new URLSearchParams(
      "workflow=important&workflow=bogus&category=work&category=!news&priority=high&flag=vip&flagged=true&unread=true&q=hello&sort=priority&accountId=" + accountB + "&accountId=" + accountA)))
      .toEqual({
        accountIds: [accountA, accountB], workflows: ["important"], category: ["work", "!news"], priority: "high", flag: "vip",
        flagged: true, unread: true, q: "hello", sort: "priority",
      });
    expect(readInboxQueryParams(new URLSearchParams("workflow=important&excludeWorkflow=fyi&label=q:done&accountId=" + accountA)))
      .toEqual({ accountId: accountA, workflows: ["important", "done"], category: [], priority: "all", flag: "all", flagged: false, unread: false, q: "", sort: "newest" });
    expect(readInboxQueryParams(new URLSearchParams("view=fyi&priority=urgent&accountId=nope&category=" + "x".repeat(121))))
      .toEqual({ workflows: ["fyi"], category: [], priority: "all", flag: "all", flagged: false, unread: false, q: "", sort: "newest" });
  });

  it("starts the picks from the address, or from saved picks once migrated", () => {
    const params = (search: string) => new URLSearchParams(search);
    const routeInitialPicks = (p: URLSearchParams, saved: Parameters<typeof initialInboxPicks>[2]) => initialInboxPicks(p, readInboxQueryParams(p), saved);
    expect(routeInitialPicks(params(""), undefined)).toEqual({ statuses: [], categories: [] });
    expect(routeInitialPicks(params("workflow=important&workflow=waiting&workflow=spam&excludeWorkflow=done&excludeWorkflow=waiting&category=work"), undefined))
      .toEqual({ statuses: ["important", "fyi", "!done"], categories: ["work"] });
    expect(routeInitialPicks(params("mailView=following&workflow=done"), undefined)).toEqual({ statuses: ["fyi"], categories: [] });
    expect(routeInitialPicks(params("mailView=inbox"), undefined)).toEqual({ statuses: ["suggestions", "important"], categories: [] });
    expect(routeInitialPicks(params("mailView=inbox&workflow=done"), undefined)).toEqual({ statuses: ["done"], categories: [] });
    const saved = { categoryDefaultsMigrated: true, statuses: ["waiting", "!done"], categories: ["!news"] };
    expect(routeInitialPicks(params("workflow=important"), saved)).toEqual({ statuses: ["fyi", "!done"], categories: ["!news"] });
    expect(routeInitialPicks(params("workflow=important"), { ...saved, categoryDefaultsMigrated: false })).toEqual({ statuses: ["important"], categories: [] });
    expect(migratedInboxPicks(saved)).toEqual({ statuses: ["fyi", "!done"], categories: ["!news"] });
    expect(migratedInboxPicks({ ...saved, categoryDefaultsMigrated: false })).toBeNull();
    expect(migratedInboxPicks(null)).toBeNull();
  });
});

describe("Inbox mailbox from the address", () => {
  const mailbox = (requested: string | null, legacy?: string) => {
    const { result } = renderHook(() => useInboxMailboxState(requested, legacy));
    const { mailboxView, outboundView, specialWorkflow, snoozedView, mutedView, composeOpen, mailboxChanged } = result.current;
    return { mailboxView, outboundView, specialWorkflow, snoozedView, mutedView, composeOpen, mailboxChanged };
  };
  it("reads the mailbox, a legacy folder workflow, and compose", () => {
    expect(mailbox(null)).toEqual({ mailboxView: "inbox", outboundView: null, specialWorkflow: null, snoozedView: false, mutedView: false, composeOpen: false, mailboxChanged: false });
    expect(mailbox("sent")).toEqual({ mailboxView: "sent", outboundView: "sent", specialWorkflow: null, snoozedView: false, mutedView: false, composeOpen: false, mailboxChanged: true });
    expect(mailbox("drafts", "spam").outboundView).toBe("drafts");
    expect(mailbox(null, "trash")).toEqual({ mailboxView: "trash", outboundView: null, specialWorkflow: "trash", snoozedView: false, mutedView: false, composeOpen: false, mailboxChanged: true });
    expect(mailbox("snoozed")).toMatchObject({ mailboxView: "snoozed", snoozedView: true, mutedView: false });
    expect(mailbox("muted")).toMatchObject({ mailboxView: "muted", snoozedView: false, mutedView: true });
    expect(mailbox("compose")).toMatchObject({ mailboxView: "inbox", composeOpen: true, mailboxChanged: false });
    expect(mailbox("bogus", "spam")).toMatchObject({ mailboxView: "spam", specialWorkflow: "spam" });
    expect(inboxMailboxView("trash", "spam")).toEqual({ mailboxView: "trash", outboundView: null, specialWorkflow: "trash", snoozedView: false, mutedView: false });
  });
});

describe("Saved picks in localStorage", () => {
  it("saves per user and account scope, without the spam and trash folders", () => {
    expect(inboxChipStorageKey("u1", "")).toBe("om-inbox-chips:u1:");
    saveInboxChipSelections("u1", accountA + "," + accountB, ["fyi", "spam", "!done", "trash"], ["work", "!news"]);
    expect(window.localStorage.getItem("om-inbox-chips:u1:" + accountA + "," + accountB))
      .toBe('{"statuses":["fyi","!done"],"categories":["work","!news"],"categoryDefaultsMigrated":true}');
    expect(readInboxChipSelections("u1", accountA + "," + accountB)).toEqual({ categoryDefaultsMigrated: true, statuses: ["fyi", "!done"], categories: ["work", "!news"] });
    expect(readInboxChipSelections("u1", "")).toBeNull();
  });

  it("reads older and damaged entries leniently", () => {
    window.localStorage.setItem("om-inbox-chips:u1:", '{"statuses":["fyi",3],"categories":[null,"a"]}');
    expect(readInboxChipSelections("u1", "")).toEqual({ categoryDefaultsMigrated: false, statuses: ["fyi"], categories: ["a"] });
    window.localStorage.setItem("om-inbox-chips:u1:", '{"statuses":"fyi","categories":[]}');
    expect(readInboxChipSelections("u1", "")).toBeNull();
    window.localStorage.setItem("om-inbox-chips:u1:", "not json");
    expect(readInboxChipSelections("u1", "")).toBeNull();
  });

  it("reads and writes through the storage it is given", () => {
    const entries = new Map<string, string>();
    const storage = (): InboxSelectionStorage => ({ getItem: key => entries.get(key) ?? null, setItem: (key, value) => { entries.set(key, value); } });
    saveInboxChipSelections("u2", "", ["spam", "important"], [], storage);
    expect([...entries]).toEqual([["om-inbox-chips:u2:", '{"statuses":["important"],"categories":[],"categoryDefaultsMigrated":true}']]);
    expect(readInboxChipSelections("u2", "", storage)).toEqual({ categoryDefaultsMigrated: true, statuses: ["important"], categories: [] });
    expect(window.localStorage.length).toBe(0);
    expect(readInboxChipSelections("u2", "", () => { throw new Error("no storage"); })).toBeNull();
  });

  it("carries on when storage is unavailable", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    expect(readInboxChipSelections("u1", "")).toBeNull();
    expect(() => saveInboxChipSelections("u1", "", ["fyi"], [])).not.toThrow();
    getItem.mockRestore();
    setItem.mockRestore();
  });
});

describe("Leave-outs on this device", () => {
  it("keeps left-out and hidden keys as sorted lines, and counts hidden categories as left out", () => {
    const { result } = renderHook(() => ({ leftOut: useInboxLeftOut(), hidden: useHiddenSorting() }));
    expect(sortingKey("status", "fyi")).toBe("status:fyi");
    act(() => {
      setLeftOutOfInbox("status:fyi", true);
      setLeftOutOfInbox("category:b", true);
      setSortingHidden("category:old", true);
      setSortingHidden("status:done", true);
    });
    expect(window.localStorage.getItem("albarque.inbox.leftOut")).toBe("category:b\nstatus:fyi");
    expect(window.localStorage.getItem("albarque.sidebar.hiddenSorting")).toBe("category:old\nstatus:done");
    expect([...result.current.leftOut]).toEqual(["category:b", "status:fyi", "category:old"]);
    expect([...result.current.hidden]).toEqual(["category:old", "status:done"]);
    act(() => setCategoryHidden("old", false));
    expect(window.localStorage.getItem("albarque.inbox.leftOut")).toBe("category:b\nstatus:fyi");
    expect(window.localStorage.getItem("albarque.sidebar.hiddenSorting")).toBe("status:done");
    act(() => setCategoryHidden("new", true));
    expect(window.localStorage.getItem("albarque.inbox.leftOut")).toBe("category:b\ncategory:new\nstatus:fyi");
    expect([...result.current.leftOut]).toEqual(["category:b", "category:new", "status:fyi"]);
  });

  it("reads lists saved earlier on this device", () => {
    window.localStorage.setItem("albarque.inbox.leftOut", "status:done");
    const { result } = renderHook(() => useInboxLeftOut());
    expect([...result.current]).toEqual(["status:done"]);
  });
});

describe("The query the Inbox runs", () => {
  it("is the picks with leave-outs while nothing is searched", () => {
    const view = routeQueries({ ...base, leftOut: new Set(["status:fyi", "category:news", "category:work"]), categories: ["work"] });
    expect(view.effectiveSelection).toEqual({ statuses: [], categories: ["work", "!news"] });
    expect(view.activeInboxQuery).toEqual({
      workflows: regularMailStatuses, includeOutgoing: true, conversations: true, category: ["work", "!news"],
      flag: "all", flagged: false, unread: false, priority: "all", q: "", sort: "newest",
    });
    // Search tools start from what was picked, without the generated leave-outs.
    expect(view.searchToolsQuery).toEqual({ ...view.activeInboxQuery, category: ["work"] });
    const plain = routeQueries({ ...base, leftOut: new Set(["status:fyi"]) });
    expect(plain.effectiveSelection).toEqual({ statuses: ["!fyi"], categories: [] });
    expect(plain.activeInboxQuery.workflows).toEqual(["suggestions", "important", "done"]);
    expect(plain.activeInboxQuery.category).toEqual([]);
    expect(plain.searchToolsQuery).toBe(plain.activeInboxQuery);
  });

  it("ignores leave-outs in a search and carries the filters and accounts", () => {
    const view = routeQueries({
      ...base, accountIds: [accountB, accountA], statuses: ["important"], categories: [], leftOut: new Set(["category:news"]),
      q: " invoice ", flag: "vip", flagged: true, unread: true, priority: "high", sort: "priority",
    });
    expect(view.activeInboxQuery).toEqual({
      accountIds: [accountA, accountB], workflows: ["important"], includeOutgoing: true, conversations: true, category: [],
      flag: "vip", flagged: true, unread: true, priority: "high", q: " invoice ", sort: "priority",
    });
    expect(routeQueries({ ...base, accountIds: [accountA] }).activeInboxQuery.accountId).toBe(accountA);
  });

  it("lists every section in the Snoozed and Muted views, and only the folder in Spam and Trash", () => {
    expect(routeQueries({ ...base, snoozed: true, categories: ["work"] }).activeInboxQuery).toMatchObject({ workflows: regularMailStatuses, category: [], snoozed: true });
    expect(routeQueries({ ...base, muted: true }).activeInboxQuery).toMatchObject({ workflows: regularMailStatuses, category: [], muted: true });
    const spam = routeQueries({ ...base, specialWorkflow: "spam", statuses: ["fyi"], categories: ["work"] });
    expect(spam.mailStatusFilter).toEqual(["spam"]);
    expect(spam.activeInboxQuery).toMatchObject({ workflows: ["spam"], category: [] });
    expect(spam.activeInboxQuery).not.toHaveProperty("snoozed");
  });

  it("builds chip and prefetch queries from picks", () => {
    const active = routeQueries(base).activeInboxQuery;
    expect(cycleInboxChip([], "fyi")).toEqual(["fyi"]);
    expect(cycleInboxChip(["fyi"], "fyi")).toEqual(["!fyi"]);
    expect(cycleInboxChip(["!fyi", "done"], "fyi")).toEqual(["done"]);
    expect(inboxQueryForChipSelections(active, ["fyi"], ["work"])).toEqual({ ...active, workflows: ["fyi"], category: ["work"] });
    expect(inboxQueryForChipSelections(active, [], [])).toMatchObject({ workflows: regularMailStatuses, category: [] });
    const labels = [{ id: "l1", slug: "work" }];
    const picks = ["l1", "!l1", "news"];
    expect(categoryPicksAsSlugs(picks, labels)).toEqual(["work", "!work", "news"]);
    expect(categoryPicksAsSlugs(["news"], labels)).toEqual(["news"]);
    expect(withInboxLeaveOuts([], [], new Set(visibleMailStatuses.map(s => "status:" + s)))).toEqual({ statuses: [], categories: [] });
  });

  it("restores startup picks from saved picks, the current picks or the stored filters", () => {
    const labels = [{ id: "l1", slug: "quiet", kind: "custom", status: "active", showInUnfilteredInbox: false }] as Parameters<typeof importLegacyInboxExclusions>[1];
    const empty = { statuses: [], categories: [] };
    expect(startupInboxPicks({ saved: null, current: empty, filters: ["q:fyi", "work"], migratedCategories: undefined, labels: null }))
      .toEqual({ statuses: ["fyi"], categories: ["work"], save: false });
    expect(startupInboxPicks({ saved: null, current: { statuses: ["done"], categories: ["a"] }, filters: ["q:fyi", "work"], migratedCategories: undefined, labels }))
      .toEqual({ statuses: ["done"], categories: ["a", "!quiet"], save: true });
    expect(startupInboxPicks({ saved: { categoryDefaultsMigrated: false, statuses: ["important"], categories: [] }, current: { statuses: ["done"], categories: ["a"] }, filters: null, migratedCategories: ["!x"], labels: null }))
      .toEqual({ statuses: ["important"], categories: ["!x"], save: true });
  });

  it("restores another account scope's saved picks, migrating them when labels are given", () => {
    const labels = [{ id: "l1", slug: "quiet", kind: "custom", status: "active", showInUnfilteredInbox: false }] as Parameters<typeof importLegacyInboxExclusions>[1];
    expect(accountInboxPicks(null, null)).toEqual({ statuses: [], categories: [], save: false });
    expect(accountInboxPicks({ categoryDefaultsMigrated: true, statuses: ["waiting"], categories: ["a"] }, null))
      .toEqual({ statuses: ["waiting"], categories: ["a"], save: false });
    expect(accountInboxPicks({ categoryDefaultsMigrated: false, statuses: ["fyi"], categories: ["a"] }, labels))
      .toEqual({ statuses: ["fyi"], categories: ["a", "!quiet"], save: true });
  });
});

describe("Only this, Back and the picks before a click", () => {
  const showOnly = showOnlyInboxCategory;
  const back = backFromOnlyInboxCategory;

  it("keeps the picks from before the first only-this in the same scope", () => {
    expect(inboxOnlyViewScope("u1", "")).toBe("u1|");
    expect(inboxOnlyViewScope("u1", accountA)).toBe("u1|" + accountA);
    const { result } = renderHook(() => useInboxOnlyView());
    act(() => showOnly("u1|", "work", { statuses: ["fyi"], categories: [] }));
    act(() => showOnly("u1|", "news", { statuses: [], categories: ["work"] }));
    expect(result.current).toEqual({ category: "news", before: { statuses: ["fyi"], categories: [] }, accountKey: "u1|" });
    let restored: unknown;
    act(() => { restored = back("u1|"); });
    expect(restored).toEqual({ statuses: ["fyi"], categories: [] });
    expect(result.current).toBeNull();
    act(() => showOnly("u1|a", "work", { statuses: ["done"], categories: [] }));
    act(() => showOnly("u1|", "news", { statuses: [], categories: [] }));
    expect(getInboxOnlyView()?.before).toEqual({ statuses: [], categories: [] });
    act(() => showOnly("u1|a", "x", { statuses: ["fyi"], categories: [] }));
    act(() => { restored = back("u1|"); });
    expect(restored).toBeNull();
    expect(back("u1|")).toBeNull();
  });

  it("remembers the picks before a click for 5 seconds", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    expect(recentPicksBeforeClick()).toBeNull();
    setPicksBeforeClick({ statuses: ["fyi"], categories: ["a"] });
    vi.setSystemTime(1_005_000);
    expect(recentPicksBeforeClick()).toEqual({ statuses: ["fyi"], categories: ["a"] });
    vi.setSystemTime(1_005_001);
    expect(recentPicksBeforeClick()).toBeNull();
  });

  it("hands sidebar picks and mailboxes to a loaded Inbox and says whether one took them", () => {
    expect(requestInboxSelection({ statuses: ["fyi"], categories: [] })).toBe(false);
    const picks: unknown[] = [];
    const stop = onInboxSelectionRequest(request => picks.push(request));
    expect(requestInboxSelection({ statuses: [], categories: [], q: "" })).toBe(true);
    stop();
    expect(picks).toEqual([{ statuses: [], categories: [], q: "" }]);
    expect(requestInboxMailbox("sent")).toBe(false);
    const mailboxes: string[] = [];
    const stopMailbox = onInboxMailboxRequest(view => mailboxes.push(view));
    expect(requestInboxMailbox("sent")).toBe(true);
    stopMailbox();
    expect(mailboxes).toEqual(["sent"]);
  });

  it("publishes the account filter of the Inbox page, all accounts by default", () => {
    const { result } = renderHook(() => useSidebarInboxAccounts());
    expect(result.current).toBe("");
    act(() => setSidebarInboxAccounts(accountA));
    expect(result.current).toBe(accountA);
    act(() => setSidebarInboxAccounts(""));
    expect(result.current).toBe("");
  });

  it("publishes the mailbox the Inbox shows", () => {
    const { result } = renderHook(() => useSidebarMailbox());
    expect(result.current).toBeNull();
    act(() => setSidebarMailbox("trash"));
    expect(result.current).toBe("trash");
    act(() => setSidebarMailbox(null));
    expect(result.current).toBeNull();
  });
});
