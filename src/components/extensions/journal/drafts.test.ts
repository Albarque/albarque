import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { draftFor, draftsMissingFrom, EntryDraft, clearKept, resumeDrafts, settleDrafts, type DraftTarget } from "./drafts";
import { fakeDiary, words, type FakeDiary } from "./diary-test-support";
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
  it("leaves the photos behind that went with an entry deleted elsewhere, and keeps those added since", async () => {
    const p = (...n: number[]) => n.map((x) => `m_${String(x).padStart(24, "0")}.png`).join(",") || null;
    const gone = [p(1)!, p(2)!];
    vi.spyOn(journalApi, "update").mockRejectedValue(failure(404, "not_found"));
    // A photo whose entry was deleted is never taken again.
    const add = vi.spyOn(journalApi, "add").mockImplementation(async (_e, _c, data) => {
      if (gone.some((photo) => String(data.photos ?? "").includes(photo))) throw failure(503, "unavailable");
      return stored("rec_2", data);
    });
    const draft = new EntryDraft(target(), stored("rec_1", { photos: p(1, 2), layout: "pair" }));
    draft.write({ body: body("Still here") });
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState()).toMatchObject({ status: "saved", id: "rec_2", data: { body: body("Still here"), photos: null, layout: null } });
    expect(add).toHaveBeenCalledOnce();
    const other = new EntryDraft(target(), stored("rec_3", { photos: p(1, 2), layout: "pair" }));
    other.removePhoto(p(1)!);
    other.addPhotos([p(3)!, p(4)!]);
    await vi.advanceTimersByTimeAsync(0);
    expect(other.getState()).toMatchObject({ status: "saved", aside: null, data: { photos: p(3, 4), layout: "pair" } });
    // Nothing of the page is left when all that was on it went with the entry.
    const last = new EntryDraft(target(), stored("rec_4", { photos: p(1) }));
    last.write({ template: "dreams" });
    await vi.advanceTimersByTimeAsync(0);
    expect(last.getState()).toMatchObject({ status: "clean", id: null });
    expect(last.blank).toBe(true);
    expect(add).toHaveBeenCalledTimes(2);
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
    expect(update.mock.calls.filter((c) => c[0] === id).map((c) => c.slice(2))).toEqual([["rec_1", { body: body("One two") }, { keepalive: true, was: { body: body("One") } }]]);
    draft.forget();
  });
});

