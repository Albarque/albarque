import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { COMPANION_DEFAULTS } from "@/lib/extensions/companion";
import { RICH_LIMITS } from "@/lib/extensions/journal";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import { copyFor } from "../copy";
import { Blocks } from "../ExtensionView";
import type { Block } from "./context";
import { DayPages, useDay } from "./Day";
import { failure, fakeDialogs, fakeDiary, fields, photo, png, putAway, words, type FakeDiary } from "./diary-test-support";
import { clearKept, EntryDraft, resumeDrafts, settleDrafts } from "./drafts";
import { ComposerBlock, EntryEditor } from "./Journal";
import { localToday, shiftDate } from "./journal-client";
import { UNDO_TIME } from "./removals";
/** What writing keeps and what it lets go: photos, late arrivals, and entries left empty. */

const today = localToday(), yesterday = shiftDate(today, -1);
let manifest: ExtensionManifest;
let run = 0;
let diary: FakeDiary;
const reload = vi.fn();
const ctx = () => ({ manifest, locale: "en", copy: copyFor("en"), reload });
const config = () => ({ manifest, collection: "entries", fields });
const newDraft = () => new EntryDraft({ extensionId: manifest.id, collection: "entries", dateField: "date", fields, date: today }, null, { author: "you", private: true });
const composer = () => ({ type: "composer", label: "Today", collection: "entries", fields, date: today, entries: diary.list({ from: today, to: today }) }) as Block<"composer">;
const dayToRead = () => <DayPages ctx={ctx()} config={config()} date={yesterday} entries={diary.list({ from: yesterday, to: yesterday })} start="read" onGo={vi.fn()} />;
const page = () => screen.getByRole("textbox", { name: "Your entry" });
const type = (text: string) => { page().children[0].textContent = text; fireEvent.input(page()); };
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const removals = () => screen.queryAllByRole("button", { name: /^Remove: Photo/ });
const choose = (...files: File[]) => fireEvent.change(document.querySelector("input[type=file]")!, { target: { files } });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Uploads that end only when the test says so. */
const slowUploads = () => {
  const ends: ((id: string) => void)[] = [];
  diary.api.upload.mockImplementation(() => new Promise((resolve) => { ends.push(resolve); }));
  return ends;
};

beforeEach(() => {
  vi.useFakeTimers();
  manifest = { ...diaryExtension, id: `editor-${++run}` };
  diary = fakeDiary();
  fakeDialogs();
});
afterEach(putAway);

describe("an entry left with nothing on it", () => {
  it("goes with its only photo, comes back with Undo, and never shows as a page that can't be saved", async () => {
    diary.put("rec_1", { date: yesterday, author: "you", photos: photo(1) });
    render(dayToRead());
    fireEvent.click(button("Edit"));
    fireEvent.click(removals()[0]);
    fireEvent.click(button("Done"));
    await wait(10);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(diary.photos("rec_1")).toEqual([photo(1)]);
    fireEvent.click(button("Undo"));
    await wait(10);
    fireEvent.click(button("Edit"));
    type("Still mine");
    await wait(1000);
    expect([...diary.records.values()].map((r) => [diary.text(r.id), diary.photos(r.id)])).toEqual([["Still mine", [photo(1)]]]);
  });
  it("is deleted for good once Undo has run out", async () => {
    diary.put("rec_gone", { date: yesterday, author: "you", photos: photo(1) });
    render(dayToRead());
    fireEvent.click(button("Edit"));
    fireEvent.click(removals()[0]);
    fireEvent.click(button("Done"));
    await wait(UNDO_TIME + 100);
    expect(diary.records.size).toBe(0);
    expect(screen.getByText("Nothing is written on this day.")).toBeVisible();
  });
  it("leaves no empty card behind when its words were deleted", async () => {
    diary.put("rec_words", { date: yesterday, author: "you", body: words("Words") });
    render(dayToRead());
    fireEvent.click(button("Edit"));
    type("");
    fireEvent.click(button("Done"));
    await wait(1000);
    expect(diary.records.size).toBe(0);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(button("Write about this day")).toBeVisible();
  });
  it("is never an entry whose text can't be read back", async () => {
    const unreadable = words(...Array.from({ length: RICH_LIMITS.blocks + 1 }, (_, i) => `Line ${i}`));
    const record = diary.put("rec_long", { date: today, author: "you", body: words("As it was") });
    diary.api.update.mockRejectedValue(failure(400));
    const draft = new EntryDraft({ extensionId: manifest.id, collection: "entries", dateField: "date", fields, date: today }, record);
    const release = draft.hold();
    draft.write({ body: unreadable });
    release();
    await wait(5000);
    expect(diary.api.remove).not.toHaveBeenCalled();
    expect(diary.text("rec_long")).toBe("As it was");
  });
  it("leaves today's page too when another entry is opened", async () => {
    diary.put("rec_a", { date: today, author: "you", photos: photo(1) });
    diary.put("rec_b", { date: today, author: "you", body: words("The other one") });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    // One entry is open to write on, the other to read.
    if (!removals().length) fireEvent.click(button("Edit"));
    fireEvent.click(removals()[0]);
    fireEvent.click(button("Edit"));
    await wait(10);
    expect(page()).toHaveTextContent("The other one");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(button("Undo")).toBeVisible();
  });
  it("starts a new entry with words that come after it was left, still marked private", async () => {
    diary.put("rec_1", { date: today, author: "you", private: true, body: words("Words") });
    const draft = new EntryDraft({ extensionId: manifest.id, collection: "entries", dateField: "date", fields, date: today }, diary.records.get("rec_1")!);
    const release = draft.hold();
    draft.write({ body: null });
    release();
    await wait(1000);
    expect(diary.records.size).toBe(0);
    draft.write({ body: words("Later words") });
    await wait(1000);
    const [record] = diary.records.values();
    expect(record.data).toMatchObject({ date: today, author: "you", private: true, body: words("Later words") });
  });
});

