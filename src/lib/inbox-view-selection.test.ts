import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { importLegacyInboxExclusions, inboxAccountScope, readInboxQueryParams, splitLegacyStatusTokens, regularMailStatuses, resolveInboxCategorySelection, resolveInboxStatusSelection, visibleInboxSelection, visibleMailStatuses, type InboxQuery } from "@/lib/inbox-query";
import { folderSearchQuery } from "@/lib/mail-folders-client";
import type { MailStatus } from "@/lib/types";
import { attentionWorkflows } from "@/components/manager-workspace/inbox/mail-navigation";
import { categoryPicksAsSlugs, cycleInboxChip, inboxQueryForChipSelections, withInboxLeaveOuts } from "@/components/manager-workspace/inbox/inbox-filter-params";
import { hasInboxFilterParams, inboxChipStorageKey, readInboxChipSelections, saveInboxChipSelections } from "@/components/manager-workspace/inbox/inbox-startup";
import { useInboxMailboxState } from "@/components/manager-workspace/inbox/use-inbox-mailbox-state";
import { inboxSelectionHref } from "@/components/chrome/SidebarInboxSections";
import { getInboxOnlyView, onInboxMailboxRequest, onInboxSelectionRequest, recentPicksBeforeClick, requestInboxMailbox, requestInboxSelection, resetSortingPreferencesForTests, setCategoryHidden, setInboxOnlyView, setLeftOutOfInbox, setPicksBeforeClick, setSidebarMailbox, setSortingHidden, sortingKey, useHiddenSorting, useInboxLeftOut, useInboxOnlyView, useSidebarMailbox } from "@/components/chrome/sidebar-inbox-slot";
/**
 * Characterization of the Inbox view selection as of main 39b95ec: the addresses, saved picks,
 * device lists and queries the Inbox and the sidebar produce today. The refactor keeps them.
 */