describe("an entry written in two windows", () => {
  const body = words;
  const open = (diary: FakeDiary) => {
    const draft = draftFor(target(), diary.records.get("rec_two")!);
    return { draft, close: draft.hold() };
  };
  it("keeps the words of both, and shows them here", async () => {
    const diary = fakeDiary();
    diary.put("rec_two", { date: "2026-12-30", body: body("Morning") });
    const { draft, close } = open(diary);
    diary.put("rec_two", { ...diary.records.get("rec_two")!.data, body: body("Morning", "Lunch with Ana") });
    const me = {};
    draft.write({ body: body("Morning", "Back home") }, "soon", me);
    const { turn } = draft.getState().words;
    await vi.advanceTimersByTimeAsync(600);
    expect(diary.text("rec_two")).toBe("Morning|Lunch with Ana|Back home");
    expect(draft.getState()).toMatchObject({ status: "saved", data: { body: body("Morning", "Lunch with Ana", "Back home") }, words: { turn: turn + 1, by: null } });
    // Nothing more comes onto the page while nobody else writes.
    draft.write({ body: body("Morning", "Lunch with Ana", "Back home late") }, "soon", me);
    await vi.advanceTimersByTimeAsync(600);
    expect(diary.text("rec_two")).toBe("Morning|Lunch with Ana|Back home late");
    expect(draft.getState().words).toEqual({ turn: turn + 2, by: me });
    close();
  });
  it("keeps them when more is written here while that is being saved", async () => {
    const diary = fakeDiary();
    diary.put("rec_two", { date: "2026-12-30", body: body("Morning") });
    const { draft, close } = open(diary);
    diary.put("rec_two", { ...diary.records.get("rec_two")!.data, body: body("Morning", "Lunch with Ana") });
    draft.write({ mood: "good" });
    draft.write({ body: body("Morning", "Back") }, "soon");
    await vi.advanceTimersByTimeAsync(600);
    expect(diary.text("rec_two")).toBe("Morning|Lunch with Ana|Back");
    let answer = () => {};
    diary.put("rec_two", { ...diary.records.get("rec_two")!.data, body: body("Morning", "Lunch with Ana", "Tea", "Back") });
    const save = diary.api.update.getMockImplementation()!;
    diary.api.update.mockImplementationOnce(async (...sent) => { const record = await save(...sent); await new Promise<void>((resolve) => { answer = resolve; }); return record; });
    draft.write({ body: body("Morning", "Lunch with Ana", "Back home") }, "soon");
    await vi.advanceTimersByTimeAsync(600);
    draft.write({ body: body("Morning", "Lunch with Ana", "Back home", "Bed") }, "soon");
    answer();
    await vi.advanceTimersByTimeAsync(600);
    expect(diary.text("rec_two")).toBe("Morning|Lunch with Ana|Tea|Back home|Bed");
    expect(draft.getState().data.body).toBe(diary.records.get("rec_two")!.data.body);
    close();
  });
  it("sends what the last words were made from as the page closes", async () => {
    const diary = fakeDiary();
    diary.put("rec_two", { date: "2026-12-30", body: body("Morning") });
    const { draft, close } = open(diary);
    diary.put("rec_two", { ...diary.records.get("rec_two")!.data, body: body("Morning", "Lunch with Ana") });
    draft.write({ body: body("Morning", "Back home") }, "soon");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(diary.text("rec_two")).toBe("Morning|Lunch with Ana|Back home");
    await vi.advanceTimersByTimeAsync(600);
    expect(diary.text("rec_two")).toBe("Morning|Lunch with Ana|Back home");
    close();
  });
  it("reads the open entry again when someone comes back to the window, unless something here isn't saved", async () => {
    const diary = fakeDiary();
    diary.put("rec_two", { date: "2026-12-30", body: body("Morning") });
    const { draft, close } = open(diary);
    const { turn } = draft.getState().words;
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(diary.api.day).toHaveBeenCalledWith(id, "entries", "2026-12-30");
    expect(draft.getState().words.turn).toBe(turn);
    diary.put("rec_two", { ...diary.records.get("rec_two")!.data, body: body("Morning", "Lunch with Ana"), mood: "good" });
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState()).toMatchObject({ data: { body: body("Morning", "Lunch with Ana"), mood: "good" }, words: { turn: turn + 1, by: null } });
    // A mood chosen in the other window leaves the words, and the caret in them, alone.
    diary.put("rec_two", { ...diary.records.get("rec_two")!.data, mood: "bad" });
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState()).toMatchObject({ data: { mood: "bad" }, words: { turn: turn + 1 } });
    diary.put("rec_two", { ...diary.records.get("rec_two")!.data, body: body("Morning", "Lunch with Ana", "Tea") });
    draft.write({ body: body("Morning", "Lunch with Ana", "Typing") }, "soon");
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState().data.body).toBe(body("Morning", "Lunch with Ana", "Typing"));
    await vi.advanceTimersByTimeAsync(600);
    expect(diary.text("rec_two")).toBe("Morning|Lunch with Ana|Tea|Typing");
    close();
    // Nobody is writing any more, so the lists read it.
    diary.api.day.mockClear();
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event("focus"));
    expect(diary.api.day).not.toHaveBeenCalled();
  });
  it("doesn't delete an emptied entry that the other window wrote in", async () => {
    const diary = fakeDiary();
    diary.put("rec_two", { date: "2026-12-30", body: body("Morning") });
    const { draft, close } = open(diary);
    diary.put("rec_two", { ...diary.records.get("rec_two")!.data, body: body("Morning", "Lunch with Ana") });
    draft.write({ body: null }, "soon");
    close();
    await vi.advanceTimersByTimeAsync(1000);
    expect(diary.text("rec_two")).toBe("Lunch with Ana");
    expect(diary.api.remove).not.toHaveBeenCalled();
  });
});

