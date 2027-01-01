"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { RecordData } from "@/lib/extensions/records";
import type { Row } from "@/lib/extensions/nutrition/model";
import type { Copy } from "../copy";
import { announceExtensionsChanged, extensionsApi } from "../extensions-client";
/** Where on the page a result belongs, so it is said next to what the person just did. */
export type Place = "log" | "meals" | "water" | "exercise" | "weight" | "profile" | "foods" | "saved" | "measures" | `measure:${string}`;
/** The last change that worked. `from` is what had the keyboard when it began, when the keyboard should move to the message. */
export type Done = { n: number; place: Place; scope: string; text: string; undo?: (pressedIn?: string) => void; from?: Element | null; pressedIn?: string };
/**
 * A change that didn't save. It stays, on every day and tab, until another try works or it is dismissed.
 * `fields` are the values it was for, as `record.field`: a newer change to one of them takes its place.
 */
export type Failure = { fields?: string[]; id: string; key: string; place: Place; scope: string; text: string; again?: (pressedIn?: string) => void; form?: string };
/**
 * Records of one collection, saved together. `sent` is what the first try sent, which may have arrived
 * even when its answer didn't. `saved` is what the server answered.
 */
type Part = { collection: string; items: RecordData[]; one?: boolean; batch: string; more?: string; sent?: RecordData[]; saved?: Row[] };
type Wanted = Pick<Part, "collection" | "items" | "one">;
type State = { done: Done | null; failures: Failure[]; pending: string[]; fresh: string[]; typing: number };
type Say = { what: string; form?: string; done?: () => boolean | void; on?: string; follow?: boolean };
type AddOptions = Say & {
  /** What is being added: while it is being saved, and for a moment after, the same key adds nothing. */
  key?: string;
  /** Records of another collection that belong with these, saved and undone with them. */
  also?: { collection: string; items: RecordData[] };
  undo?: boolean;
};
const NOTHING: State = { done: null, failures: [], pending: [], fresh: [], typing: 0 };
/** Long enough to swallow the second half of a double click, short enough not to be noticed. */
const HOLD_MS = 500;
/** A batch id, or another name nothing else has. `randomUUID` needs a secure page, which a phone on the home network doesn't have. */
export function newBatch() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}
const restart = (part: Part) => { part.saved = part.sent = part.more = undefined; part.batch = newBatch(); };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/**
 * What the Nutrition screens are saving. The page holds it above the screens, so a save that fails after
 * someone has gone to another day or tab is still reported.
 */