describe("a save that is slow or fails", () => {
  it("leaves the page alone when a draft appears above it", async () => {
    const view = (drafts: boolean) => <Blocks ctx={ctx()} blocks={[
      ...(drafts ? [{ type: "companion", label: "", collection: "entries", fields: diaryExtension.companion!.fields, settings: { ...COMPANION_DEFAULTS, learning: false }, prompt: null,
        proposals: [{ id: "draft", date: today, excerpt: "", mark: null, media: [], template: null, layout: null, alba: true, asked: true, data: { date: today, author: "alba", status: "proposed", body: "A draft" } }] }] : []),
      composer(),
    ] as ResolvedBlock[]} />;
    const { rerender } = render(view(false));
    await act(() => vi.dynamicImportSettled());
    const typing = page();
    type("Half a sentence");
    rerender(view(true));
    await act(() => vi.dynamicImportSettled());
    expect(screen.getByText("A draft")).toBeInTheDocument();
    expect(page()).toBe(typing);
    expect(typing).toHaveTextContent("Half a sentence");
  });
  it("leaves the entry being written alone when an earlier one's save comes back", async () => {
    diary.put("rec_slow_a", { date: today, author: "you", body: words("First entry") });
    diary.put("rec_slow_b", { date: today, author: "you", body: words("Second entry") });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    const opened = page().textContent!, other = opened === "First entry" ? "Second entry" : "First entry";
    let finish = () => {};
    const store = diary.api.update.getMockImplementation()!;
    diary.api.update.mockImplementationOnce((...args) => new Promise((resolve) => { finish = () => resolve(store(...args)); }));
    type("Changed");
    await wait(2000);
    fireEvent.click(button("Edit"));
    expect(page()).toHaveTextContent(other);
    finish();
    await wait(2000);
    expect(page()).toHaveTextContent(other);
    expect(screen.getByText("Changed")).toBeInTheDocument();
    expect([...diary.records.keys()].map(diary.text).sort()).toEqual(["Changed", other].sort());
  });
  it("keeps words typed while a new entry is first saved, in that same entry", async () => {
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    let finish = () => {};
    const store = diary.api.add.getMockImplementation()!;
    diary.api.add.mockImplementationOnce((...args) => new Promise((resolve) => { finish = () => resolve(store(...args)); }));
    type("Started");
    await wait(2000);
    expect(diary.api.add).toHaveBeenCalledTimes(1);
    type("Still writing");
    finish();
    await wait(3000);
    expect(page()).toHaveTextContent("Still writing");
    expect(diary.api.add).toHaveBeenCalledTimes(1);
    expect([...diary.records.keys()].map(diary.text)).toEqual(["Still writing"]);
  });
  it("brings an entry back that couldn't be deleted, and deletes it on the next try", async () => {
    diary.put("rec_stuck", { date: yesterday, author: "you", body: words("Still here") });
    diary.api.remove.mockRejectedValueOnce(failure(503));
    render(dayToRead());
    fireEvent.click(button("More"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
    await wait(UNDO_TIME + 100);
    expect(screen.getByText("Still here")).toBeVisible();
    fireEvent.click(button("Try again"));
    await wait(UNDO_TIME + 100);
    expect(diary.records.size).toBe(0);
    expect(screen.queryByText("Still here")).toBeNull();
  });
});

describe("photos", () => {
  it("keeps a photo that was still being added when an empty page was left", async () => {
    const ends = slowUploads();
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    choose(png("a.png"), png("b.png"));
    await wait(10);
    expect(screen.getByText("Adding photos…")).toBeVisible();
    view.unmount();
    await wait(100);
    ends[0](photo(1));
    await wait(10);
    ends[1](photo(2));
    await wait(100);
    const [record] = diary.records.values();
    expect(diary.photos(record.id)).toEqual([photo(1), photo(2)]);
    expect(record.data).toMatchObject({ date: today, author: "you" });
  });
  it("shows the page again, with the photo on its way, to someone who comes back to it", async () => {
    const ends = slowUploads();
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    choose(png());
    await wait(10);
    view.unmount();
    await wait(100);
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    expect(screen.getByText("Adding photos…")).toBeVisible();
    ends[0](photo(1));
    await wait(100);
    expect(removals()).toHaveLength(1);
    expect(diary.records.size).toBe(1);
  });
  it("adds a photo that a lock refused once the diary is open again", async () => {
    diary.api.upload.mockRejectedValueOnce(Object.assign(new Error("locked"), { status: 423 })).mockResolvedValue(photo(1));
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    choose(png());
    await wait(10);
    expect(reload).toHaveBeenCalled();
    view.unmount();
    await wait(60_000);
    expect(diary.api.upload).toHaveBeenCalledOnce();
    resumeDrafts(manifest.id);
    await wait(100);
    expect([...diary.records.values()].map((r) => diary.photos(r.id))).toEqual([[photo(1)]]);
  });
  it("waits for a photo on its way before a lock", async () => {
    const ends = slowUploads();
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    choose(png());
    await wait(10);
    let settled = false;
    void settleDrafts(manifest.id).then(() => { settled = true; });
    await wait(500);
    expect(settled).toBe(false);
    ends[0](photo(1));
    await wait(10);
    expect(settled).toBe(true);
    expect(diary.records.size).toBe(1);
  });
  it.each(["pagehide", "visibilitychange"])("takes a removed photo out of the entry when the window goes away (%s)", async (event) => {
    let seen: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => seen);
    const look = (state: DocumentVisibilityState) => { seen = state; document.dispatchEvent(new Event("visibilitychange")); };
    diary.put("rec_1", { date: today, author: "you", body: words("At the lake"), photos: photo(1) });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(removals()[0]);
    expect(diary.photos("rec_1")).toEqual([photo(1)]);
    if (event === "pagehide") window.dispatchEvent(new Event(event));
    else {
      // A glance at another window leaves Undo where it is.
      look("hidden");
      await wait(500);
      look("visible");
      await wait(3000);
      expect(button("Undo")).toBeVisible();
      look("hidden");
      await wait(2100);
    }
    await wait(0);
    expect(diary.photos("rec_1")).toEqual([]);
    expect(diary.text("rec_1")).toBe("At the lake");
    if (event === "pagehide") expect(diary.api.update.mock.lastCall![4]).toEqual({ keepalive: true, was: { photos: photo(1) } });
  });
  it("keeps the layout chosen while photos were still being added", async () => {
    const ends = slowUploads();
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    choose(png("a.png"), png("b.png"), png("c.png"));
    await wait(0);
    ends[0](photo(1));
    await wait(0);
    ends[1](photo(2));
    await wait(0);
    fireEvent.click(button("Polaroids"));
    ends[2](photo(3));
    await wait(100);
    const [record] = diary.records.values();
    expect(record.data).toMatchObject({ layout: "scatter" });
    expect(diary.photos(record.id)).toHaveLength(3);
    expect(button("Polaroids")).toHaveAttribute("aria-pressed", "true");
  });
  it("gives a removed photo's place to a new one at once", async () => {
    diary.put("rec_1", { date: today, author: "you", photos: Array.from({ length: 12 }, (_, i) => photo(i + 1)).join(",") });
    diary.api.upload.mockResolvedValue(photo(99));
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(removals()[0]);
    choose(png());
    await wait(100);
    expect(screen.queryByText(/holds up to 12 photos/)).toBeNull();
    expect(diary.photos("rec_1")).toEqual([...Array.from({ length: 11 }, (_, i) => photo(i + 2)), photo(99)]);
  });
  it("says a full entry is full instead of opening a drawing that couldn't be kept", async () => {
    diary.put("rec_1", { date: today, author: "you", photos: Array.from({ length: 12 }, (_, i) => photo(i + 1)).join(",") });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(button("Draw"));
    expect(screen.queryByRole("dialog", { name: "Draw" })).toBeNull();
    // The toolbar stays in view, so the reason has to be there and not somewhere down a long page.
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("An entry holds up to 12 photos.");
    expect(alert.parentElement).toContainElement(screen.getByRole("toolbar", { name: "Text style" }));
  });
  it("sends a photo again after the connection failed, even once the page was left", async () => {
    diary.api.upload.mockResolvedValueOnce(photo(1)).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValue(photo(2));
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    choose(png("a.png"), png("b.png"));
    await wait(10);
    view.unmount();
    await wait(5000);
    expect([...diary.records.values()].map((r) => diary.photos(r.id))).toEqual([[photo(1), photo(2)]]);
  });
  it("says that a photo couldn't be kept to someone who comes back to the page", async () => {
    let fail = (_: Error) => {};
    diary.api.upload.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    choose(png());
    await wait(10);
    view.unmount();
    await wait(100);
    fail(failure(500));
    await wait(100);
    const again = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("A photo couldn't be saved.");
    expect(diary.records.size).toBe(0);
    // The same for an entry that is already in the diary, across a lock.
    type("Words");
    await wait(1000);
    choose(png());
    await wait(10);
    expect(screen.queryByRole("alert")).toBeNull();
    again.unmount();
    await wait(100);
    fail(failure(500));
    await wait(100);
    clearKept(manifest.id);
    const seen = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    expect(screen.getByRole("alert")).toHaveTextContent("A photo couldn't be saved.");
    // Seen once is enough.
    seen.unmount();
    await wait(100);
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    expect(page()).toHaveTextContent("Words");
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("leaves the keyboard on the page once a removed photo can't be brought back", async () => {
    diary.put("rec_1", { date: today, author: "you", photos: `${photo(1)},${photo(2)}` });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    act(() => removals()[0].focus());
    fireEvent.click(removals()[0]);
    await wait(UNDO_TIME + 100);
    expect(document.activeElement).toBe(button(/^Photo,/));
    act(() => removals()[0].focus());
    fireEvent.click(removals()[0]);
    await wait(UNDO_TIME + 100);
    expect(document.activeElement).toBe(button("Photos"));
  });
  it("doesn't scroll someone who is reading back to the photos when Undo runs out", async () => {
    diary.put("rec_1", { date: today, author: "you", photos: `${photo(1)},${photo(2)}` });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    act(() => removals()[0].focus());
    fireEvent.click(removals()[0]);
    const focused = vi.spyOn(HTMLElement.prototype, "focus");
    await wait(UNDO_TIME + 100);
    expect(focused.mock.calls).toEqual([[{ preventScroll: true }]]);
  });
  it("forgets a drawing that was thrown away while it was being sent", async () => {
    vi.spyOn(Element.prototype, "setPointerCapture").mockImplementation(() => {});
    const strokes = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ fillRect: vi.fn(), getImageData: () => ({}), putImageData: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: strokes } as never);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => done(new Blob(["png"], { type: "image/png" })));
    const draw = async () => {
      fireEvent.click(button("Draw"));
      await act(() => vi.dynamicImportSettled());
      await wait(10);
      const canvas = document.querySelector("canvas")!;
      fireEvent.pointerDown(canvas, { clientX: 5, clientY: 5 });
      fireEvent.pointerUp(canvas);
      fireEvent.click(button("Add to entry"));
      return canvas;
    };
    const ends = slowUploads();
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    const canvas = await draw();
    await wait(10);
    // What is added now wouldn't be in the drawing that is on its way.
    const before = strokes.mock.calls.length;
    fireEvent.pointerDown(canvas, { clientX: 9, clientY: 9 });
    expect(strokes).toHaveBeenCalledTimes(before);
    fireEvent.click(button("Cancel"));
    fireEvent.click(button("Throw away"));
    await wait(10);
    expect(screen.queryByText("Adding photos…")).toBeNull();
    // Another one is started before the first has arrived.
    await draw();
    await wait(10);
    ends[0](photo(1));
    await wait(1000);
    expect(screen.getByRole("dialog", { name: "Draw" })).toBeVisible();
    expect(diary.records.size).toBe(0);
    ends[1](photo(2));
    await wait(1000);
    expect(screen.queryByRole("dialog", { name: "Draw" })).toBeNull();
    expect([...diary.records.keys()].map(diary.photos)).toEqual([[photo(2)]]);
  });
  it("makes room for a new photo with the one just taken off", async () => {
    diary.put("rec_1", { date: today, author: "you", photos: Array.from({ length: 12 }, (_, i) => photo(i + 1)).join(",") });
    const ends = slowUploads();
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(removals()[0]);
    choose(png());
    await wait(10);
    // Undo would leave thirteen.
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    ends[0](photo(20));
    await wait(100);
    expect(diary.photos("rec_1")).toHaveLength(12);
    expect(diary.photos("rec_1")).toContain(photo(20));
  });
  it("moves the keyboard to Undo after a photo is removed, and back to the photo", async () => {
    diary.put("rec_1", { date: today, author: "you", body: words("At the lake"), photos: photo(1) });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    act(() => removals()[0].focus());
    fireEvent.click(removals()[0]);
    expect(document.activeElement).toBe(button("Undo"));
    const focused = vi.spyOn(HTMLElement.prototype, "focus");
    fireEvent.click(button("Undo"));
    await wait(10);
    expect(document.activeElement).toBe(button(/^Photo,/));
    // It can be out of sight, above the other photos.
    expect(focused.mock.calls).toEqual([[]]);
  });
});