describe("a save whose answer was lost", () => {
  const body = words;
  /** The diary keeps the next change, but the page never hears so. */
  const lose = (api: { getMockImplementation: () => unknown; mockImplementationOnce: (f: never) => unknown }) => {
    const save = api.getMockImplementation() as (...sent: unknown[]) => Promise<unknown>;
    api.mockImplementationOnce((async (...sent: unknown[]) => { await save(...sent); throw new TypeError("Failed to fetch"); }) as never);
  };
  it("takes back a change that the diary may have", async () => {
    const diary = fakeDiary();
    diary.put("rec_two", { date: "2026-12-30", body: body("Morning") });
    const draft = draftFor(target(), diary.records.get("rec_two")!), close = draft.hold();
    lose(diary.api.update);
    draft.write({ mood: "bad" });
    await vi.advanceTimersByTimeAsync(0);
    expect(draft.getState().status).toBe("failed");
    expect(diary.records.get("rec_two")!.data.mood).toBe("bad");
    draft.write({ mood: null });
    await vi.advanceTimersByTimeAsync(3000);
    expect(diary.records.get("rec_two")!.data.mood).toBeNull();
    expect(draft.getState()).toMatchObject({ status: "saved", data: { mood: null } });
    // The same as the page closes before it was sent again.
    lose(diary.api.update);
    draft.write({ mood: "bad" });
    await vi.advanceTimersByTimeAsync(0);
    diary.api.update.mockClear();
    draft.write({ mood: null }, "soon");
    window.dispatchEvent(new Event("pagehide"));
    await vi.advanceTimersByTimeAsync(0);
    expect(diary.api.update.mock.calls.find((c) => c[0] === id)![3]).toMatchObject({ mood: null });
    expect(diary.records.get("rec_two")!.data.mood).toBeNull();
    close();
  });
  it("doesn't put a corrected word in twice", async () => {
    const diary = fakeDiary();
    diary.put("rec_two", { date: "2026-12-30", body: body("Morning") });
    const draft = draftFor(target(), diary.records.get("rec_two")!), close = draft.hold();
    lose(diary.api.update);
    draft.write({ body: body("Morning", "Lnuch") }, "soon");
    await vi.advanceTimersByTimeAsync(600);
    draft.write({ body: body("Morning", "Lunch") }, "soon");
    await vi.advanceTimersByTimeAsync(3000);
    expect(diary.text("rec_two")).toBe("Morning|Lunch");
    expect(draft.getState().status).toBe("saved");
    close();
  });
  it("deletes a new page that was emptied after it may have been saved", async () => {
    const diary = fakeDiary();
    for (const left of [true, false]) {
      const draft = new EntryDraft(target(), null), close = draft.hold();
      lose(diary.api.add);
      draft.write({ body: body("Hello") });
      await vi.advanceTimersByTimeAsync(0);
      expect(diary.records.size).toBe(1);
      draft.write({ body: null });
      if (left) close();
      await vi.advanceTimersByTimeAsync(3000);
      if (!left) close();
      await vi.advanceTimersByTimeAsync(3000);
      expect(diary.records.size).toBe(0);
      expect(draft.getState().status).toBe("clean");
      expect(draft.unsaved).toBe(false);
    }
  });
  it("keeps what another window wrote in a new entry meanwhile", async () => {
    const diary = fakeDiary(), draft = new EntryDraft(target(), null), close = draft.hold();
    lose(diary.api.add);
    draft.write({ body: body("Morning") });
    await vi.advanceTimersByTimeAsync(0);
    const [made] = diary.records.values();
    diary.put(made.id, { ...made.data, body: body("Morning", "Lunch with Ana") });
    draft.write({ body: body("Morning", "Back home") });
    await vi.advanceTimersByTimeAsync(3000);
    expect(diary.records.size).toBe(1);
    expect(diary.text(made.id)).toBe("Morning|Lunch with Ana|Back home");
    close();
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
  it.each(["blur", "hidden"])("deletes soon after the window is left, and keeps Undo through a glance elsewhere (%s)", async (how) => {
    const remove = vi.spyOn(journalApi, "remove").mockResolvedValue({ ok: true });
    let here = true;
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => (here || how === "blur" ? "visible" : "hidden"));
    vi.spyOn(document, "hasFocus").mockImplementation(() => here);
    const look = (at: boolean) => { here = at; if (how === "hidden") document.dispatchEvent(new Event("visibilitychange")); else window.dispatchEvent(new Event(at ? "focus" : "blur")); };
    removeEntry(entry("rec_e"));
    look(false);
    await vi.advanceTimersByTimeAsync(500);
    look(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(remove).not.toHaveBeenCalled();
    look(false);
    await vi.advanceTimersByTimeAsync(2100);
    expect(remove).toHaveBeenCalledExactlyOnceWith(id, "entries", "rec_e", false, { keepalive: true });
    look(true);
    await vi.advanceTimersByTimeAsync(UNDO_TIME);
    expect(remove).toHaveBeenCalledOnce();
  });
  it("leaves Undo alone when the keyboard goes to a frame on the page", async () => {
    const remove = vi.spyOn(journalApi, "remove").mockResolvedValue({ ok: true });
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    removeEntry(entry("rec_g"));
    window.dispatchEvent(new Event("blur"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(remove).not.toHaveBeenCalled();
    undoRemoval("rec_g");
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
