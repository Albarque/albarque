import { act, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { JournalEntry } from "@/lib/server/extensions/runtime";
import { copyFor } from "../copy";
import { BookBlock } from "./Book";
import type { Block } from "./context";
import { useDay } from "./Day";
import { EntryDraft } from "./drafts";
import { ComposerBlock, EntryEditor, OnThisDayBlock, PixelsBlock } from "./Journal";
import { journalApi, localToday, shiftDate } from "./journal-client";
import { MapBlock } from "./PlacesMap";
import { removeEntry, undoRemoval } from "./removals";

const fields = diaryExtension.calendarLayer!.fields;
const today = localToday(), yesterday = shiftDate(today, -1);
const body = (...text: string[]) => JSON.stringify({ v: 1, blocks: text.map((t) => ({ t: "p", text: t })) });
const stored = (id: string, data: Record<string, unknown>) => ({ id, collection: "entries", data: data as never, source: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
const entryOn = (id: string, date: string, text: string, more: Record<string, unknown> = {}): JournalEntry =>
  ({ id, date, excerpt: text, mark: null, media: [], data: { date, author: "you", body: body(text), ...more }, createdAt: `${date}T10:00:00Z`, updatedAt: `${date}T10:00:00Z` }) as unknown as JournalEntry;

// Saving waits for a pause in typing, and a busy computer makes that longer.
configure({ asyncUtilTimeout: 4000 });
// Drafts belong to the page rather than to a component, so each test has its own diary.
let manifest: ExtensionManifest;
let run = 0;
const ctx = () => ({ manifest, locale: "en", copy: copyFor("en"), reload: vi.fn() });
const config = () => ({ manifest, collection: "entries", fields });
const newDraft = () => new EntryDraft({ extensionId: manifest.id, collection: "entries", dateField: "date", fields, date: today }, null, { author: "you" });
const composer = (entries: JournalEntry[] = [], more: Partial<Block<"composer">> = {}) =>
  ({ type: "composer", label: "Today", collection: "entries", fields, date: today, entries, ...more }) as Block<"composer">;
const page = () => screen.getByRole("textbox", { name: "Your entry" });
const write = (block: number, text: string) => { page().children[block].textContent = text; fireEvent.input(page()); };

beforeEach(() => {
  manifest = { ...diaryExtension, id: `diary-${++run}` };
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.removeAttribute("open"); };
  vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => stored("rec_new", data));
  vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, id, data) => stored(id, data));
  vi.spyOn(journalApi, "remove").mockResolvedValue({ ok: true });
});
afterEach(() => vi.restoreAllMocks());