describe("speaking an entry", () => {
  /** A microphone that records at once, and a transcript that arrives when the test says so. */
  const microphone = () => {
    let reply = (_text: string) => {};
    vi.stubGlobal("MediaRecorder", class {
      mimeType = "audio/webm"; ondataavailable = (_e: { data: Blob }) => {}; onstop = () => {};
      constructor(readonly stream: MediaStream) {}
      start() {}
      stop() { this.ondataavailable({ data: new Blob(["sound"]) }); this.onstop(); }
    });
    vi.stubGlobal("AudioContext", class { decodeAudioData = async () => ({ duration: 1 }); close = async () => {}; });
    vi.stubGlobal("OfflineAudioContext", class { destination = {}; createBufferSource = () => ({ connect() {}, start() {} }); startRendering = async () => ({ getChannelData: () => new Float32Array(4) }); });
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as Navigator, { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) } }));
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => init?.method === "POST"
      ? new Promise((resolve) => { reply = (text) => resolve(new Response(JSON.stringify({ text }))); }) : new Response(JSON.stringify({ voice: true }))));
    return (text: string) => reply(text);
  };
  beforeEach(() => { manifest = { ...manifest, skill: "Keep a diary with the user." }; });
  afterEach(() => vi.unstubAllGlobals());
  const speak = async () => {
    fireEvent.click(button(/Speak/));
    await wait(10);
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Text style" })).getByRole("button", { name: "Done" }));
    await wait(10);
  };

  it("keeps what was typed while the recording was written down", async () => {
    const reply = microphone();
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    type("Before speaking.");
    await wait(1000);
    await speak();
    type("Before speaking. Typed while it was writing it down.");
    await wait(1000);
    reply("Spoken words.");
    await wait(1000);
    const [record] = diary.records.values();
    expect(diary.text(record.id)).toBe("Before speaking. Typed while it was writing it down.|Spoken words.");
    expect(page()).toHaveTextContent("Typed while it was writing it down.");
  });
  it("keeps spoken words that arrive after an empty page was left", async () => {
    const reply = microphone();
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    await speak();
    view.unmount();
    await wait(100);
    reply("Spoken words.");
    await wait(1000);
    expect([...diary.records.values()].map((r) => diary.text(r.id))).toEqual(["Spoken words."]);
  });
  it("keeps what was said when the diary is locked in the middle of it", async () => {
    diary.put("rec_1", { date: today, author: "you", body: words("Before speaking.") });
    const reply = microphone();
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(button(/Speak/));
    await wait(10);
    const open = fetch;
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 423 })));
    view.unmount();
    await wait(100);
    clearKept(manifest.id);
    vi.stubGlobal("fetch", open);
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    resumeDrafts(manifest.id);
    await wait(100);
    reply("Spoken words.");
    await wait(1000);
    expect(diary.text("rec_1")).toBe("Before speaking.|Spoken words.");
    expect(page()).toHaveTextContent("Before speaking.Spoken words.");
  });
  /** Room for a few words, but not for many. */
  const full = Array.from({ length: 10 }, () => "a".repeat(3_950));
  const spokenEntry = () => [...diary.records.values()].find((r) => r.id !== "rec_full")!;
  it("puts spoken words that don't fit in a new entry, as private as the full one", async () => {
    diary.put("rec_full", { date: today, author: "you", private: true, body: words(...full) });
    const reply = microphone();
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    await speak();
    reply("Spoken words. ".repeat(60));
    await wait(1000);
    expect(screen.getByRole("alert")).toHaveTextContent("what you said is in a new entry for the same day");
    expect(diary.text("rec_full")).toBe(full.join("|"));
    expect(diary.records.size).toBe(2);
    expect(diary.text(spokenEntry().id)).toContain("Spoken words.");
    expect(spokenEntry().data).toMatchObject({ date: today, author: "you", private: true });
    expect(button("Edit")).toBeVisible();
  });
  it("does so too when the full entry was left before they arrived", async () => {
    diary.put("rec_full", { date: today, author: "you", body: words(...full) });
    const reply = microphone();
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    await speak();
    view.unmount();
    await wait(100);
    reply("Spoken words. ".repeat(60));
    await wait(1000);
    expect(diary.records.size).toBe(2);
    expect(diary.text(spokenEntry().id)).toContain("Spoken words.");
  });
  it.each([
    ["goes by the setting for new entries when the full one has no mark", false, undefined],
    ["is private when the full one is from before Alba began to read", true, true],
  ])("makes an entry that %s", async (_what, earlier, mark) => {
    diary.put("rec_full", { date: today, author: "you", body: words(...full) });
    const reply = microphone();
    const block = composer();
    render(<ComposerBlock ctx={ctx()} block={{ ...block, entries: block.entries.map((entry) => ({ ...entry, ...(earlier ? { earlier: true as const } : {}) })) }} />);
    await speak();
    reply("Spoken words. ".repeat(60));
    await wait(1000);
    // The server fills in the setting only where nothing is sent.
    expect(diary.api.add).toHaveBeenCalledOnce();
    expect(diary.api.add.mock.calls[0][2]).toHaveProperty("body");
    if (mark) expect(diary.api.add.mock.calls[0][2]).toHaveProperty("private", mark);
    else expect(diary.api.add.mock.calls[0][2]).not.toHaveProperty("private");
  });
});

