import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { JournalPage } from "@/lib/server/extensions/journal";
import type { JournalEntry } from "@/lib/server/extensions/runtime";
import { copyFor } from "../copy";
import { failure, fakeDialogs, fakeDiary, fields, photo, png, putAway, words, type FakeDiary } from "./diary-test-support";
import { EntryDraft } from "./drafts";
import { MonthBlock } from "./Entries";
import { journalApi, shiftDate, type PageQuery } from "./journal-client";

const entry = (id: string, date: string, text: string, mood = "good"): JournalEntry =>
  ({ id, date, excerpt: text, mark: mood, media: [], data: { date, author: "you", mood, body: JSON.stringify({ v: 1, blocks: [{ t: "p", text }] }) }, createdAt: `${date}T10:00:00Z`, updatedAt: `${date}T10:00:00Z` }) as unknown as JournalEntry;
const all = [entry("c", "2026-03-20", "Rain all day", "bad"), entry("b", "2026-03-02", "Made marmalade with Mara"), entry("a", "2026-02-11", "First snow")];

// Saving and searching wait for a pause in typing, and a busy computer makes that longer.
configure({ asyncUtilTimeout: 4000 });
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
  vi.useFakeTimers({ now: new Date(2026, 2, 25, 12) });
  try {
    answer = async (query) => (query.query ? { entries: [all[1]], next: null } : { entries: all.slice(0, 1), next: { to: "2026-03-02", skip: 1 } });
    show();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(screen.getByText("Rain all day")).toBeVisible();
    endInSight = true;
    search("marmalade");
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText("marmalade").tagName).toBe("MARK");
    expect(screen.queryByText("Rain all day")).toBeNull();
    expect(vi.mocked(journalApi.page).mock.calls.map((c) => c[1]).filter((q) => q.query).map((q) => q.to)).toEqual([undefined]);
  } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
});