describe("writing an entry", () => {
  // jsdom has no popovers, so an open one still counts as hidden.
  const choose = (style: string) => { fireEvent.click(screen.getByRole("button", { name: /^Template:/ })); fireEvent.click(screen.getByRole("button", { name: style, hidden: true })); };
  it("previews page styles without saving and keeps what was written when switching", async () => {
    const first = render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} />);
    choose("Travel day");
    expect(within(page()).getByText("Where I went")).toBeVisible();
    choose("Dream log");
    expect(within(page()).queryByText("Where I went")).toBeNull();
    expect(within(page()).getByText("The dream")).toBeVisible();
    first.unmount();
    await act(async () => { await Promise.resolve(); });
    expect(journalApi.add).not.toHaveBeenCalled();

    render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} />);
    choose("Travel day");
    write(1, "The beach");
    choose("Dream log");
    expect(within(page()).getByText("The beach")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Great" }));
    await waitFor(() => expect(journalApi.add).toHaveBeenCalledOnce());
    expect(vi.mocked(journalApi.add).mock.calls[0][2].body).toContain("The beach");
  });
  it("saves a mood on its own in one tap, and says so", async () => {
    render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} />);
    expect(screen.getByText("Saves as you write")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Good" }));
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(screen.getByRole("button", { name: "Good" })).toHaveAttribute("aria-pressed", "true");
  });
  it("says when nothing was saved and offers to try now", async () => {
    vi.mocked(journalApi.add).mockRejectedValueOnce(new TypeError("offline"));
    render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} />);
    fireEvent.click(screen.getByRole("button", { name: "Good" }));
    expect(await screen.findByText("Not saved yet. Trying again.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Try now" }));
    expect(await screen.findByText("Saved")).toBeVisible();
  });
  it("keeps every photo of several added together, and gives a removed one back", async () => {
    vi.spyOn(journalApi, "uploadMedia").mockResolvedValueOnce("m_000000000000000000000001.png").mockResolvedValueOnce("m_000000000000000000000002.png");
    const { container } = render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} />);
    const png = (name: string) => new File(["x"], name, { type: "image/png" });
    fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [png("a.png"), png("b.png")] } });
    const both = await screen.findAllByRole("button", { name: /^Remove: Photo \d of 2/ });
    await waitFor(() => expect(screen.getByText("Saved")).toBeVisible());
    const saved = [...vi.mocked(journalApi.add).mock.calls.map((c) => c[2]), ...vi.mocked(journalApi.update).mock.calls.map((c) => c[3])];
    expect(saved.at(-1)!.photos).toBe("m_000000000000000000000001.png,m_000000000000000000000002.png");
    const calls = vi.mocked(journalApi.update).mock.calls.length;
    fireEvent.click(both[0]);
    expect(screen.queryAllByRole("button", { name: /^Remove: Photo/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getAllByRole("button", { name: /^Remove: Photo/ })).toHaveLength(2);
    expect(journalApi.update).toHaveBeenCalledTimes(calls);
  });
  it("reaches the tools with one Tab stop and the arrow keys", () => {
    render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} />);
    const bar = screen.getByRole("toolbar", { name: "Add to the page" });
    const stops = () => [...bar.querySelectorAll<HTMLElement>("button, input")].filter((e) => e.tabIndex === 0 && !e.hidden);
    expect(stops()).toEqual([screen.getByRole("button", { name: /^Template:/ })]);
    act(() => stops()[0].focus());
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Photos" }));
    expect(stops()).toEqual([document.activeElement]);
  });
  it("offers what needs the assistant only where there is one", () => {
    const privacy = { learning: true, defaultPrivate: false };
    const plain = render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} companion={privacy} />);
    expect(screen.queryByText(/Alba/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Speak|Voice|Dictate/ })).toBeNull();
    plain.unmount();
    manifest = { ...manifest, skill: "Keep a diary with the user." };
    render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} companion={privacy} />);
    fireEvent.click(screen.getByRole("button", { name: /Alba can read/ }));
    expect(screen.getByRole("button", { name: /Private from Alba/ })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("the page for today", () => {
  it("opens today's entry ready to go on with, and starts another below it", () => {
    render(<ComposerBlock ctx={ctx()} block={composer([entryOn("rec_1", today, "Morning walk")])} />);
    expect(page()).toHaveTextContent("Morning walk");
    fireEvent.click(screen.getByRole("button", { name: "Another entry for this day" }));
    expect(page()).toHaveTextContent("");
    expect(screen.getByText("Morning walk").closest("[contenteditable]")).toBeNull();
  });
  it("deletes with a way back, and leaves a clean page to write on", async () => {
    render(<ComposerBlock ctx={ctx()} block={composer([entryOn("rec_1", today, "Morning walk")])} />);
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
    expect(screen.queryByText("Morning walk")).toBeNull();
    expect(journalApi.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    // Back as it was: open to write on, with no blank page beside it.
    expect(page()).toHaveTextContent("Morning walk");
    await waitFor(() => expect(document.activeElement).toBe(page()));
  });
  it("offers a missed yesterday and goes to it", async () => {
    vi.spyOn(journalApi, "page").mockResolvedValue({ entries: [], next: null });
    render(<ComposerBlock ctx={ctx()} block={composer([], { missed: yesterday })} />);
    fireEvent.click(screen.getByRole("button", { name: "Add yesterday" }));
    await screen.findByRole("textbox", { name: "Your entry" });
    expect(vi.mocked(journalApi.page).mock.calls[0][1]).toMatchObject({ from: yesterday, to: yesterday });
    fireEvent.click(screen.getByRole("button", { name: "Good" }));
    await waitFor(() => expect(journalApi.add).toHaveBeenCalledOnce());
    expect(vi.mocked(journalApi.add).mock.calls[0][2].date).toBe(yesterday);
  });
  it("says when another day can't be opened and tries again", async () => {
    vi.spyOn(journalApi, "page").mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue({ entries: [entryOn("rec_y", yesterday, "The day before")], next: null });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
    fireEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("The day before")).toBeVisible();
  });
  it("offers the new day when it is left open past midnight", () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 30, 23, 59, 50) });
    try {
      render(<ComposerBlock ctx={ctx()} block={composer([], { date: "2026-12-30" })} />);
      expect(screen.queryByRole("button", { name: /Go to today/ })).toBeNull();
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(screen.getByRole("button", { name: "It's Thursday now. Go to today" })).toBeVisible();
    } finally { vi.useRealTimers(); }
  });
  it("shows memories only when there are some", () => {
    const { container, rerender } = render(<OnThisDayBlock ctx={ctx()} block={{ type: "onthisday", label: "On this day", collection: "entries", fields, date: "2026-12-30", entries: [] }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<OnThisDayBlock ctx={ctx()} block={{ type: "onthisday", label: "On this day", collection: "entries", fields, date: "2026-12-30", entries: [entryOn("rec_1", "2024-12-30", "Snow on the bridge")] }} />);
    expect(screen.getByRole("button", { name: /2 years ago.*Snow on the bridge/ })).toBeVisible();
  });
});