describe("photos changed in two windows", () => {
  it("says so when a photo no longer fits because the other window filled the entry", async () => {
    const some = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => photo(from + i)).join(",");
    diary.put("rec_1", { date: today, author: "you", photos: some(1, 11) });
    diary.api.upload.mockResolvedValue(photo(99));
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    diary.put("rec_1", { date: today, author: "you", photos: some(1, 12) });
    choose(png());
    await wait(100);
    expect(diary.photos("rec_1")).toEqual(some(1, 12).split(","));
    expect(removals()).toHaveLength(12);
    expect(screen.getByRole("alert")).toHaveTextContent("1 wasn't added");
  });
});

describe("one entry open in two places", () => {
  it("shows in one what is written in the other, and saves neither over the other", async () => {
    diary.put("rec_1", { date: today, author: "you", body: words("Morning") });
    const block = composer();
    render(<><div data-testid="behind"><ComposerBlock ctx={ctx()} block={block} /></div><div data-testid="front"><ComposerBlock ctx={ctx()} block={block} /></div></>);
    const at = (place: string) => within(screen.getByTestId(place)).getByRole("textbox", { name: "Your entry" });
    const typeAt = (place: string, text: string) => { at(place).children[0].textContent = text; fireEvent.input(at(place)); };
    typeAt("front", "Morning and noon");
    expect(at("behind")).toHaveTextContent("Morning and noon");
    typeAt("behind", "Morning and noon and night");
    await wait(1000);
    expect(diary.text("rec_1")).toBe("Morning and noon and night");
    expect(at("front")).toHaveTextContent("Morning and noon and night");
  });
  it("shows what another window wrote once this one has attention again, and saves over none of it", async () => {
    diary.put("rec_1", { date: today, author: "you", body: words("Morning") });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    diary.put("rec_1", { ...diary.records.get("rec_1")!.data, body: words("Morning", "Lunch with Ana") });
    fireEvent.focus(window);
    await wait(10);
    expect(page()).toHaveTextContent("MorningLunch with Ana");
    diary.put("rec_1", { ...diary.records.get("rec_1")!.data, body: words("Morning", "Lunch with Ana", "Back home") });
    type("Early morning");
    await wait(1000);
    expect(diary.text("rec_1")).toBe("Early morning|Lunch with Ana|Back home");
    expect(page()).toHaveTextContent("Early morningLunch with AnaBack home");
  });
});