export function createSaves() {
  let state = NOTHING, count = 0;
  const listeners = new Set<() => void>();
  const running = new Set<string>();
  const drafts = new Map<string, Part[]>();
  const set = (patch: Partial<State>) => { state = { ...state, ...patch }; for (const listener of listeners) listener(); };
  const drop = (id: string) => state.failures.filter((f) => f.id !== id);
  const covers = (newer: string, older: string) => newer === older || (newer.endsWith(".*") && older.startsWith(newer.slice(0, -1)));
  /** The failures that are still worth another try once these values have been saved. */
  const left = (id: string, saved: string[]) => drop(id).flatMap((f) => {
    const fields = f.fields?.filter((old) => !saved.some((s) => covers(s, old)));
    return fields && !fields.length ? [] : [{ ...f, fields }];
  });
  return {
    get: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    running: (key: string) => running.has(key),
    start: (key: string) => { running.add(key); set({ pending: [...running] }); },
    release: (key: string) => { running.delete(key); set({ pending: [...running] }); },
    succeed: (id: string, fields: string[], done: Omit<Done, "n">) => set({ failures: left(id, fields), done: { n: ++count, ...done } }),
    fail: (failure: Failure) => set({ failures: [...drop(failure.id), failure] }),
    show: (fresh: string[]) => set({ fresh }),
    /** What to send for a draft. A second try keeps the batch ids and whatever the first one saved, also (`kept`) when its form was closed in the meantime. */
    draft: (id: string, wanted: Wanted[], kept?: Part[]) => {
      const before = drafts.get(id) ?? kept;
      const parts = wanted.map((w): Part => ({ batch: newBatch(), ...before?.find((p) => p.collection === w.collection), ...w }));
      drafts.set(id, parts);
      return parts;
    },
    finish: (id: string) => { drafts.delete(id); },
    /** A record was removed, so a form that is still open for it adds it again. */
    forget: (record: string) => {
      for (const part of [...drafts.values()].flat()) if (part.saved?.some((r) => r.id === record)) {
        part.saved = part.saved.filter((r) => r.id !== record);
        if (!part.saved.length) restart(part);
      }
    },
    dismiss: (id: string, open = false) => { if (!open) drafts.delete(id); set({ failures: drop(id) }); },
    /** Something is being filled in, until the returned function is called. */
    hold: () => { set({ typing: state.typing + 1 }); return () => set({ typing: state.typing - 1 }); },
    clear: () => set({ done: null }),
    leave: () => set({ done: null, fresh: [] }),
  };
}
export type Saves = ReturnType<typeof createSaves>;
type Job = Pick<Say, "form" | "done" | "follow"> & {
  id: string; key: string; place: Place; scope: string; hold?: boolean;
  /** The values this change is for, as in `Failure`. Read again when it fails, because part of it may be done. */
  fields?: () => string[];
  /** What to say when the record isn't there any more. */
  gone?: string;
  /** Calls its argument after each request that went through, so a half-finished change isn't reported as nothing. */
  work: (step: () => void) => Promise<Pick<Done, "text" | "undo">>;
  failed: (partly: boolean) => string;
};
async function run(saves: Saves, copy: Copy, job: Job, again: (pressedIn?: string) => void, pressedIn?: string) {
  const { id, key, place, scope, form } = job;
  if (saves.running(key)) return;
  saves.start(key);
  const from = document.activeElement;
  let steps = 0;
  const fields = job.fields?.();
  try {
    const result = await job.work(() => { steps++; });
    saves.succeed(id, fields ?? [], { place, scope, pressedIn, from: job.follow ? from : undefined, ...result });
    if (job.hold) setTimeout(() => saves.release(key), HOLD_MS); else saves.release(key);
  } catch (error) {
    const { status } = error as { status?: number }, refused = status === 400, gone = status === 404 ? job.gone : undefined;
    const why = refused ? copy(" One of the values is outside what can be stored.", "有数值超出了可保存的范围。", "保存できる範囲を超えた値があります。") : "";
    saves.fail({ id, key, place, scope, form, fields: job.fields?.(), text: gone ?? job.failed(steps > 0) + why, again: refused || gone ? undefined : again });
    saves.release(key);
    // It may have arrived all the same, so the page reads the records again.
    if (steps || !refused) announceExtensionsChanged();
    return;
  }
  announceExtensionsChanged();
  job.done?.();
}
/** Save one part, or bring what an earlier try saved up to date. True when that try had arrived unseen, with other values. */
async function send(saves: Saves, extension: string, part: Part, step: () => void): Promise<boolean> {
  const { collection, items } = part;
  if (part.one) { await extensionsApi.addRecord(extension, collection, items[0]); step(); return false; }
  if (!part.saved) {
    // The same records as the first time, or the server would keep some of the old and add some of the new.
    part.sent ??= [...items];
    const { records } = await extensionsApi.addRecords(extension, collection, part.sent, part.batch)
      .catch((error: { status?: number }) => { if (error.status === 400) part.sent = undefined; throw error; });
    // Records an earlier try saved come back as null.
    part.saved = records.flatMap((r) => (r && typeof r === "object" && "id" in r ? [r as Row] : []));
    step();
  }
  const sent = part.sent!;
  if (same(sent, items)) return false;
  if (part.saved.length !== sent.length) return true;
  // A meal can have other foods by now than on the first try.
  for (const row of part.saved.slice(items.length)) {
    await extensionsApi.deleteRecord(extension, collection, row.id).catch((error: { status?: number }) => { if (error.status !== 404) throw error; });
    part.saved = part.saved.filter((r) => r.id !== row.id);
    sent.pop();
    step();
  }
  for (const [i, row] of part.saved.entries()) {
    if (same(sent[i], items[i])) continue;
    const names = new Set([...Object.keys(sent[i]), ...Object.keys(items[i])]);
    await extensionsApi.updateRecord(extension, collection, row.id, Object.fromEntries([...names].filter((n) => !same(sent[i][n], items[i][n])).map((n) => [n, items[i][n] ?? null])))
      .catch((error: { status?: number }) => { if (error.status === 404) saves.forget(row.id); throw error; });
    row.data = sent[i] = items[i];
    step();
  }
  if (items.length > sent.length) {
    const { records } = await extensionsApi.addRecords(extension, collection, items.slice(sent.length), part.more ??= newBatch());
    part.saved.push(...records.flatMap((r) => (r && typeof r === "object" && "id" in r ? [r as Row] : [])));
    part.more = undefined;
    step();
  }
  part.sent = items;
  return false;
}
/**
 * Every change the Nutrition screens make. Each one says what happened, and can be undone or tried
 * again. Adding uses a batch id that a second try keeps, so a food is saved once even when the answer
 * to the first try was lost. `scope` is the screen and day being shown: what worked is said only there,
 * and what failed is said everywhere. The page reloads itself when it hears that records changed.
 */
