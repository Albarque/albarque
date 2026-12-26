import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { copyFor } from "../copy";
import { BookBlock } from "./Book";
import { EntryEditor, PixelsBlock } from "./Journal";
import { journalApi } from "./journal-client";

const ctx = { manifest: diaryExtension, locale: "en", copy: copyFor("en"), reload: vi.fn() };
const fields = diaryExtension.calendarLayer!.fields;
const config = { manifest: diaryExtension, collection: "entries", fields };
const date = "2026-01-01";
const entry = { id: "1", collection: "entries", data: { date, photos: "m_0123456789abcdef01234567.png" }, source: null, createdAt: "", updatedAt: "" };

afterEach(() => vi.restoreAllMocks());

describe("Diary templates and summaries", () => {
  it("previews templates without saving and preserves edits when switching", async () => {
    const add = vi.spyOn(journalApi, "add").mockResolvedValue(entry);
    const editor = render(<EntryEditor ctx={ctx} config={config} date={date} record={null} onSaved={vi.fn()} onDeleted={vi.fn()} />);
    fireEvent.click(screen.getByText("Travel day"));
    expect(screen.getByDisplayValue("Where I went")).toBeVisible();
    fireEvent.click(screen.getByText("Dream log"));
    expect(screen.queryByDisplayValue("Where I went")).toBeNull();
    expect(screen.getByDisplayValue("The dream")).toBeVisible();
    editor.unmount();
    await Promise.resolve();
    expect(add).not.toHaveBeenCalled();

    render(<EntryEditor ctx={ctx} config={config} date={date} record={null} onSaved={vi.fn()} onDeleted={vi.fn()} />);
    fireEvent.click(screen.getByText("Travel day"));
    fireEvent.change(screen.getAllByRole("textbox")[1], { target: { value: "The beach" } });
    fireEvent.click(screen.getByText("Dream log"));
    expect(screen.getByDisplayValue("The beach")).toBeVisible();
    fireEvent.click(screen.getByText("Great"));
    await waitFor(() => expect(add).toHaveBeenCalledOnce());
    expect(add.mock.calls[0][2].body).toContain("The beach");
  });

  it("uses singular wording on the book cover, summary, year picker and activity grid", async () => {
    vi.spyOn(journalApi, "range").mockResolvedValue([entry]);
    render(<BookBlock ctx={ctx} block={{ type: "book", label: "Book", collection: "entries", fields, years: [{ year: "2026", entries: 1 }, { year: "2025", entries: 2 }] }} />);
    expect(await screen.findByText(/^1 entry and 1 photo\./)).toBeVisible();
    expect(screen.getByText("1 entry")).toBeVisible();
    expect(screen.getByText("2026 · 1 entry")).toBeInTheDocument();
    expect(screen.getByText("2025 · 2 entries")).toBeInTheDocument();
    render(<PixelsBlock ctx={ctx} block={{ type: "pixels", label: "Year", collection: "entries", fields, year: "2026", days: [{ date, mark: null, media: null, excerpt: "", count: 1 }] }} />);
    expect(screen.getByText("2026 · 1 day written")).toBeVisible();
  });
});
