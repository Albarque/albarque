import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { draftFor, draftsMissingFrom, EntryDraft, clearKept, resumeDrafts, settleDrafts, type DraftTarget } from "./drafts";
import { journalApi } from "./journal-client";
import { commitRemovals, removeEntry, undoRemoval, UNDO_TIME, useRemovals } from "./removals";

const fields = diaryExtension.calendarLayer!.fields;
const body = (text: string) => JSON.stringify({ v: 1, blocks: [{ t: "p", text }] });
const failure = (status: number, error = "") => Object.assign(new Error(error), { status, body: { error } });
// Each test uses its own extension id, because drafts are shared by the whole page.
let id = "";
let run = 0;
const target = (date = "2026-12-30"): DraftTarget => ({ extensionId: id, collection: "entries", dateField: "date", fields, date });
const stored = (recordId: string, data: Record<string, unknown>, updatedAt = "2026-12-30T10:00:00Z") => ({ id: recordId, collection: "entries", data: data as never, source: null, createdAt: updatedAt, updatedAt });

beforeEach(() => { vi.useFakeTimers(); id = `diary-${++run}`; });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("saving diary entries", () => {
  it("creates an entry once, after a pause, then sends only what changed", async () => {
    const add = vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => stored("rec_1", data));
    const update = vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    const draft = new EntryDraft(target(), null, { author: "you" });
    draft.write({ body: body("Hel") }, "soon");
    await vi.advanceTimersByTimeAsync(300);
    draft.write({ body: body("Hello") }, "soon");
    expect(add).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(add).toHaveBeenCalledOnce();
    expect(add.mock.calls[0][2]).toEqual({ author: "you", body: body("Hello"), date: "2026-12-30" });
    draft.write({ mood: "good" });
    await vi.advanceTimersByTimeAsync(0);
    expect(update.mock.calls.map((c) => c.slice(2, 4))).toEqual([["rec_1", { mood: "good" }]]);
    expect(draft.getState()).toMatchObject({ status: "saved", id: "rec_1", data: { author: "you", body: body("Hello"), mood: "good" } });
  });
  it("leaves a photo another window added alone when more is written during a save", async () => {
    const answers: ((record: ReturnType<typeof stored>) => void)[] = [];
    const update = vi.spyOn(journalApi, "update").mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    const photos = (n: number) => `m_${String(n).padStart(24, "0")}.png`;
    const draft = new EntryDraft(target(), stored("rec_1", { body: body("One"), photos: photos(1), mood: null }));
    draft.write({ body: body("One two") });
    await vi.advanceTimersByTimeAsync(0);
    draft.write({ body: body("One two three") });
    // Meanwhile the other window had added a photo and chosen a mood.
    answers[0](stored("rec_1", { body: body("One two"), photos: `${photos(1)},${photos(2)}`, mood: "good" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(update.mock.calls.map((c) => c[3])).toEqual([{ body: body("One two") }, { body: body("One two three") }]);
    expect(draft.data).toMatchObject({ body: body("One two three"), photos: `${photos(1)},${photos(2)}`, mood: "good" });
    answers[1](stored("rec_1", { body: body("One two three"), photos: `${photos(1)},${photos(2)}`, mood: "good" }));
    await vi.advanceTimersByTimeAsync(0);
    // Words another window wrote come onto the page when something else is saved here.
    const { turn } = draft.getState().words;
    draft.write({ mood: "great" });
    await vi.advanceTimersByTimeAsync(0);
    answers[2](stored("rec_1", { body: body("Theirs"), mood: "great" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState().words).toEqual({ turn: turn + 1, by: null });
    expect(draft.getState().data.body).toBe(body("Theirs"));
  });
  it("keeps the photos both windows changed, also those changed here during a save", async () => {
    const p = (...n: number[]) => n.map((x) => `m_${String(x).padStart(24, "0")}.png`).join(",") || null;
    const answers: ((record: ReturnType<typeof stored>) => void)[] = [];
    const update = vi.spyOn(journalApi, "update").mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
    const draft = new EntryDraft(target(), stored("rec_1", { photos: p(1, 2) }));
    draft.addPhotos([p(3)!]);
    await vi.advanceTimersByTimeAsync(0);
    draft.addPhotos([p(4)!]);
    // The other window had taken off 1 and added 5.
    answers[0](stored("rec_1", { photos: p(2, 5, 3) }));
    await vi.advanceTimersByTimeAsync(0);
    expect(update.mock.calls.map((c) => [c[3].photos, c[4]?.was])).toEqual([[p(1, 2, 3), { photos: p(1, 2) }], [p(2, 5, 3, 4), { photos: p(2, 5, 3) }]]);
    answers[1](stored("rec_1", { photos: p(2, 5, 3, 4) }));
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.data.photos).toBe(p(2, 5, 3, 4));
    // Each window took off one of the last two: the diary has none left and doesn't mention the field.
    draft.removePhoto(p(5)!);
    draft.settlePhoto();
    await vi.advanceTimersByTimeAsync(0);
    answers[2](stored("rec_1", {}));
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.data.photos).toBeNull();
  });
  it("doesn't make an entry of a page nobody wrote on", async () => {
    const add = vi.spyOn(journalApi, "add");
    const draft = new EntryDraft(target(), null, { author: "you", private: true });
    draft.write({ template: "dreams", body: null });
    await vi.advanceTimersByTimeAsync(5000);
    expect(add).not.toHaveBeenCalled();
    expect(draft.unsaved).toBe(false);
  });
  it("saves while someone types without stopping", async () => {
    const add = vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => stored("rec_1", data));
    const draft = new EntryDraft(target(), null);
    for (let i = 0; i < 12; i++) { draft.write({ body: body("a".repeat(i + 1)) }, "soon"); await vi.advanceTimersByTimeAsync(300); }
    expect(add).toHaveBeenCalled();
    vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    await draft.flush();
  });
  it("keeps trying after a failure, with the same key so a lost reply can't make two entries", async () => {
    const add = vi.spyOn(journalApi, "add").mockRejectedValueOnce(new TypeError("offline")).mockImplementation(async (_e, _c, data) => stored("rec_1", data));
    const draft = new EntryDraft(target(), null);
    draft.write({ body: body("Offline") });
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState().status).toBe("failed");
    expect(draft.unsaved).toBe(true);
    await vi.advanceTimersByTimeAsync(2500);
    expect(draft.getState().status).toBe("saved");
    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[0][3]?.key).toBeTruthy();
    expect(add.mock.calls[1][3]?.key).toBe(add.mock.calls[0][3]?.key);
  });
  it("keeps words written while a save was on its way", async () => {
    let finish = () => {};
    const update = vi.spyOn(journalApi, "update").mockImplementationOnce((_e, _c, recordId, data) => new Promise((resolve) => { finish = () => resolve(stored(recordId, data)); }))
      .mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    const draft = new EntryDraft(target(), stored("rec_1", { body: body("One") }));
    draft.write({ body: body("One two") });
    await vi.advanceTimersByTimeAsync(0);
    draft.write({ body: body("One two three") });
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(update.mock.calls.map((c) => c[3].body)).toEqual([body("One two"), body("One two three")]);
    expect(draft.data.body).toBe(body("One two three"));
  });
  it("waits behind a lock and saves after it opens", async () => {
    const update = vi.spyOn(journalApi, "update").mockRejectedValueOnce(failure(423, "locked")).mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    const draft = new EntryDraft(target(), stored("rec_1", { body: body("One") }));
    draft.write({ body: body("One and more") });
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState().status).toBe("locked");
    clearKept(id);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(update).toHaveBeenCalledOnce();
    // The page loaded after the unlock still shows the old words; the unsaved ones win.
    expect(draftFor(target(), stored("rec_1", { body: body("One") })).data.body).toBe(body("One and more"));
    resumeDrafts(id);
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState().status).toBe("saved");
  });
  it("doesn't keep sending what the diary refuses", async () => {
    const update = vi.spyOn(journalApi, "update").mockRejectedValue(failure(400, "invalid"));
    const draft = new EntryDraft(target(), stored("rec_1", {}));
    draft.write({ body: body("Too long") });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(draft.getState().status).toBe("refused");
    expect(update).toHaveBeenCalledOnce();
  });
  it("stops saying that it saves once a new page is empty again", async () => {
    const add = vi.spyOn(journalApi, "add").mockRejectedValue(failure(500));
    const draft = new EntryDraft(target(), null);
    draft.write({ body: body("H") }, "soon");
    expect(draft.getState().status).toBe("waiting");
    draft.write({ body: null }, "soon");
    expect(draft.getState().status).toBe("clean");
    // The same after a save that failed.
    draft.write({ body: body("H") });
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState().status).toBe("failed");
    draft.write({ body: null });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(draft.getState().status).toBe("clean");
    expect(add).toHaveBeenCalledOnce();
  });
  it("doesn't say an empty new page is still being tried when a save fails after it was emptied", async () => {
    let fail = (_: Error) => {};
    vi.spyOn(journalApi, "add").mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    const draft = new EntryDraft(target(), null);
    draft.write({ body: body("H") });
    await vi.advanceTimersByTimeAsync(0);
    draft.write({ body: null });
    fail(failure(500));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(draft.getState().status).toBe("clean");
    expect(journalApi.add).toHaveBeenCalledOnce();
  });
  it("saves a photo that Undo brought back to a page that couldn't be saved", async () => {
    const photo = `m_${"1".padStart(24, "0")}.png`;
    const add = vi.spyOn(journalApi, "add").mockRejectedValueOnce(failure(500)).mockImplementation(async (_e, _c, data) => stored("rec_1", data));
    const draft = new EntryDraft(target(), null);
    draft.addPhotos([photo]);
    await vi.advanceTimersByTimeAsync(0);
    draft.removePhoto(photo);
    // A mood chosen and taken back leaves the page empty.
    draft.write({ mood: "good" }, "soon");
    draft.write({ mood: null }, "soon");
    expect(draft.getState().status).toBe("clean");
    draft.returnPhoto();
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState()).toMatchObject({ status: "saved", id: "rec_1" });
    expect(add.mock.lastCall![2]).toMatchObject({ photos: photo });
  });
  it("follows an entry another window moved to another day", async () => {
    // The answer to a save here already has the other window's day, and the lists after it are of that same version.
    vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => stored(recordId, { ...data, date: "2026-12-31" }, "2026-12-30T10:05:00Z"));
    const draft = draftFor(target(), stored("rec_1", { body: body("Moved"), date: "2026-12-30" }));
    draft.write({ mood: "good" });
    await vi.advanceTimersByTimeAsync(0);
    const listed = draftFor(target("2026-12-31"), stored("rec_1", { body: body("Moved"), mood: "good", date: "2026-12-31" }, "2026-12-30T10:05:00Z"));
    expect(listed).toBe(draft);
    expect(draft.target.date).toBe("2026-12-31");
    // A list read before that save says nothing about it.
    draftFor(target(), stored("rec_1", { body: body("Moved"), date: "2026-12-30" }, "2026-12-30T10:04:00Z"));
    expect(draft.target.date).toBe("2026-12-31");
  });
  it("makes a page the person's own once they start it again", async () => {
    vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    vi.spyOn(journalApi, "remove").mockResolvedValue({ ok: true });
    const add = vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => stored("rec_2", data));
    const draft = new EntryDraft(target(), stored("rec_1", { body: body("Written by Alba"), author: "alba", status: "draft" }));
    const release = draft.hold();
    draft.write({ body: null });
    await vi.advanceTimersByTimeAsync(1000);
    release();
    await vi.advanceTimersByTimeAsync(100);
    draft.write({ body: body("Mine") });
    await vi.advanceTimersByTimeAsync(0);
    expect(add.mock.calls[0][2]).toMatchObject({ body: body("Mine"), author: "you" });
    expect(add.mock.calls[0][2].status ?? null).toBeNull();
  });
  it("keeps the words as a new entry when the old one was deleted elsewhere", async () => {
    vi.spyOn(journalApi, "update").mockRejectedValue(failure(404, "not_found"));
    const add = vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => stored("rec_2", data));
    const draft = new EntryDraft(target(), stored("rec_1", { mood: "good" }));
    draft.write({ body: body("Still here") });
    await vi.advanceTimersByTimeAsync(0);
    expect(add.mock.calls[0][2]).toMatchObject({ mood: "good", body: body("Still here") });
    expect(draft.entryId).toBe("rec_2");
  });
  it("prefers what this page just saved to an older list, and a newer list to that", async () => {
    vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => stored("rec_1", data, "2026-12-30T10:05:00Z"));
    const draft = new EntryDraft(target(), null);
    draft.write({ body: body("New words") });
    await vi.advanceTimersByTimeAsync(0);
    expect(draftFor(target(), stored("rec_1", { body: body("Old") }, "2026-12-30T10:00:00Z")).data.body).toBe(body("New words"));
    expect(draftFor(target(), stored("rec_1", { body: body("Newer") }, "2026-12-30T11:00:00Z")).data.body).toBe(body("Newer"));
    expect(draftsMissingFrom(target(), new Set()).map((d) => d.entryId)).toEqual(["rec_1"]);
    expect(draftsMissingFrom(target(), new Set(["rec_1"]))).toEqual([]);
    clearKept(id);
    expect(draftsMissingFrom(target(), new Set())).toEqual([]);
  });
  it("deletes an entry emptied of everything once nobody is writing in it", async () => {
    vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    const remove = vi.spyOn(journalApi, "remove").mockResolvedValue({ ok: true });
    const draft = new EntryDraft(target(), stored("rec_1", { body: body("Words"), author: "you" }));
    const release = draft.hold();
    draft.write({ body: null });
    await vi.advanceTimersByTimeAsync(1000);
    expect(remove).not.toHaveBeenCalled();
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(remove).toHaveBeenCalledWith(id, "entries", "rec_1");
  });
  it("saves at once when the window loses attention, and before a lock", async () => {
    const add = vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => stored("rec_1", data));
    const update = vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    const draft = new EntryDraft(target(), null);
    draft.write({ body: body("Last") }, "soon");
    window.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(0);
    expect(add).toHaveBeenCalledOnce();
    draft.write({ body: body("Last words") }, "soon");
    await settleDrafts(id);
    expect(update.mock.calls.map((c) => c.slice(0, 4))).toEqual([[id, "entries", "rec_1", { body: body("Last words") }]]);
    expect(draft.unsaved).toBe(false);
  });
  it("sends the last words with a request that outlives the page", async () => {
    const add = vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => stored("rec_1", data));
    const draft = new EntryDraft(target(), null);
    draft.write({ body: body("Closing") }, "soon");
    window.dispatchEvent(new Event("pagehide"));
    expect(add.mock.calls[0][3]).toMatchObject({ keepalive: true });
    draft.forget();
  });
  it("sends only what changed as the page closes, so another window's photos stay", async () => {
    const update = vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    const draft = new EntryDraft(target(), stored("rec_1", { author: "you", body: body("One"), mood: "good", photos: "m_000000000000000000000001.png" }));
    draft.write({ body: body("One two") }, "soon");
    window.dispatchEvent(new Event("pagehide"));
    expect(update.mock.calls.filter((c) => c[0] === id).map((c) => c.slice(2))).toEqual([["rec_1", { body: body("One two") }, { keepalive: true }]]);
    draft.forget();
  });
});

