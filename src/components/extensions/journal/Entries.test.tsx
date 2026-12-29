import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { JournalPage } from "@/lib/server/extensions/journal";
import type { JournalEntry } from "@/lib/server/extensions/runtime";
import { copyFor } from "../copy";
import { MonthBlock } from "./Entries";
import { journalApi, type PageQuery } from "./journal-client";

const fields = diaryExtension.calendarLayer!.fields;
const entry = (id: string, date: string, text: string, mood = "good"): JournalEntry =>
  ({ id, date, excerpt: text, mark: mood, media: [], data: { date, author: "you", mood, body: JSON.stringify({ v: 1, blocks: [{ t: "p", text }] }) }, createdAt: `${date}T10:00:00Z`, updatedAt: `${date}T10:00:00Z` }) as unknown as JournalEntry;
const all = [entry("c", "2026-03-20", "Rain all day", "bad"), entry("b", "2026-03-02", "Made marmalade with Mara"), entry("a", "2026-02-11", "First snow")];

let manifest: ExtensionManifest;
let run = 0;
let answer: (query: PageQuery) => Promise<JournalPage>;
const show = (reload = vi.fn()) => render(<MonthBlock ctx={{ manifest, locale: "en", copy: copyFor("en"), reload }} block={{ type: "month", label: "Entries", collection: "entries", fields, month: "2026-03", days: [] }} />);
const asked = () => vi.mocked(journalApi.page).mock.lastCall![1];
const search = (words: string) => fireEvent.change(screen.getByRole("searchbox"), { target: { value: words } });

beforeEach(() => {
  manifest = { ...diaryExtension, id: `entries-${++run}` };
  answer = async (query) => ({ entries: all.filter((e) => e.date <= (query.to ?? "9999") && (!query.mark || e.mark === query.mark) && (!query.query || e.excerpt.toLowerCase().includes(query.query.toLowerCase()))), next: null });
  vi.spyOn(journalApi, "page").mockImplementation((_id, query) => answer(query));
  vi.spyOn(journalApi, "month").mockImplementation(async (_id, month) => ({ month, days: all.filter((e) => e.date.startsWith(month)).map((e) => ({ date: e.date, mark: e.mark, media: null, excerpt: e.excerpt, count: 1 })) }));
});
afterEach(() => vi.restoreAllMocks());

it("shows entries in full, newest first, under their months", async () => {
  show();
  expect(await screen.findByText("Rain all day")).toBeVisible();
  expect(screen.getAllByRole("article").map((a) => within(a).getByText(/Rain|Made|First/).textContent)).toEqual(all.map((e) => e.excerpt));
  expect([...document.querySelectorAll("[aria-busy] h2")].map((h) => h.textContent)).toEqual(["March 2026", "February 2026"]);
});

it("finds words, marks them, and never shows entries that weren't searched for", async () => {
  show();
  await screen.findByText("Rain all day");
  let reply = (_page: JournalPage) => {};
  answer = () => new Promise((resolve) => { reply = resolve; });
  search("marmalade");
  await waitFor(() => expect(asked()).toMatchObject({ query: "marmalade" }));
  expect(screen.queryByText("Rain all day")).toBeNull();
  expect(screen.getByText("Searching…")).toBeVisible();
  reply({ entries: [all[1]], next: null });
  expect((await screen.findByText("marmalade")).tagName).toBe("MARK");
  expect(screen.getAllByText("1 entry")[0]).toBeInTheDocument();
  answer = async () => ({ entries: [], next: null });
  search("harbour");
  expect(await screen.findByText("No entries match.")).toBeVisible();
  answer = async () => ({ entries: all, next: null });
  fireEvent.click(screen.getByRole("button", { name: "Show everything" }));
  expect(await screen.findByText("Rain all day")).toBeVisible();
});