// --- Copied from InboxRouteSurface.tsx (39b95ec) so its outputs can be pinned before they move. ---
type Updates = Record<string, string | string[] | null>;
function routeSetParamsHref(pathname: string, search: string, updates: Updates) {
  const next = new URLSearchParams(search);
  for (const [key, value] of Object.entries(updates)) {
    if (Array.isArray(value)) {
      const existing = next.getAll(key);
      const desired = Array.from(new Set(value.filter((entry) => Boolean(entry))));
      const same = existing.length === desired.length && existing.every((entry, index) => entry === desired[index]);
      if (!same) {
        next.delete(key);
        for (const entry of desired) next.append(key, entry);
      }
    } else if (value === null || value === "all" || value === "") {
      next.delete(key);
    } else {
      next.set(key, value);
    }
  }
  const ordered = new URLSearchParams();
  const canonicalKeys = ["workflow", "excludeWorkflow", "mailView", "category", "priority", "flag", "flagged", "unread", "q", "sort", "refine", "categoryPicker"];
  for (const key of canonicalKeys) {
    for (const value of next.getAll(key)) ordered.append(key, value);
  }
  next.forEach((value, key) => {
    if (!canonicalKeys.includes(key)) ordered.append(key, value);
  });
  const query = ordered.toString();
  return query ? `${pathname}?${query}` : pathname;
}
type RouteSelection = {
  legacyMailbox?: string; requestedMailbox: string | null; statusSelection: string[]; categoryFilter: string[];
  priorityFilter: string; flagFilter: string; flaggedOnly: boolean; unreadOnly: boolean; searchQuery: string; sortOrder: string;
};
function routeSyncUpdates(s: RouteSelection): Updates {
  return {
    workflow: s.legacyMailbox && !s.requestedMailbox ? [s.legacyMailbox] : s.statusSelection.filter(value => !value.startsWith("!")),
    excludeWorkflow: s.statusSelection.filter(value => value.startsWith("!")).map(value => value.slice(1)),
    mailView: null,
    view: null,
    action: null,
    priority: s.priorityFilter,
    flag: s.flagFilter,
    flagged: s.flaggedOnly ? "true" : null,
    unread: s.unreadOnly ? "true" : null,
    category: s.categoryFilter,
    q: s.searchQuery,
    sort: s.sortOrder === "newest" ? null : s.sortOrder,
    label: null,
  };
}
function routeMailboxUpdates(view: string, legacyMailbox: string | undefined, statusSelection: string[]): Updates {
  return {
    mailbox: view === "inbox" ? null : view,
    ...(legacyMailbox ? { workflow: statusSelection.filter(value => !value.startsWith("!") && value !== "spam" && value !== "trash") } : {}),
    message: null,
    refine: null,
  };
}
type Chips = ReturnType<typeof readInboxChipSelections>;
function routeInitialPicks(searchParams: URLSearchParams, initialChips: Chips | undefined) {
  const urlInboxQuery = readInboxQueryParams(searchParams);
  return {
    statuses: visibleInboxSelection(initialChips?.categoryDefaultsMigrated ? initialChips.statuses : [
      ...(searchParams.get("mailView") === "following" ? ["fyi"] :
        searchParams.get("mailView") === "inbox" && !urlInboxQuery.workflows.length ? attentionWorkflows :
        urlInboxQuery.workflows.filter(value => value !== "spam" && value !== "trash")),
      ...searchParams.getAll("excludeWorkflow").filter(value => visibleMailStatuses.some(status => status === value)).map(value => "!" + value),
    ]),
    categories: initialChips?.categoryDefaultsMigrated ? initialChips.categories : urlInboxQuery.category,
  };
}
type RouteView = {
  accountIds: string[]; statuses: string[]; categories: string[]; leftOut: ReadonlySet<string>; specialWorkflow: "spam" | "trash" | null;
  snoozed: boolean; muted: boolean; flag: InboxQuery["flag"]; flagged: boolean; unread: boolean; priority: InboxQuery["priority"]; q: string; sort: InboxQuery["sort"];
};
function routeQueries(v: RouteView) {
  const effectiveSelection = withInboxLeaveOuts(v.statuses, v.categories, v.leftOut, v.q.trim().length > 0);
  const mailStatusFilter: MailStatus[] = v.specialWorkflow ? [v.specialWorkflow] : resolveInboxStatusSelection(effectiveSelection.statuses);
  const queryCategories = resolveInboxCategorySelection(mailStatusFilter, effectiveSelection.categories);
  const activeInboxQuery: InboxQuery = {
    ...inboxAccountScope(v.accountIds),
    workflows: v.snoozed || v.muted ? regularMailStatuses : mailStatusFilter,
    includeOutgoing: true,
    conversations: true,
    category: v.snoozed || v.muted ? [] : queryCategories,
    ...(v.snoozed ? { snoozed: true } : {}),
    ...(v.muted ? { muted: true } : {}),
    flag: v.flag,
    flagged: v.flagged,
    unread: v.unread,
    priority: v.priority,
    q: v.q,
    sort: v.sort,
  };
  const picked = new Set(v.categories);
  const generated = new Set(effectiveSelection.categories.filter(value => !picked.has(value)));
  const searchToolsQuery = generated.size ? { ...activeInboxQuery, category: activeInboxQuery.category.filter(value => !generated.has(value)) } : activeInboxQuery;
  return { effectiveSelection, mailStatusFilter, activeInboxQuery, searchToolsQuery };
}
function routeStartupPicks(saved: Chips, current: { statuses: string[]; categories: string[] }, filters: string[] | null | undefined,
  migratedCategories: string[] | undefined, labels: Parameters<typeof importLegacyInboxExclusions>[1] | null) {
  const persisted = splitLegacyStatusTokens(filters ?? []);
  const statuses = saved?.statuses ?? (current.statuses.length ? current.statuses : persisted.statuses);
  const existingCategories = saved?.categories ?? (current.categories.length ? current.categories : persisted.categories);
  const categories = migratedCategories ?? (labels ? importLegacyInboxExclusions(existingCategories, labels) : existingCategories);
  return { statuses, categories, save: Boolean(migratedCategories || labels) };
}
// --- End of copies. ---

const base: RouteView = {
  accountIds: [], statuses: [], categories: [], leftOut: new Set(), specialWorkflow: null, snoozed: false, muted: false,
  flag: "all", flagged: false, unread: false, priority: "all", q: "", sort: "newest",
};
const accountA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accountB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

