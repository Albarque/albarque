import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { copyFor } from "./copy";
import { EntryDraft } from "./journal/drafts";
import { journalApi } from "./journal/journal-client";
import { lockApi, LockScreen, LockSettingsBlock, useLockKeeper } from "./Lock";

const copy = copyFor("en");
let id = "";
let run = 0;
const actions: string[] = [];
let reply: (body: { action: string }) => { status?: number; body: unknown };
const draftOf = () => new EntryDraft({ extensionId: id, collection: "entries", dateField: "date", fields: diaryExtension.calendarLayer!.fields, date: "2026-12-30" },
  { id: "rec_1", data: {}, updatedAt: "2026-12-30T10:00:00Z" });
const words = JSON.stringify({ v: 1, blocks: [{ t: "p", text: "Last words" }] });

beforeEach(() => {
  id = `lock-${++run}`;
  actions.length = 0;
  reply = () => ({ body: { enabled: true, unlocked: true, minutes: 15 } });
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    const sent = JSON.parse(String(init?.body ?? "{}")) as { action: string };
    actions.push(sent.action);
    const { status = 200, body } = reply(sent);
    return new Response(JSON.stringify(body), { status });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("saves the last words before it locks", async () => {
  vi.spyOn(journalApi, "update").mockImplementation(async (_e, _c, recordId, data) => { actions.push("save"); return { id: recordId, collection: "entries", data, source: null, createdAt: "", updatedAt: "" }; });
  draftOf().write({ body: words }, "soon");
  await lockApi.lock(id);
  expect(actions).toEqual(["save", "lock"]);
});

it("saves after the PIN what a locked diary refused, and nothing after a wrong one", async () => {
  const update = vi.spyOn(journalApi, "update").mockRejectedValueOnce(Object.assign(new Error("locked"), { status: 423 }))
    .mockImplementation(async (_e, _c, recordId, data) => ({ id: recordId, collection: "entries", data, source: null, createdAt: "", updatedAt: "" }));
  const draft = draftOf();
  draft.write({ body: words });
  await waitFor(() => expect(draft.getState().status).toBe("locked"));
  const opened = vi.fn();
  render(<LockScreen extensionId={id} name="Diary" copy={copy} onUnlocked={opened} />);
  reply = () => ({ status: 403, body: { error: "wrong" } });
  fireEvent.change(screen.getByLabelText("Enter your PIN"), { target: { value: "1111" } });
  fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("That's not right");
  expect(update).toHaveBeenCalledOnce();
  reply = () => ({ body: { enabled: true, unlocked: true, minutes: 15 } });
  fireEvent.change(screen.getByLabelText("Enter your PIN"), { target: { value: "4711" } });
  fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
  await waitFor(() => expect(opened).toHaveBeenCalled());
  await waitFor(() => expect(draft.getState().status).toBe("saved"));
});

it("shows a lock time only once it is kept", async () => {
  render(<LockSettingsBlock ctx={{ manifest: { id }, copy, reload: vi.fn() }} block={{ type: "lockSettings", label: "Lock", enabled: true, minutes: 15 }} />);
  reply = () => ({ status: 500, body: {} });
  fireEvent.click(screen.getByRole("radio", { name: "5 min" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
  expect(screen.getByRole("radio", { name: "15 min" })).toBeChecked();
  reply = () => ({ body: { enabled: true, unlocked: true, minutes: 5 } });
  fireEvent.click(screen.getByRole("radio", { name: "5 min" }));
  await waitFor(() => expect(screen.getByRole("radio", { name: "5 min" })).toBeChecked());
});

it.each([1, 5, 15, 60])("stays open while someone is writing, and closes after %i min without activity", async (minutes) => {
  vi.useFakeTimers();
  try {
    // The server's rule: each touch in time keeps it open for that long again.
    let until = Date.now() + minutes * 60_000;
    reply = ({ action }) => {
      const unlocked = Date.now() < until;
      if (action === "touch" && unlocked) until = Date.now() + minutes * 60_000;
      return { body: { enabled: true, unlocked, minutes } };
    };
    const onLocked = vi.fn();
    renderHook(() => useLockKeeper(id, true, onLocked));
    for (let spent = 0; spent < (minutes * 2 + 1) * 60_000; spent += 400) {
      fireEvent.keyDown(window, { key: "a" });
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(onLocked).not.toHaveBeenCalled();
    // At the latest when the page next asks.
    await vi.advanceTimersByTimeAsync(minutes * 60_000 + 31_000);
    expect(onLocked).toHaveBeenCalled();
    // Writing doesn't ask the server at every key.
    expect(actions.filter((action) => action === "touch").length).toBeLessThan((minutes * 2 + 1) * 12);
  } finally { vi.useRealTimers(); }
});