describe("the book and the year", () => {
  const date = "2026-01-01";
  it("uses singular wording on the book cover, summary, year picker and activity grid", async () => {
    vi.spyOn(journalApi, "range").mockResolvedValue([stored("1", { date, photos: "m_0123456789abcdef01234567.png" })]);
    render(<BookBlock ctx={ctx()} block={{ type: "book", label: "Book", collection: "entries", fields, years: [{ year: "2026", entries: 1 }, { year: "2025", entries: 2 }] }} />);
    expect(await screen.findByText(/^1 entry and 1 photo\./)).toBeVisible();
    expect(screen.getByText("1 entry")).toBeVisible();
    expect(screen.getByText("2026 · 1 entry")).toBeInTheDocument();
    expect(screen.getByText("2025 · 2 entries")).toBeInTheDocument();
    render(<PixelsBlock ctx={ctx()} block={{ type: "pixels", label: "Year", collection: "entries", fields, year: "2026", days: [{ date, mark: null, media: null, excerpt: "", count: 1 }] }} />);
    expect(screen.getByText("1 day written")).toBeVisible();
  });
  it("leaves an entry out of the book as soon as it is deleted, and counts its year again once it is gone", async () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 1, 12) });
    try {
      const context = ctx();
      vi.spyOn(journalApi, "range").mockResolvedValue([stored("rec_book", { date, body: body("Keep me") }), stored("rec_unwanted", { date, body: body("Not in the book") })]);
      const book = (entries: number): Block<"book"> => ({ type: "book", label: "Book", collection: "entries", fields, years: entries ? [{ year: "2026", entries }, { year: "2025", entries: 1 }] : [{ year: "2025", entries: 1 }] });
      removeEntry({ extensionId: manifest.id, collection: "entries", id: "rec_unwanted", date, forget: false });
      const view = render(<BookBlock ctx={context} block={book(2)} />);
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(screen.getByText("Keep me")).toBeVisible();
      expect(screen.queryByText("Not in the book")).toBeNull();
      expect(screen.getByText(/^1 entry and 0 photos\./)).toBeVisible();
      expect(context.reload).not.toHaveBeenCalled();
      await act(() => vi.advanceTimersByTimeAsync(11_000));
      expect(journalApi.remove).toHaveBeenCalledOnce();
      expect(screen.queryByText("Not in the book")).toBeNull();
      // The title and other choices stay, so the page isn't drawn anew.
      expect(context.reload).toHaveBeenCalledExactlyOnceWith(true);
      view.rerender(<BookBlock ctx={context} block={book(0)} />);
      expect(screen.getByRole("combobox", { name: "Year" })).toHaveDisplayValue("2026 · 0 entries");
    } finally { vi.useRealTimers(); }
  });
  it("leaves a deleted entry off the map", () => {
    const entries = [entryOn("rec_pin", "2026-05-04", "By the sea"), entryOn("rec_pin_gone", "2026-05-05", "Gone")];
    const pin = (key: string, ids: string[]) => ({ key, label: key, lat: 1, lon: 1, entries: ids });
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    try {
      render(<MapBlock ctx={ctx()} block={{ type: "map", label: "Places", collection: "entries", fields, pins: [pin("Harbour", ["rec_pin", "rec_pin_gone"]), pin("Museum", ["rec_pin_gone"])], entries, people: [], waiting: 0, unfound: [], lookups: false }} />);
      expect(screen.getByText("2 places")).toBeVisible();
      act(() => removeEntry({ extensionId: manifest.id, collection: "entries", id: "rec_pin_gone", date: "2026-05-05", forget: false }));
      expect(screen.getByText("1 place")).toBeVisible();
      act(() => undoRemoval("rec_pin_gone"));
      expect(screen.getByText("2 places")).toBeVisible();
    } finally { vi.unstubAllGlobals(); }
  });
  it("moves over the year with the arrow keys as one Tab stop", () => {
    render(<PixelsBlock ctx={ctx()} block={{ type: "pixels", label: "Year", collection: "entries", fields, year: "2025", days: [{ date: "2025-01-31", mark: "good", media: null, excerpt: "", count: 1 }] }} />);
    const grid = screen.getByRole("grid", { name: "Moods in 2025" });
    const stops = () => within(grid).getAllByRole("button").filter((b) => b.tabIndex === 0);
    expect(stops()).toHaveLength(1);
    const last = within(grid).getByRole("button", { name: /January 31.*Good/ });
    act(() => last.focus());
    // February has no 31st, so the step down lands on its last day.
    fireEvent.keyDown(last, { key: "ArrowDown" });
    expect(document.activeElement).toHaveAttribute("data-date", "2025-02-28");
    expect(stops()).toEqual([document.activeElement]);
  });
  it("follows the arrow keys the way the year is drawn, with months as columns in a narrow window", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(max-width: 720px)", addEventListener() {}, removeEventListener() {} }));
    try {
      render(<PixelsBlock ctx={ctx()} block={{ type: "pixels", label: "Year", collection: "entries", fields, year: "2025", days: [] }} />);
      const day = screen.getByRole("button", { name: /April 10,/ });
      act(() => day.focus());
      const press = (key: string) => { fireEvent.keyDown(document.activeElement!, { key }); return document.activeElement!.getAttribute("data-date"); };
      expect(press("ArrowRight")).toBe("2025-05-10");
      expect(press("ArrowDown")).toBe("2025-05-11");
      expect(press("ArrowLeft")).toBe("2025-04-11");
      expect(press("ArrowUp")).toBe("2025-04-10");
    } finally { vi.unstubAllGlobals(); }
  });
  it("goes back to this year in one press", () => {
    const setAt = vi.fn();
    render(<PixelsBlock ctx={{ ...ctx(), setAt }} block={{ type: "pixels", label: "Year", collection: "entries", fields, year: "2019", days: [] }} />);
    fireEvent.click(screen.getByRole("button", { name: "This year" }));
    expect(setAt).toHaveBeenCalledWith(`${today.slice(0, 4)}-01-01`);
  });
  it("reads the year again once an entry deleted in a day's sheet is gone", async () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 1, 12) });
    try {
      const context = ctx();
      vi.spyOn(journalApi, "page").mockResolvedValue({ entries: [entryOn("rec_year", "2026-05-04", "Only one")], next: null });
      render(<PixelsBlock ctx={context} block={{ type: "pixels", label: "Year", collection: "entries", fields, year: "2026", days: [{ date: "2026-05-04", mark: "good", media: null, excerpt: "", count: 1 }] }} />);
      fireEvent.click(screen.getByRole("button", { name: /May 4,/ }));
      await act(() => vi.advanceTimersByTimeAsync(10));
      fireEvent.click(screen.getByRole("button", { name: "More" }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await act(() => vi.advanceTimersByTimeAsync(100));
      const before = context.reload.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(11_000));
      expect(journalApi.remove).toHaveBeenCalledOnce();
      expect(context.reload.mock.calls.length).toBe(before + 1);
    } finally { vi.useRealTimers(); }
  });
  it("reads the year again once a photo added in a day's sheet has arrived", async () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 1, 12) });
    try {
      const context = ctx();
      let end = (_: string) => {};
      vi.spyOn(journalApi, "page").mockResolvedValue({ entries: [], next: null });
      vi.spyOn(journalApi, "uploadMedia").mockImplementation(() => new Promise((resolve) => { end = resolve; }));
      render(<PixelsBlock ctx={context} block={{ type: "pixels", label: "Year", collection: "entries", fields, year: "2026", days: [] }} />);
      fireEvent.click(screen.getByRole("button", { name: /May 4,/ }));
      await act(() => vi.advanceTimersByTimeAsync(10));
      fireEvent.change(document.querySelector("dialog input[type=file]")!, { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await act(() => vi.advanceTimersByTimeAsync(5000));
      expect(context.reload).not.toHaveBeenCalled();
      end("m_0123456789abcdef01234567.png");
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(journalApi.add).toHaveBeenCalledOnce();
      expect(context.reload).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it("waits for a day open on the map before it reads the year again", async () => {
    vi.useFakeTimers({ now: new Date(2026, 5, 1, 12) });
    try {
      const context = ctx();
      vi.spyOn(journalApi, "page").mockResolvedValue({ entries: [entryOn("rec_mapped", "2026-05-04", "By the sea")], next: null });
      const pin = { label: "Harbour", lat: 1, lon: 1, entries: ["rec_mapped"] };
      const Other = () => { const { open, dialog } = useDay(context, config(), { address: false }); return <><button type="button" onClick={() => open("2026-05-04")}>{pin.label}</button>{dialog}</>; };
      render(<><PixelsBlock ctx={context} block={{ type: "pixels", label: "Year", collection: "entries", fields, year: "2026", days: [] }} /><Other /></>);
      act(() => removeEntry({ extensionId: manifest.id, collection: "entries", id: "rec_elsewhere", date: "2026-02-02", forget: false }));
      fireEvent.click(screen.getByRole("button", { name: "Harbour" }));
      await act(() => vi.advanceTimersByTimeAsync(11_000));
      expect(journalApi.remove).toHaveBeenCalledOnce();
      expect(context.reload).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(context.reload).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it("keeps the keyboard where it was when the year is drawn again, without scrolling to it", () => {
    const block = (year: string): Block<"pixels"> => ({ type: "pixels", label: "Year", collection: "entries", fields, year, days: [] });
    const context = { ...ctx(), setAt: vi.fn() };
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    const view = render(<PixelsBlock key="a" ctx={context} block={block("2020")} />);
    const press = (name: string) => { act(() => screen.getByRole("button", { name }).focus()); fireEvent.click(screen.getByRole("button", { name })); };
    press("Next year");
    view.rerender(<PixelsBlock key="b" ctx={context} block={block("2021")} />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Next year" }));
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    press("This year");
    view.rerender(<PixelsBlock key="c" ctx={context} block={block(today.slice(0, 4))} />);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Year" }));
  });
});

describe("on this day", () => {
  const memory = (id: string, text: string): Block<"onthisday"> => ({ type: "onthisday", label: "On this day", collection: "entries", fields, date: today, entries: [entryOn(id, `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`, text)] }) as Block<"onthisday">;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  it("leaves the day open, with Undo, when the only memory is deleted in it", async () => {
    const block = memory("rec_memory", "Long ago");
    vi.spyOn(journalApi, "page").mockResolvedValue({ entries: block.entries, next: null });
    render(<OnThisDayBlock ctx={ctx()} block={block} />);
    fireEvent.click(screen.getByRole("button", { name: /Long ago/ }));
    await wait(10);
    const sheet = screen.getByRole("dialog");
    fireEvent.click(within(sheet).getByRole("button", { name: "Edit" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "More" }));
    fireEvent.click(within(sheet).getByRole("menuitem", { name: "Delete", hidden: true }));
    await wait(10);
    expect(screen.getByRole("dialog")).toBe(sheet);
    fireEvent.click(within(sheet).getByRole("button", { name: "Undo" }));
    await wait(50);
    expect(within(sheet).getByRole("textbox")).toHaveTextContent("Long ago");
  });
  /** The page around the views draws all of them anew when they are read again. */
  function Page({ memories, seen, slow = 0 }: { memories: Block<"onthisday">; seen: () => void; slow?: number }) {
    const [loads, setLoads] = useState(0);
    const context = { ...ctx(), reload: () => { seen(); if (slow) setTimeout(() => setLoads((n) => n + 1), slow); else setLoads((n) => n + 1); } };
    return <div key={loads}><ComposerBlock ctx={context} block={composer()} /><OnThisDayBlock ctx={context} block={memories} /></div>;
  }
  it("reads the memories again after one was changed, and leaves the keyboard on it", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    try {
      const block = memory("rec_changed", "Before"), seen = vi.fn();
      vi.spyOn(journalApi, "page").mockResolvedValue({ entries: block.entries, next: null });
      render(<Page memories={block} seen={seen} />);
      const opener = () => screen.getByRole("button", { name: /1 year ago/ });
      act(() => opener().focus());
      fireEvent.click(opener());
      await wait(10);
      const sheet = within(screen.getByRole("dialog"));
      fireEvent.click(sheet.getByRole("button", { name: "Edit" }));
      fireEvent.click(within(sheet.getByRole("group", { name: "Mood" })).getByRole("button", { name: "Great" }));
      await wait(100);
      const focused = vi.spyOn(HTMLElement.prototype, "focus");
      act(() => opener().focus());
      // Focus that came with a mouse press shows no ring.
      const matches = Element.prototype.matches;
      vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) { return selector !== ":focus-visible" && matches.call(this, selector); });
      fireEvent.click(sheet.getByRole("button", { name: "Close" }));
      await wait(1000);
      expect(seen).toHaveBeenCalledOnce();
      // The caret isn't put on today's page above it, and nothing scrolls.
      expect(document.activeElement).toBe(opener());
      expect(focused.mock.lastCall).toEqual([{ preventScroll: true }]);
    } finally { vi.unstubAllGlobals(); }
  });
  it("leaves the keyboard alone if it went somewhere else while the memories were read again", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    try {
      const block = memory("rec_slow", "Slowly"), seen = vi.fn();
      vi.spyOn(journalApi, "page").mockResolvedValue({ entries: block.entries, next: null });
      const change = async () => {
        const opener = screen.getByRole("button", { name: /1 year ago/ });
        act(() => opener.focus());
        fireEvent.click(opener);
        await wait(10);
        const sheet = within(screen.getByRole("dialog"));
        fireEvent.click(sheet.getByRole("button", { name: "Edit" }));
        fireEvent.click(within(sheet.getByRole("group", { name: "Mood" })).getByRole("button", { name: seen.mock.calls.length ? "Good" : "Great" }));
        await wait(100);
        fireEvent.click(sheet.getByRole("button", { name: "Close" }));
        await wait(100);
      };
      const view = render(<Page memories={block} seen={seen} slow={300} />);
      await change();
      expect(seen).toHaveBeenCalledOnce();
      act(() => page().focus());
      await wait(1000);
      expect(document.activeElement).toBe(document.body);
      // Another page is opened before the answer comes. Today has its caret the next time.
      await change();
      expect(seen).toHaveBeenCalledTimes(2);
      act(() => screen.getByRole("button", { name: "Draw" }).focus());
      view.unmount();
      await wait(1000);
      render(<Page memories={block} seen={seen} />);
      expect(document.activeElement).toBe(page());
    } finally { vi.unstubAllGlobals(); }
  });
  it("doesn't draw the page anew under someone who has gone on to something else", async () => {
    const block = memory("rec_late", "Late photo"), seen = vi.fn();
    let end = (_: string) => {};
    vi.spyOn(journalApi, "page").mockResolvedValue({ entries: block.entries, next: null });
    vi.spyOn(journalApi, "uploadMedia").mockImplementation(() => new Promise((resolve) => { end = resolve; }));
    render(<Page memories={block} seen={seen} />);
    const opener = screen.getByRole("button", { name: /Late photo/ });
    act(() => opener.focus());
    fireEvent.click(opener);
    await wait(10);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("dialog").querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await wait(10);
    fireEvent.click(screen.getByRole("button", { name: "Draw" }));
    await act(() => vi.dynamicImportSettled());
    await wait(10);
    act(() => within(screen.getByRole("dialog", { name: "Draw" })).getByRole("button", { name: "Pen" }).focus());
    end("m_0123456789abcdef01234567.png");
    await wait(1000);
    expect(journalApi.update).toHaveBeenCalledOnce();
    expect(screen.getByRole("dialog", { name: "Draw" })).toBeVisible();
    expect(seen).not.toHaveBeenCalled();
  });
  /** The page around the views, which can read them again without drawing them anew. */
  function Kept({ read }: { read: () => { memories: Block<"onthisday">; today?: JournalEntry[] } }) {
    const [{ loads, view }, setView] = useState(() => ({ loads: 0, view: read() }));
    const [context] = useState(() => ({ ...ctx(), reload: (keep?: boolean) => setView((now) => ({ loads: keep ? now.loads : now.loads + 1, view: read() })) }));
    return <div key={loads}><ComposerBlock ctx={context} block={composer(view.today)} /><OnThisDayBlock ctx={context} block={view.memories} /></div>;
  }
  it("shows a changed memory without drawing today's page anew", async () => {
    const before = memory("rec_edit", "Before"), after = memory("rec_edit", "Afterwards");
    vi.spyOn(journalApi, "page").mockResolvedValue({ entries: before.entries, next: null });
    render(<Kept read={() => ({ memories: vi.mocked(journalApi.update).mock.calls.length ? after : before })} />);
    const today = page(), opener = screen.getByRole("button", { name: /Before/ });
    act(() => opener.focus());
    fireEvent.click(opener);
    await wait(10);
    const sheet = within(screen.getByRole("dialog"));
    fireEvent.click(sheet.getByRole("button", { name: "Edit" }));
    const box = sheet.getByRole("textbox", { name: "Your entry" });
    box.children[0].textContent = "Afterwards"; fireEvent.input(box);
    act(() => opener.focus());
    fireEvent.click(sheet.getByRole("button", { name: "Close" }));
    await wait(1000);
    expect(screen.getByRole("button", { name: /Afterwards/ })).toHaveFocus();
    expect(screen.queryByText("Before")).toBeNull();
    expect(page()).toBe(today);
  });
  it("shows on today's page what was moved there from a memory, and what is new when it is read again", async () => {
    const block = memory("rec_moved", "Long ago");
    let more: JournalEntry[] = [], again = () => {};
    vi.spyOn(journalApi, "page").mockResolvedValue({ entries: block.entries, next: null });
    function Reading() {
      const [, setReads] = useState(0);
      again = () => setReads((n) => n + 1);
      return <><ComposerBlock ctx={context} block={composer(more)} /><OnThisDayBlock ctx={context} block={block} /></>;
    }
    const context = ctx();
    render(<Reading />);
    const today = page();
    fireEvent.click(screen.getByRole("button", { name: /Long ago/ }));
    await wait(10);
    const sheet = within(screen.getByRole("dialog"));
    fireEvent.click(sheet.getByRole("button", { name: "More" }));
    fireEvent.click(sheet.getByRole("menuitem", { name: "Move to another day", hidden: true }));
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: localToday() } });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    await wait(100);
    fireEvent.click(sheet.getByRole("button", { name: "Close" }));
    await wait(20_000);
    const shown = () => [...today.closest("section")!.querySelectorAll<HTMLElement>("[data-edit]")].map((button) => button.dataset.edit);
    expect(shown()).toEqual(["rec_moved"]);
    expect(within(today.closest("section")!).getByText("Long ago")).toBeVisible();
    more = [entryOn("rec_kept", localToday(), "Kept today")];
    act(() => again());
    expect(shown()).toEqual(["rec_moved", "rec_kept"]);
    expect(page()).toBe(today);
  });
  it("leaves out a memory that was deleted", async () => {
    const block = memory("rec_out", "Deleted one");
    render(<OnThisDayBlock ctx={ctx()} block={block} />);
    act(() => removeEntry({ extensionId: manifest.id, collection: "entries", id: "rec_out", date: block.entries[0].date, forget: false }));
    expect(screen.queryByRole("button", { name: /Deleted one/ })).toBeNull();
    act(() => undoRemoval("rec_out"));
    expect(screen.getByRole("button", { name: /Deleted one/ })).toBeVisible();
  });
  it("doesn't read today again for a memory that was only read", async () => {
    const context = ctx(), block = memory("rec_read", "Only read");
    vi.spyOn(journalApi, "page").mockResolvedValue({ entries: block.entries, next: null });
    render(<OnThisDayBlock ctx={context} block={block} />);
    fireEvent.click(screen.getByRole("button", { name: /Only read/ }));
    await wait(10);
    // Something is saved on today's page behind the sheet.
    newDraft().write({ body: body("Today") });
    await wait(100);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await wait(1000);
    expect(context.reload).not.toHaveBeenCalled();
  });
});