beforeEach(() => {
  window.localStorage.clear();
  resetSortingPreferencesForTests();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Inbox address written by the Inbox (setParams)", () => {
  it("writes the picks and filters in canonical order, after which other parameters keep theirs", () => {
    const updates = routeSyncUpdates({
      requestedMailbox: null, statusSelection: ["important", "!fyi", "suggestions"], categoryFilter: ["work", "!news"],
      priorityFilter: "high", flagFilter: "all", flaggedOnly: true, unreadOnly: false, searchQuery: "from:a b", sortOrder: "priority",
    });
    expect(updates).toEqual({
      workflow: ["important", "suggestions"], excludeWorkflow: ["fyi"], mailView: null, view: null, action: null, priority: "high",
      flag: "all", flagged: "true", unread: null, category: ["work", "!news"], q: "from:a b", sort: "priority", label: null,
    });
    expect(routeSetParamsHref("/inbox", "?message=m1&mailView=inbox&accountId=" + accountA + "&label=x&view=fyi", updates))
      .toBe("/inbox?workflow=important&workflow=suggestions&excludeWorkflow=fyi&category=work&category=%21news&priority=high&flagged=true&q=from%3Aa+b&sort=priority&message=m1&accountId=" + accountA);
  });

  it("writes nothing for the plain Inbox and keeps the message", () => {
    const updates = routeSyncUpdates({
      requestedMailbox: null, statusSelection: [], categoryFilter: [], priorityFilter: "all", flagFilter: "all",
      flaggedOnly: false, unreadOnly: false, searchQuery: "", sortOrder: "newest",
    });
    expect(routeSetParamsHref("/inbox", "", updates)).toBe("/inbox");
    expect(routeSetParamsHref("/inbox", "?workflow=fyi&message=m1&q=old", updates)).toBe("/inbox?message=m1");
  });

  it("keeps a legacy spam or trash address until a mailbox is asked for", () => {
    const selection = {
      statusSelection: ["fyi"], categoryFilter: [], priorityFilter: "all", flagFilter: "risk",
      flaggedOnly: false, unreadOnly: true, searchQuery: "", sortOrder: "newest",
    };
    const legacy = routeSyncUpdates({ ...selection, legacyMailbox: "trash", requestedMailbox: null });
    expect(routeSetParamsHref("/inbox", "?workflow=trash", legacy)).toBe("/inbox?workflow=trash&flag=risk&unread=true");
    const requested = routeSyncUpdates({ ...selection, legacyMailbox: "trash", requestedMailbox: "sent" });
    expect(routeSetParamsHref("/inbox", "?workflow=trash&mailbox=sent", requested)).toBe("/inbox?workflow=fyi&flag=risk&unread=true&mailbox=sent");
  });

  it("dedupes and drops empty list entries, leaves an unchanged list as it is, and moves canonical keys first", () => {
    expect(routeSetParamsHref("/inbox", "", { workflow: ["fyi", "", "fyi", "done"] })).toBe("/inbox?workflow=fyi&workflow=done");
    expect(routeSetParamsHref("/inbox", "?zeta=1&category=b&category=a&refine=filters&categoryPicker=1&workflow=x", { category: ["b", "a"] }))
      .toBe("/inbox?workflow=x&category=b&category=a&refine=filters&categoryPicker=1&zeta=1");
    expect(routeSetParamsHref("/inbox", "?priority=high&flag=vip&sort=priority", { priority: "all", flag: "", sort: null }))
      .toBe("/inbox");
    expect(routeSetParamsHref("/inbox", "?b=2&a=1", { message: "m 2" })).toBe("/inbox?b=2&a=1&message=m+2");
    expect(routeSetParamsHref("/inbox", "", { accountId: [accountB, accountA] }))
      .toBe("/inbox?accountId=" + accountB + "&accountId=" + accountA);
  });

  it("writes the mailbox on a mailbox switch and rewrites a legacy folder address as the picks", () => {
    expect(routeMailboxUpdates("sent", undefined, ["fyi"])).toEqual({ mailbox: "sent", message: null, refine: null });
    expect(routeMailboxUpdates("inbox", "spam", ["fyi", "!done", "spam"])).toEqual({ mailbox: null, workflow: ["fyi"], message: null, refine: null });
    expect(routeSetParamsHref("/inbox", "?workflow=spam&message=m1&refine=filters", routeMailboxUpdates("inbox", "spam", ["fyi"])))
      .toBe("/inbox?workflow=fyi");
  });
});