export function useNutrition({ id, copy, scope, saves }: { id: string; copy: Copy; scope: string; saves: Saves }) {
  const now = useSyncExternalStore(saves.subscribe, saves.get, saves.get);
  // An old message and its Undo aren't waiting when someone comes back to the page. A failure is.
  useEffect(() => saves.leave, [saves]);
  const undone = copy("Undone.", "已撤销。", "取り消しました。");
  const addParts = (place: Place, wanted: Wanted[], text: string, { key = `add:${wanted[0].collection}`, undo = true, what, form, done, on = scope, follow }: AddOptions, pressedIn?: string, kept?: Part[]) => {
    if (saves.running(form ?? key)) return;
    // The same thing chosen again after a failure is a second try too.
    const draft = form ?? `${key}|${on}|${JSON.stringify(wanted)}`;
    const parts = saves.draft(draft, wanted, kept);
    void run(saves, copy, {
      id: draft, key: form ?? key, place, scope: on, form, follow, hold: wanted[0].collection !== "water",
      // A form that shows something else by now stays open, and corrects the record when it is sent again.
      done: () => { if (done?.() !== false || !form) saves.finish(draft); },
      fields: wanted[0].one ? () => Object.keys(wanted[0].items[0]).map((name) => `${wanted[0].collection}.${name}`) : undefined,
      failed: (partly) => (partly || parts.some((p) => p.saved) ? copy(`Only part of ${what} was saved.`, `${what}只保存了一部分。`, `${what}は一部だけ保存されました。`) : copy(`${what} didn't save.`, `${what}没有保存成功。`, `${what}を保存できませんでした。`)),
      work: async (step) => {
        let late: Part | undefined, more = false;
        for (const part of parts) { const had = Boolean(part.saved); if (await send(saves, id, part, step)) late ??= part; else more ||= !had; }
        saves.show(parts.flatMap((part) => part.saved?.map((r) => r.id) ?? []));
        if (late) {
          const { item, name, activity, weight_kg } = late.sent![0], stored = item ?? name ?? activity ?? (weight_kg ? `${weight_kg} kg` : what);
          return { text: copy(`${stored} had been saved by the first try after all, with the values from then. ${more ? "The rest was saved now." : "Nothing was added now."}`, `${stored}在第一次尝试时其实已保存，使用的是当时的数值。${more ? "其余部分这次已保存。" : "这次没有再添加。"}`, `${stored}は最初の操作で、そのときの値のまま保存されていました。${more ? "残りは今回保存しました。" : "今回は追加していません。"}`) };
        }
        // Only what came back with its id can be taken back.
        const all = undo && parts.every((part) => part.saved?.length === part.items.length);
        return { text, undo: all ? (pressed) => removeParts(place, parts.map((part) => ({ collection: part.collection, rows: part.saved! })), undone, { what, on, undo: false, follow: true }, pressed) : undefined };
      },
    }, (pressed) => {
      // What has been saved again since then keeps its newer value.
      const { fields } = saves.get().failures.find((f) => f.id === draft) ?? {}, [first, ...also] = wanted;
      const still = first.one && fields ? { ...first, items: [Object.fromEntries(Object.entries(first.items[0]).filter(([name]) => fields.includes(`${first.collection}.${name}`)))] } : first;
      addParts(place, [still, ...also], text, { key, undo, what, form, done, on, follow }, pressed, parts);
    }, pressedIn);
  };
  /** Add records together. `text` is what to say when it worked, and `what` names them when it didn't. */
  const add = (place: Place, collection: string, items: RecordData[], text: string, { also, ...options }: AddOptions) => addParts(place, [{ collection, items }, ...(also ? [also] : [])], text, options);
  /** Save the one record of a single-record collection, with any record that belongs with it. */
  const save = (place: Place, collection: string, data: RecordData, text: string, { also, ...options }: AddOptions) => addParts(place, [{ collection, items: [data], one: true }, ...(also ? [also] : [])], text, options);
  const removeParts = (place: Place, parts: { collection: string; rows: Row[] }[], text: string, { undo = true, what, done, on = scope, follow }: Say & { undo?: boolean }, pressedIn?: string) => {
    const [{ collection, rows }] = parts, key = `remove:${rows[0]?.id}`, left = new Set(parts.flatMap((part) => part.rows.map((r) => r.id)));
    void run(saves, copy, {
      id: key, key, place, scope: on, done, follow, fields: () => [...left].map((row) => `${row}.*`),
      failed: (partly) => (partly ? copy(`Only part of ${what} was removed.`, `${what}只删除了一部分。`, `${what}は一部だけ削除されました。`) : copy(`${what} wasn't removed.`, `${what}没有删除成功。`, `${what}を削除できませんでした。`)),
      work: async (step) => {
        for (const part of parts) for (const row of part.rows) {
          // One that is already gone is what was asked for.
          await extensionsApi.deleteRecord(id, part.collection, row.id).catch((error: { status?: number }) => { if (error.status !== 404) throw error; });
          saves.forget(row.id);
          left.delete(row.id);
          step();
        }
        // After an Undo there is no further one, or the second half of a double click would press it.
        return { text, undo: undo ? (pressed) => addParts(place, [{ collection, items: rows.map((r) => r.data) }], copy("Put back.", "已恢复。", "元に戻しました。"), { key: `undo:${rows[0]?.id}`, what, on, undo: false, follow: true }, pressed) : undefined };
      },
    }, (pressed) => removeParts(place, parts, text, { undo, what, done, on, follow }, pressed), pressedIn);
  };
  /** `undo` is false for something that takes other records with it, which putting it back wouldn't bring back. */
  const remove = (place: Place, collection: string, rows: Row[], text: string, what: string, undo = true) => removeParts(place, [{ collection, rows }], text, { what, undo, follow: true });
  /** Change some fields of a record. `before` holds their earlier values, for Undo. */
  const update = (place: Place, collection: string, changes: { id: string; data: RecordData; before?: RecordData }[], text: string, { what, form, done, on = scope, follow }: Say, pressedIn?: string) => {
    void run(saves, copy, {
      id: form ?? `update:${changes[0]?.id}`, key: `update:${changes[0]?.id}`, place, scope: on, form, done, follow,
      fields: () => changes.flatMap((c) => Object.keys(c.data).map((name) => `${c.id}.${name}`)),
      gone: copy(`${what} had been removed in the meantime, so nothing was changed.`, `${what}已在此期间被删除，因此没有修改。`, `${what}はすでに削除されていたため、変更していません。`),
      failed: (partly) => (partly ? copy(`Only part of the change to ${what} was saved.`, `对${what}的修改只保存了一部分。`, `${what}の変更は一部だけ保存されました。`) : copy(`The change to ${what} didn't save.`, `对${what}的修改没有保存成功。`, `${what}の変更を保存できませんでした。`)),
      work: async (step) => {
        // One food of several can be gone. Only when all are is there nothing to change.
        const missing = new Set<string>();
        for (const change of changes) {
          await extensionsApi.updateRecord(id, collection, change.id, change.data).then(step, (error: { status?: number }) => { missing.add(change.id); if (error.status !== 404 || missing.size === changes.length) throw error; });
        }
        const back = changes.flatMap((c) => (c.before ? [{ id: c.id, data: c.before }] : []));
        return { text, undo: back.length === changes.length ? (pressed) => update(place, collection, back, undone, { what, on, follow: true }, pressed) : undefined };
      },
    }, (pressed) => {
      // What has been changed again since then keeps its newer value.
      const { fields } = saves.get().failures.find((f) => f.id === (form ?? `update:${changes[0]?.id}`)) ?? {};
      const still = changes.map((c) => ({ ...c, data: Object.fromEntries(Object.entries(c.data).filter(([name]) => !fields || fields.includes(`${c.id}.${name}`))) })).filter((c) => Object.keys(c.data).length);
      update(place, collection, still, text, { what, form, done, on, follow }, pressed);
    }, pressedIn);
  };
  return {
    scope, done: now.done, failures: now.failures, fresh: now.fresh, hold: saves.hold, dismiss: saves.dismiss, clear: saves.clear,
    add, save, remove, update, busy: (key: string) => now.pending.includes(key),
  };
}
export type Actions = ReturnType<typeof useNutrition>;
/** Whether anything is being filled in. */
export const useTyping = (saves: Saves) => useSyncExternalStore(saves.subscribe, () => saves.get().typing > 0, () => false);
/**
 * What an editor changes: the values that differ from those it opened with, so a newer change made
 * elsewhere to another field stays. A value from an earlier try is sent again, because that try may have arrived.
 */
