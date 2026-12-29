import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { JournalEntry } from "@/lib/server/extensions/runtime";
import { copyFor } from "../copy";
import { BookBlock } from "./Book";
import type { Block } from "./context";
import { EntryDraft } from "./drafts";
import { ComposerBlock, EntryEditor, OnThisDayBlock, PixelsBlock } from "./Journal";
import { journalApi, localToday, shiftDate } from "./journal-client";

const fields = diaryExtension.calendarLayer!.fields;
const today = localToday(), yesterday = shiftDate(today, -1);
const body = (...text: string[]) => JSON.stringify({ v: 1, blocks: text.map((t) => ({ t: "p", text: t })) });
const stored = (id: string, data: Record<string, unknown>) => ({ id, collection: "entries", data: data as never, source: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
const entryOn = (id: string, date: string, text: string, more: Record<string, unknown> = {}): JournalEntry =>
  ({ id, date, excerpt: text, mark: null, media: [], data: { date, author: "you", body: body(text), ...more }, createdAt: `${date}T10:00:00Z`, updatedAt: `${date}T10:00:00Z` }) as unknown as JournalEntry;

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
  const choose = (style: string) => { fireEvent.click(screen.getByRole("button", { name: "Page style" })); fireEvent.click(screen.getByRole("button", { name: style, hidden: true })); };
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
    const bar = screen.getByRole("toolbar");
    const stops = () => [...bar.querySelectorAll<HTMLElement>("button, input")].filter((e) => e.tabIndex === 0 && !e.hidden);
    expect(stops()).toEqual([screen.getByRole("button", { name: "Photos" })]);
    act(() => stops()[0].focus());
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Photos" }));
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
});