describe("Inbox address written by the sidebar (inboxSelectionHref)", () => {
  it("writes statuses in the order given, then categories", () => {
    expect(inboxSelectionHref([], [])).toBe("/inbox");
    expect(inboxSelectionHref(["important", "!fyi"], ["work"])).toBe("/inbox?workflow=important&excludeWorkflow=fyi&category=work");
    // Unlike setParams, an exclusion picked first comes first, and entries are not deduped.
    expect(inboxSelectionHref(["!fyi", "important", "important"], ["a b", "!news"]))
      .toBe("/inbox?excludeWorkflow=fyi&workflow=important&workflow=important&category=a+b&category=%21news");
  });

  it("opens a mailbox folder as a search, encoded with encodeURIComponent rather than as form data", () => {
    // Copied from SidebarInboxSections.tsx (39b95ec): openFolder's address.
    const sidebarFolderHref = (q: string) => `/inbox?q=${encodeURIComponent(q)}`;
    expect(sidebarFolderHref("a b!(c)")).toBe("/inbox?q=a%20b!(c)");
    expect(routeSetParamsHref("/inbox", "", { q: "a b!(c)" })).toBe("/inbox?q=a+b%21%28c%29");
    const q = folderSearchQuery(accountA);
    expect(sidebarFolderHref(q)).toBe("/inbox?q=" + encodeURIComponent(q));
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
    expect(routeInitialPicks(params(""), undefined)).toEqual({ statuses: [], categories: [] });
    expect(routeInitialPicks(params("workflow=important&workflow=waiting&workflow=spam&excludeWorkflow=done&excludeWorkflow=waiting&category=work"), undefined))
      .toEqual({ statuses: ["important", "fyi", "!done"], categories: ["work"] });
    expect(routeInitialPicks(params("mailView=following&workflow=done"), undefined)).toEqual({ statuses: ["fyi"], categories: [] });
    expect(routeInitialPicks(params("mailView=inbox"), undefined)).toEqual({ statuses: ["suggestions", "important"], categories: [] });
    expect(routeInitialPicks(params("mailView=inbox&workflow=done"), undefined)).toEqual({ statuses: ["done"], categories: [] });
    const saved = { categoryDefaultsMigrated: true, statuses: ["waiting", "!done"], categories: ["!news"] };
    expect(routeInitialPicks(params("workflow=important"), saved)).toEqual({ statuses: ["fyi", "!done"], categories: ["!news"] });
    expect(routeInitialPicks(params("workflow=important"), { ...saved, categoryDefaultsMigrated: false })).toEqual({ statuses: ["important"], categories: [] });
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
    expect(routeStartupPicks(null, { statuses: [], categories: [] }, ["q:fyi", "work"], undefined, null))
      .toEqual({ statuses: ["fyi"], categories: ["work"], save: false });
    expect(routeStartupPicks(null, { statuses: ["done"], categories: ["a"] }, ["q:fyi", "work"], undefined, labels))
      .toEqual({ statuses: ["done"], categories: ["a", "!quiet"], save: true });
    expect(routeStartupPicks({ categoryDefaultsMigrated: false, statuses: ["important"], categories: [] }, { statuses: ["done"], categories: ["a"] }, null, ["!x"], null))
      .toEqual({ statuses: ["important"], categories: ["!x"], save: true });
  });
});

describe("Only this, Back and the picks before a click", () => {
  // The Inbox page's "only this" and Back, as InboxRouteSurface runs them against the session store.
  function showOnly(scope: string, category: string, before: { statuses: string[]; categories: string[] }) {
    const current = getInboxOnlyView();
    const kept = current?.accountKey === scope ? current.before : null;
    setInboxOnlyView({ category, before: kept ?? before, accountKey: scope });
  }
  function back(scope: string) {
    const view = getInboxOnlyView();
    if (!view) return null;
    setInboxOnlyView(null);
    return view.accountKey === scope ? view.before : null;
  }

  it("keeps the picks from before the first only-this in the same scope", () => {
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

  it("publishes the mailbox the Inbox shows", () => {
    const { result } = renderHook(() => useSidebarMailbox());
    expect(result.current).toBeNull();
    act(() => setSidebarMailbox("trash"));
    expect(result.current).toBe("trash");
    act(() => setSidebarMailbox(null));
    expect(result.current).toBeNull();
  });
});