describe("deleting diary entries", () => {
  const entry = (recordId: string) => ({ extensionId: id, collection: "entries", id: recordId, date: "2026-12-30", forget: false });
  it("deletes only after the time to undo", async () => {
    const remove = vi.spyOn(journalApi, "remove").mockResolvedValue({ ok: true });
    removeEntry(entry("rec_a"));
    await vi.advanceTimersByTimeAsync(UNDO_TIME - 100);
    undoRemoval("rec_a");
    await vi.advanceTimersByTimeAsync(UNDO_TIME);
    expect(remove).not.toHaveBeenCalled();
    removeEntry({ ...entry("rec_a"), forget: true });
    await vi.advanceTimersByTimeAsync(UNDO_TIME);
    expect(remove).toHaveBeenCalledWith(id, "entries", "rec_a", true, { keepalive: false });
  });
  it("keeps a failed deletion in sight, to try again or to keep the entry", async () => {
    const remove = vi.spyOn(journalApi, "remove").mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue({ ok: true });
    const { result } = renderHook(() => useRemovals());
    act(() => removeEntry(entry("rec_f")));
    expect(result.current.hidden.has("rec_f")).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(UNDO_TIME));
    expect(result.current.waiting.find((r) => r.id === "rec_f")?.failed).toBe(true);
    act(() => removeEntry(entry("rec_f")));
    await act(() => vi.advanceTimersByTimeAsync(UNDO_TIME));
    expect(remove).toHaveBeenCalledTimes(2);
    expect(result.current.waiting.some((r) => r.id === "rec_f")).toBe(false);
  });
  it("sends no words of an entry on its way out, and saves them after Undo", async () => {
    const update = vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => stored(recordId, data));
    const draft = new EntryDraft(target(), stored("rec_b", { body: body("One") }));
    draft.write({ body: body("One two") }, "soon");
    removeEntry(entry("rec_b"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(update).not.toHaveBeenCalled();
    undoRemoval("rec_b");
    await vi.advanceTimersByTimeAsync(0);
    expect(update).toHaveBeenCalledOnce();
  });
  it("deletes at once before a lock and when the page closes", async () => {
    const remove = vi.spyOn(journalApi, "remove").mockResolvedValue({ ok: true });
    removeEntry(entry("rec_c"));
    await commitRemovals(id);
    expect(remove).toHaveBeenCalledOnce();
    removeEntry(entry("rec_d"));
    window.dispatchEvent(new Event("pagehide"));
    expect(remove).toHaveBeenLastCalledWith(id, "entries", "rec_d", false, { keepalive: true });
    await vi.advanceTimersByTimeAsync(0);
  });
});