it("filters by mood and goes to a day chosen in the calendar", async () => {
  // The calendar opens on the month it is.
  vi.useFakeTimers({ now: new Date(2026, 2, 25, 12), toFake: ["Date"] });
  onTestFinished(() => { vi.useRealTimers(); });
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

describe("with a diary behind it", () => {
  let diary: FakeDiary;
  const block = (month = "2026-03") => ({ type: "month" as const, label: "Entries", collection: "entries", fields, month, days: [] });
  const open = (month?: string, reload = vi.fn()) => render(<MonthBlock ctx={{ manifest, locale: "en", copy: copyFor("en"), reload }} block={block(month)} />);
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const sheet = () => within(screen.getByRole("dialog"));
  const type = (box: HTMLElement, text: string) => { box.children[0].textContent = text; fireEvent.input(box); };
  const day = (name: RegExp) => screen.getByRole("button", { name });
  beforeEach(() => { vi.useFakeTimers({ now: new Date(2026, 2, 25, 12) }); fakeDialogs(); diary = fakeDiary(); });
  afterEach(putAway);

  it("goes on from what was just written in the day's sheet, however quickly it was closed", async () => {
    diary.put("rec_1", { date: "2026-03-02", author: "you", body: words("Original.") });
    open();
    await wait(10);
    fireEvent.click(day(/March 2,/));
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Open this day" }));
    await wait(10);
    fireEvent.click(sheet().getByRole("button", { name: "Edit" }));
    type(sheet().getByRole("textbox"), "Original. NEW WORDS");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    // The list hasn't been read again yet.
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("textbox", { name: "Your entry" })).toHaveTextContent("Original. NEW WORDS");
    await wait(1000);
    type(screen.getByRole("textbox", { name: "Your entry" }), "Original. NEW WORDS later");
    await wait(1000);
    expect(diary.text("rec_1")).toBe("Original. NEW WORDS later");
  });
  it("shows a search result as it is after the day was changed and closed", async () => {
    diary.put("rec_1", { date: "2026-03-02", author: "you", body: words("Made marmalade") });
    open();
    await wait(10);
    search("marmalade");
    await wait(500);
    fireEvent.click(screen.getByRole("button", { name: /Made marmalade/ }));
    await wait(10);
    fireEvent.click(sheet().getByRole("button", { name: "Edit" }));
    type(sheet().getByRole("textbox"), "Made marmalade twice");
    fireEvent.click(sheet().getByRole("button", { name: "Done" }));
    fireEvent.click(sheet().getByRole("button", { name: "Close" }));
    await wait(1000);
    expect(screen.getByRole("button", { name: /Made marmalade twice/ })).toBeVisible();
  });
  it("looks through the whole diary when a filter is chosen after a day", async () => {
    diary.put("rec_1", { date: "2026-03-02", author: "you", mood: "great", body: words("Before") });
    diary.put("rec_2", { date: "2026-03-20", author: "you", mood: "great", photos: photo(1), body: words("After") });
    open();
    await wait(10);
    for (const filter of ["Great", "Photos"]) {
      fireEvent.click(day(/March 2,/));
      await wait(10);
      expect(screen.queryByText("After")).toBeNull();
      fireEvent.click(within(screen.getByRole("group", { name: "Show only" })).getByRole("button", { name: filter }));
      await wait(10);
      expect(screen.getByText("After")).toBeVisible();
      expect(day(/March 2,/)).toHaveAttribute("aria-pressed", "false");
    }
  });
  it("says when a month can't be read, and doesn't call its days empty", async () => {
    diary.put("rec_1", { date: "2026-02-11", author: "you", mood: "good", body: words("First snow") });
    open();
    await wait(10);
    diary.api.month.mockRejectedValueOnce(failure(503));
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(screen.queryByText("0 days written")).toBeNull();
    await wait(10);
    expect(screen.queryByText("0 days written")).toBeNull();
    expect(screen.queryByRole("button", { name: /February 11.*no entry/ })).toBeNull();
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
    await wait(10);
    expect(screen.getByText("1 day written")).toBeVisible();
    expect(day(/February 11.*Good/)).toBeVisible();
  });
  it("takes a day off the calendar once its only entry is gone", async () => {
    diary.put("rec_gone", { date: "2026-03-02", author: "you", mood: "great", body: words("One") });
    diary.put("rec_kept", { date: "2026-03-20", author: "you", mood: "good", body: words("Two") });
    open();
    await wait(10);
    expect(screen.getByText("2 days written")).toBeVisible();
    const entry = screen.getByText("One").closest("article")!;
    fireEvent.click(within(entry).getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
    await wait(11_000);
    expect(diary.records.has("rec_gone")).toBe(false);
    expect(screen.getByText("1 day written")).toBeVisible();
    expect(day(/March 2,.*no entry/)).toBeVisible();
  });
  it("keeps the entry someone is writing in on the page when a deletion before it is final", async () => {
    diary.put("rec_out", { date: "2026-03-20", author: "you", mood: "good", body: words("Out") });
    diary.put("rec_stay", { date: "2026-03-10", author: "you", mood: "good", body: words("Stay") });
    diary.put("rec_last", { date: "2026-03-02", author: "you", mood: "good", body: words("Last") });
    open();
    await wait(10);
    const article = (text: string) => within(screen.getByText(text).closest("article")!);
    fireEvent.click(article("Out").getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
    fireEvent.click(article("Stay").getByRole("button", { name: "Edit" }));
    // Emptied to write it anew: the server's list leaves it out for now.
    const box = screen.getByRole("textbox", { name: "Your entry" });
    type(box, "");
    await wait(11_000);
    expect(diary.records.has("rec_out")).toBe(false);
    expect(screen.getByRole("textbox", { name: "Your entry" })).toBe(box);
    expect(screen.getAllByRole("article").map((a) => a.textContent!.includes("Last"))).toEqual([false, true]);
    type(box, "Written anew");
    await wait(1000);
    expect(diary.text("rec_stay")).toBe("Written anew");
  });
  it("shows a new entry written in a day's sheet once that is closed", async () => {
    open();
    await wait(10);
    fireEvent.click(day(/March 2,/));
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Write about this day" }));
    await wait(10);
    type(sheet().getByRole("textbox"), "Brand new");
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await wait(1000);
    expect(screen.getByRole("article")).toHaveTextContent("Brand new");
    expect(day(/March 2,.*written/)).toBeVisible();
  });
  it("shows on the calendar what was changed in a day's sheet", async () => {
    diary.put("rec_mood", { date: "2026-03-02", author: "you", mood: "bad", body: words("Better now") });
    open();
    await wait(10);
    fireEvent.click(day(/March 2,.*Bad/));
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Open this day" }));
    await wait(10);
    fireEvent.click(sheet().getByRole("button", { name: "Edit" }));
    fireEvent.click(within(sheet().getByRole("group", { name: "Mood" })).getByRole("button", { name: "Great" }));
    fireEvent.click(sheet().getByRole("button", { name: "Close" }));
    await wait(100);
    expect(day(/March 2,.*Great/)).toBeVisible();
  });
  it("shows an entry that was still being added when this list was opened", async () => {
    const draft = new EntryDraft({ extensionId: manifest.id, collection: "entries", dateField: "date", fields, date: "2026-03-20" }, null, { author: "you" });
    const arrived = draft.expect(1);
    open();
    await wait(100);
    expect(screen.queryByRole("article")).toBeNull();
    draft.addPhotos([photo(1)]);
    arrived();
    await wait(100);
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(day(/March 20,.*written/)).toBeVisible();
  });
  it("goes on with the same page when an emptied entry is written anew", async () => {
    diary.put("rec_again", { date: "2026-03-10", author: "you", body: words("First words") });
    open();
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const box = screen.getByRole("textbox", { name: "Your entry" });
    type(box, "");
    await wait(1000);
    // Deleted in another window meanwhile, so the next words make a new entry.
    diary.records.clear();
    type(box, "Second words");
    await wait(1000);
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(screen.getByRole("textbox", { name: "Your entry" })).toBe(box);
    expect([...diary.records.values()].map((r) => diary.text(r.id))).toEqual(["Second words"]);
  });
  it("shows an entry whose first photo arrived after its day was closed", async () => {
    let end = (_: string) => {};
    diary.api.upload.mockImplementation(() => new Promise((resolve) => { end = resolve; }));
    open();
    await wait(10);
    fireEvent.click(day(/March 2,/));
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Write about this day" }));
    await wait(10);
    fireEvent.change(document.querySelector("dialog input[type=file]")!, { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
    fireEvent.click(sheet().getByRole("button", { name: "Close" }));
    await wait(1000);
    expect(screen.getByText(/^Nothing is written on/)).toBeVisible();
    end(photo(1));
    await wait(100);
    expect(screen.queryByText(/^Nothing is written on/)).toBeNull();
    expect(screen.getAllByRole("article")).toHaveLength(1);
    expect(day(/March 2,.*written/)).toBeVisible();
  });
  it("brings an entry back with the only photo it had, which was taken off just before", async () => {
    diary.put("rec_photo", { date: "2026-03-02", author: "you", photos: photo(1) });
    open();
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: /^Remove: / }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
    await wait(1000);
    expect(screen.queryByRole("article")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await wait(20_000);
    expect(screen.getByRole("article")).toBeVisible();
    expect(diary.photos("rec_photo")).toEqual([photo(1)]);
  });
  it("keeps words written after Undo when the entry turns out to be deleted elsewhere", async () => {
    diary.put("rec_both", { date: "2026-03-02", author: "you", body: words("One") });
    open();
    await wait(10);
    diary.records.delete("rec_both");
    let answer = () => {};
    diary.api.update.mockImplementationOnce(() => new Promise((_resolve, reject) => { answer = () => reject(failure(404, "not_found")); }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Mood" })).getByRole("button", { name: "Great" }));
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
    answer();
    await wait(100);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await wait(100);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    type(screen.getByRole("textbox", { name: "Your entry" }), "One and more");
    await wait(1000);
    expect([...diary.records.values()].map((r) => diary.text(r.id))).toEqual(["One and more"]);
  });
  it("says where a moved entry went, and goes there", async () => {
    diary.put("rec_1", { date: "2026-03-20", author: "you", body: words("Moved one") });
    open();
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to another day", hidden: true }));
    fireEvent.change(sheet().getByLabelText("Day"), { target: { value: "2026-02-08" } });
    fireEvent.click(sheet().getByRole("button", { name: "Move" }));
    await wait(100);
    expect(diary.records.get("rec_1")!.data.date).toBe("2026-02-08");
    expect(screen.getByText(/^Moved to .*February 8/)).toBeVisible();
    act(() => screen.getByRole("button", { name: "Go to that day" }).focus());
    // It stays for as long as the keyboard is on it.
    await wait(15_000);
    fireEvent.click(screen.getByRole("button", { name: "Go to that day" }));
    await wait(100);
    expect(asked()).toMatchObject({ to: "2026-02-08" });
    expect(screen.getByText("Moved one")).toBeVisible();
    await wait(50);
    expect(document.activeElement).toHaveTextContent(/^From .*February 8.* back$/);
  });
  it("goes to the top again for the day the list already starts from, and not later during a search", async () => {
    diary.put("rec_1", { date: "2026-03-10", author: "you", body: words("On the tenth") });
    const scrolls = vi.fn();
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrolls;
    try {
      open();
      await wait(10);
      fireEvent.click(day(/March 10,/));
      await wait(50);
      expect(scrolls).toHaveBeenCalledTimes(1);
      fireEvent.click(day(/March 10,/));
      await wait(50);
      expect(scrolls).toHaveBeenCalledTimes(2);
      search("tenth");
      await wait(1000);
      expect(scrolls).toHaveBeenCalledTimes(2);
    } finally { Element.prototype.scrollIntoView = before; }
  });
  it("says on an entry that a photo for it couldn't be kept", async () => {
    diary.put("rec_1", { date: "2026-03-10", author: "you", body: words("At the lake") });
    let fail = (_: Error) => {};
    diary.api.upload.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    open();
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [png()] } });
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await wait(10);
    expect(screen.queryByRole("alert")).toBeNull();
    fail(failure(400));
    await wait(100);
    expect(screen.getByRole("alert")).toHaveTextContent("A photo couldn't be saved.");
    // Opening the entry again shows it there, once.
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await wait(100);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("starts its calendar where the list starts, whatever year was looked at before", async () => {
    diary.put("rec_1", { date: "2026-03-02", author: "you", body: words("This spring") });
    open("2024-01");
    await wait(10);
    // Over the calendar, and over the entries.
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["March 2026", "March 2026"]);
    expect(day(/March 2,.*written/)).toBeVisible();
  });
  it("keeps the place of someone who is far down the list", async () => {
    for (let n = 0; n < 560; n++) diary.put(`rec_${n}`, { date: shiftDate("2026-03-24", -n), author: "you", body: words(`Day ${n}.`) });
    // At most 500 entries come at a time. The first read stands for someone who scrolled past that.
    let most = 520;
    diary.api.page.mockImplementation(async (_e, query) => {
      const all = diary.list(query), limit = most === 500 ? Math.min(most, query.limit!) : most;
      most = 500;
      return { entries: all.slice(0, limit), next: all[limit] ? { to: all[limit].date, skip: 0 } : null };
    });
    open();
    await wait(10);
    const count = () => document.querySelectorAll("article").length;
    expect(count()).toBe(520);
    const old = () => within(screen.getByText("Day 510.").closest("article")!);
    fireEvent.click(old().getByRole("button", { name: "Edit" }));
    fireEvent.click(old().getByRole("button", { name: "Great" }));
    fireEvent.click(old().getByRole("button", { name: "Done" }));
    await wait(1000);
    expect(diary.records.get("rec_510")!.data.mood).toBe("great");
    expect(count()).toBe(520);
    expect(old().getByRole("button", { name: "Edit" })).toHaveFocus();
    fireEvent.click(screen.getByText("Show more"));
    await wait(10);
    expect(count()).toBe(535);
    expect(screen.getByText("Day 534.")).toBeVisible();
  }, 30_000);
  it("finds the way back to this month in one press", async () => {
    open();
    await wait(10);
    const title = () => screen.getByRole("heading", { name: /^(March|February|March) 202\d$/ }).textContent;
    expect(screen.queryByRole("button", { name: "This month" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous year" }));
    await wait(50);
    expect(title()).toBe("March 2025");
    act(() => screen.getByRole("button", { name: "This month" }).focus());
    fireEvent.click(screen.getByRole("button", { name: "This month" }));
    await wait(50);
    expect(title()).toBe("March 2026");
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "March 2026" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    await wait(10);
    fireEvent.click(day(/February 8/));
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Back to newest" }));
    await wait(10);
    expect(title()).toBe("March 2026");
  });
});