it("starts a search from the newest entry, however far down someone had scrolled", async () => {
  let endInSight = false;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private seen: (entries: { isIntersecting: boolean }[]) => void) {}
    observe() { if (endInSight) this.seen([{ isIntersecting: true }]); }
    disconnect() {}
  });
  try {
    answer = async (query) => (query.query ? { entries: [all[1]], next: null } : { entries: all.slice(0, 1), next: { to: "2026-03-02", skip: 1 } });
    show();
    await screen.findByText("Rain all day");
    endInSight = true;
    search("marmalade");
    expect((await screen.findByText("marmalade")).tagName).toBe("MARK");
    expect(screen.queryByText("Rain all day")).toBeNull();
    expect(vi.mocked(journalApi.page).mock.calls.map((c) => c[1]).filter((q) => q.query).map((q) => q.to)).toEqual([undefined]);
  } finally { vi.unstubAllGlobals(); }
});

it("filters by mood and goes to a day chosen in the calendar", async () => {
  show();
  await screen.findByText("Rain all day");
  fireEvent.click(within(screen.getByRole("group", { name: "Show only" })).getByRole("button", { name: "Bad" }));
  await waitFor(() => expect(screen.queryByText("First snow")).toBeNull());
  expect(screen.getByText("Rain all day")).toBeVisible();
  fireEvent.click(await screen.findByRole("button", { name: /March 2,.*Good/ }));
  await waitFor(() => expect(asked()).toMatchObject({ to: "2026-03-02" }));
  expect(await screen.findByText(/^From .*March 2.* back$/)).toBeVisible();
  expect(screen.queryByText("Rain all day")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /March 5,.*no entry/ }));
  expect(await screen.findByText(/^Nothing is written on .*March 5/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Write about this day" })).toBeVisible();
});

it("loads the next page after the last entry, once each", async () => {
  answer = async (query) => (query.skip ? { entries: [all[1], all[2]], next: null } : { entries: all.slice(0, 2), next: { to: "2026-03-02", skip: 1 } });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Show more" }));
  expect(await screen.findByText("First snow")).toBeVisible();
  expect(screen.getAllByText("Made marmalade with Mara")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
});

it("edits in place, and deletes with a way back", async () => {
  const update = vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, id, data) => ({ id, collection: "entries", data, source: null, createdAt: "", updatedAt: new Date().toISOString() }));
  const remove = vi.spyOn(journalApi, "remove").mockResolvedValue({ ok: true });
  show();
  const first = (await screen.findByText("Rain all day")).closest("article")!;
  fireEvent.click(within(first).getByRole("button", { name: "Edit" }));
  fireEvent.click(within(first).getByRole("button", { name: "Great" }));
  await waitFor(() => expect(update).toHaveBeenCalled());
  expect(update.mock.calls[0].slice(0, 4)).toEqual([manifest.id, "entries", "c", { mood: "great" }]);
  fireEvent.click(within(first).getByRole("button", { name: "Done" }));
  expect(await within(first).findByRole("button", { name: "Edit" })).toBeVisible();
  fireEvent.click(within(first).getByRole("button", { name: "More" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
  expect(screen.queryByText("Rain all day")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  const back = (await screen.findByText("Rain all day")).closest("article")!;
  await waitFor(() => expect(document.activeElement).toBe(within(back).getByRole("button", { name: "Edit" })));
  expect(remove).not.toHaveBeenCalled();
});

it("says when entries can't be loaded, and asks for the PIN when the diary was locked meanwhile", async () => {
  answer = () => Promise.reject(new TypeError("offline"));
  const failing = show();
  expect(await screen.findByText("Entries couldn't be loaded.")).toBeVisible();
  answer = async () => ({ entries: all, next: null });
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Rain all day")).toBeVisible();
  failing.unmount();
  answer = () => Promise.reject(Object.assign(new Error("locked"), { status: 423 }));
  const reload = vi.fn();
  show(reload);
  await waitFor(() => expect(reload).toHaveBeenCalled());
  expect(screen.queryByText("Entries couldn't be loaded.")).toBeNull();
});

it("tells someone with an empty diary what this page is for", async () => {
  answer = async () => ({ entries: [], next: null });
  show();
  expect(await screen.findByText("Your entries will appear here once you write one.")).toBeVisible();
});