export function useChanges({ data }: Pick<Row, "data">) {
  const [opened] = useState(data);
  const sent = useRef(new Set<string>());
  return (data: RecordData): RecordData => {
    const changed = Object.entries(data).filter(([name, value]) => sent.current.has(name) || value !== (opened[name] ?? null));
    for (const [name] of changed) sent.current.add(name);
    return Object.fromEntries(changed);
  };
}
/**
 * One open form. Its `id` holds from the first try until it is saved, so pressing the button again
 * finishes or corrects the same record. `content` is what the form shows, and `record` tells apart the
 * records that a form which never closes is for.
 */
export function useForm({ hold, dismiss }: Actions, content: unknown, record = "") {
  const [base, setId] = useState(newBatch);
  const id = `${base}${record}`;
  const text = JSON.stringify(content);
  const now = useRef<string | null>(null);
  useEffect(() => { now.current = text; return () => { now.current = null; }; }, [text]);
  useEffect(() => hold(), [hold]);
  return {
    id,
    /** What to do once it is saved: close it, unless it is gone or shows something else by then. False when it is still open for the same record. */
    saved: (close: () => void) => () => { if (now.current === null) return; if (now.current !== text) return false; setId(newBatch()); close(); },
    renew: () => setId(newBatch()),
    /** Give up on it, and on a try that failed. */
    leave: (close: () => void) => { dismiss(id); close(); },
  };
}
/**
 * Where the keyboard goes when a form closes: `ref` is for what opened it. Call `back` together with
 * the change that closes the form, so this runs once the form is gone. It stays put when someone has
 * moved on in the meantime.
 */
export function useFocusBack<T extends HTMLElement = HTMLButtonElement>() {
  const ref = useRef<T>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => { if (asked && (!document.activeElement || document.activeElement === document.body)) ref.current?.focus(); }, [asked]);
  return { ref, back: () => setAsked((n) => n + 1) };
}
