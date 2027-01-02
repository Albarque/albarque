import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import type { JournalEntry } from "@/lib/server/extensions/runtime";
import { copyFor } from "../copy";
import { guideOpened } from "../walkthrough/open";
import type { Block } from "./context";
import { journalApi, localToday, shiftDate } from "./journal-client";
import { ComposerBlock } from "./Today";

vi.mock("../ExtensionAgent", () => ({ ExtensionAgent: ({ place, children }: { place: string; children: React.ReactNode }) => <div data-testid="agent" data-place={place}>{children}</div> }));
const today = localToday(), yesterday = shiftDate(today, -1), fields = diaryExtension.calendarLayer!.fields;
let run = 0;
beforeEach(() => { vi.spyOn(journalApi, "add").mockResolvedValue({ id: "new" } as never); });
afterEach(() => vi.restoreAllMocks());
const entry = { id: "one", date: today, excerpt: "Walk", mark: null, media: [], data: { date: today, author: "you", body: JSON.stringify({ v: 1, blocks: [{ t: "p", text: "Walk" }] }) }, createdAt: `${today}T10:00:00Z`, updatedAt: `${today}T10:00:00Z` } as unknown as JournalEntry;
function mount(entries: JournalEntry[] = [], more: Partial<Block<"composer">> = {}) {
  render(<ComposerBlock ctx={{ manifest: { ...diaryExtension, id: `diary-today-${++run}` }, locale: "en", copy: copyFor("en"), reload: vi.fn() }}
    block={{ type: "composer", label: "Today", collection: "entries", fields, date: today, entries, ...more } as Block<"composer">} />);
}
const place = () => screen.getByTestId("agent").dataset.place;

it("lets an empty page fold away, and keeps one with writing on it", () => {
  mount();
  expect(place()).toBe("lead");
  const page = screen.getByRole("textbox", { name: "Your entry" });
  page.children[0].textContent = "A quiet day"; fireEvent.input(page);
  expect(place()).toBe("beside");
});

it("shows what a day already has", () => {
  mount([entry]);
  expect(place()).toBe("beside");
});

it("opens the page to add yesterday, and shows a day that couldn't be read", async () => {
  vi.spyOn(journalApi, "page").mockRejectedValue({ status: 500 });
  mount([], { missed: yesterday });
  fireEvent.click(screen.getByRole("button", { name: "Next day", hidden: true }));
  fireEvent.click(screen.getByRole("button", { name: "Previous day" }));
  expect(place()).toBe("lead");
  expect(await screen.findByText("This day couldn't be opened.")).toBeVisible();
  await waitFor(() => expect(place()).toBe("beside"));
});

it("unfolds while the guide points at it", () => {
  mount();
  let close = () => {};
  act(() => { close = guideOpened(); });
  expect(place()).toBe("beside");
  act(() => close());
  expect(place()).toBe("lead");
});