describe("what is on the page", () => {
  it("doesn't save a page style's questions that Undo brought back", async () => {
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    const style = (name: string) => { fireEvent.click(button(/^Template:/)); fireEvent.click(screen.getByRole("button", { name, hidden: true })); };
    style("Dream log");
    style("Travel day");
    fireEvent.keyDown(page(), { key: "z", ctrlKey: true });
    expect(page()).toHaveTextContent("The dream");
    await wait(1000);
    expect(diary.records.size).toBe(0);
  });
  it("doesn't save a page style's questions for an empty line between them", async () => {
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(button(/^Template:/));
    fireEvent.click(screen.getByRole("button", { name: "Dream log", hidden: true }));
    await wait(10);
    const lines = page().children.length;
    fireEvent(page(), new InputEvent("beforeinput", { inputType: "insertParagraph", bubbles: true, cancelable: true }));
    expect(page().children).toHaveLength(lines + 1);
    await wait(1000);
    expect(diary.records.size).toBe(0);
    page().children[1].textContent = "I could fly";
    fireEvent.input(page());
    await wait(1000);
    expect([...diary.records.keys()].map(diary.text)).toEqual([expect.stringContaining("The dream|I could fly")]);
  });
  it("leaves the caret where it was when the page style is changed", async () => {
    diary.put("rec_1", { date: today, author: "you", body: words("One", "two", "three") });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    act(() => page().focus());
    const line = page().children[0].firstChild!;
    document.getSelection()!.setBaseAndExtent(line, 1, line, 1);
    fireEvent(document, new Event("selectionchange"));
    act(() => button(/^Template:/).focus());
    fireEvent.click(button(/^Template:/));
    fireEvent.click(screen.getByRole("button", { name: "Dream log", hidden: true }));
    await wait(10);
    expect(document.activeElement).toBe(page());
    expect(document.getSelection()!.anchorNode?.textContent).toBe("One");
    expect(document.getSelection()!.anchorOffset).toBe(1);
  });
  it("says so when an input method's words don't fit in what is left of an entry", () => {
    const part = "字".repeat(3900), whole = (last: string) => words(...Array.from({ length: 10 }, () => part), last);
    // Room for three more characters.
    const last = "字".repeat(RICH_LIMITS.total - whole("").length - 3);
    diary.put("rec_1", { date: today, author: "you", body: whole(last) });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    const line = () => page().children[10].firstChild as Text;
    fireEvent.compositionStart(page());
    for (const typed of ["な", "なが", "ながい", "ながいこ", "ながいこと"]) {
      line().data = last + typed;
      fireEvent(page(), new InputEvent("input", { inputType: "insertCompositionText", bubbles: true }));
    }
    fireEvent.compositionEnd(page());
    expect(line().data).toBe(last);
    expect(screen.getByRole("alert")).toHaveTextContent("This entry is full.");
    // What fits puts the message away.
    line().data = last.slice(1);
    fireEvent(page(), new InputEvent("input", { inputType: "deleteContentBackward", bubbles: true }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("opens on a page to write on after today's entry was deleted", async () => {
    diary.put("rec_dropped", { date: today, author: "you", body: words("Not this") });
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(button("More"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete", hidden: true }));
    view.unmount();
    await wait(100);
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    expect(page()).toHaveTextContent("");
    expect(button("Undo")).toBeVisible();
  });
});

describe("where the keyboard goes", () => {
  it("returns to the entry after Done, and to the day after Today", async () => {
    diary.put("rec_1", { date: yesterday, author: "you", body: words("Rain") });
    render(<ComposerBlock ctx={ctx()} block={composer()} />);
    fireEvent.click(button("Previous day"));
    await wait(50);
    fireEvent.click(button("Edit"));
    await wait(50);
    act(() => button("Done").focus());
    fireEvent.click(button("Done"));
    await wait(50);
    expect(document.activeElement).toBe(button("Edit"));
    act(() => button("Today").focus());
    fireEvent.click(button("Today"));
    await wait(50);
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2 }));
  });
  it("goes to the day an entry was moved to, on the page and in a day's sheet", async () => {
    const move = async (to: string) => {
      fireEvent.click(button("More"));
      fireEvent.click(screen.getByRole("menuitem", { name: "Move to another day", hidden: true }));
      fireEvent.change(screen.getByLabelText("Day"), { target: { value: to } });
      fireEvent.click(button("Move"));
      await wait(100);
      act(() => button("Go to that day").focus());
      fireEvent.click(button("Go to that day"));
      await wait(100);
    };
    diary.put("rec_1", { date: today, author: "you", body: words("Moved") });
    const view = render(<ComposerBlock ctx={ctx()} block={composer()} />);
    await move(yesterday);
    expect(screen.getByText("Moved")).toBeVisible();
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2 }));
    view.unmount();
    const Sheet = () => { const { open, dialog } = useDay(ctx(), config(), { address: false }); return <><button type="button" onClick={() => open(yesterday)}>Open</button>{dialog}</>; };
    render(<Sheet />);
    fireEvent.click(button("Open"));
    await wait(100);
    await move(shiftDate(today, -2));
    expect(screen.getByText("Moved")).toBeVisible();
    expect(document.activeElement).toBe(within(screen.getByRole("dialog")).getByRole("heading", { level: 2 }));
  });
  it("leaves the caret alone while the guide's card has the focus", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    try {
      render(<><section role="dialog" aria-label="Guide"><button type="button">Next</button></section></>);
      act(() => button("Next").focus());
      // Focus that came with a mouse press shows no ring.
      const matches = Element.prototype.matches;
      vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, selector: string) { return selector !== ":focus-visible" && matches.call(this, selector); });
      render(<ComposerBlock ctx={ctx()} block={composer()} />);
      await wait(10);
      expect(document.activeElement).toBe(button("Next"));
    } finally { vi.unstubAllGlobals(); }
  });
});

it("keeps the line being written above the page's own toolbar, an input method's words and the arrow keys too", () => {
  const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
  const before = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
  Range.prototype.getClientRects = () => [box(590, 620)] as unknown as DOMRectList;
  const scroller = document.createElement("div");
  scroller.style.overflowY = "auto";
  Object.defineProperties(scroller, { scrollHeight: { value: 2000 }, clientHeight: { value: 640 } });
  scroller.getBoundingClientRect = () => box(0, 640);
  document.body.append(scroller);
  try {
    diary.put("rec_1", { date: today, author: "you", body: words("A long day") });
    render(<ComposerBlock ctx={ctx()} block={composer()} />, { container: scroller });
    const bar = screen.getByRole("toolbar", { name: "Text style" }).parentElement!;
    bar.getBoundingClientRect = () => box(560, 640);
    const follows = (change: () => void) => { scroller.scrollTop = 0; change(); expect(620 - scroller.scrollTop).toBeLessThanOrEqual(560); };
    const line = page().children[0].firstChild as Text;
    const caret = (at: number) => { document.getSelection()!.setBaseAndExtent(line, at, line, at); };
    act(() => page().focus());
    follows(() => { line.data = "A long day "; caret(11); fireEvent(page(), new InputEvent("input", { inputType: "insertText", data: " ", bubbles: true })); });
    follows(() => {
      fireEvent.compositionStart(page());
      line.data = "A long day な";
      caret(12);
      fireEvent(page(), new InputEvent("input", { inputType: "insertCompositionText", bubbles: true }));
    });
    fireEvent.compositionEnd(page());
    follows(() => { fireEvent.keyDown(page(), { key: "ArrowUp" }); caret(2); fireEvent(document, new Event("selectionchange")); });
  } finally {
    if (before) Object.defineProperty(Range.prototype, "getClientRects", before); else delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
    scroller.remove();
  }
});

it("tells someone in a checklist how to tick an item from the keyboard", () => {
  render(<EntryEditor ctx={ctx()} config={config()} draft={newDraft()} />);
  act(() => page().focus());
  expect(screen.queryByText(/ticks this item/)).toBeNull();
  fireEvent.click(button("Checklist"));
  expect(screen.getByText("Ctrl+Enter ticks this item")).toBeVisible();
});
