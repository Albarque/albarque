"use client";
import { useEffect, useRef, useState } from "react";
import type { RecordData } from "@/lib/extensions/records";
import type { Row } from "@/lib/extensions/nutrition/model";
import type { Copy } from "../copy";
import { announceExtensionsChanged, extensionsApi } from "../extensions-client";
/** Where on the page a result belongs, so it is said next to what the person just did. */
export type Place = "log" | "meals" | "water" | "exercise" | "weight" | "profile" | "foods" | "saved";
export type Status = { place: Place; tone: "ok" | "error"; text: string; action?: { label: string; run: () => void }; focus?: boolean };
/** Records of one collection, saved together. `saved` is what the server answered, once it has. */
type Part = { collection: string; items: RecordData[]; batch: string; saved?: Row[] };
type AddOptions = {
  /** What is being added: while it is being saved, and for a moment after, the same key adds nothing. */
  key?: string;
  /** Records of another collection that belong with these, saved and undone with them. */
  also?: { collection: string; items: RecordData[] };
  /** Runs once it is saved, also when that took a second try. */
  done?: () => void;
};
/** Long enough to swallow the second half of a double click, short enough not to be noticed. */
const HOLD_MS = 500;
/** A batch id. `randomUUID` needs a secure page, which a phone on the home network doesn't have. */
function newBatch() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}
/**
 * Every change the Nutrition screens make. Each one says what happened, and can be undone or tried
 * again. Adding uses a batch id that a second try keeps, so a food is saved once even when the answer
 * to the first try was lost. `scope` is the screen and day being shown: a result is said only there.
 * The page reloads itself when it hears that records changed.
 */
export function useNutrition({ id, copy, scope }: { id: string; copy: Copy; scope: string }) {
  const [status, setStatus] = useState<(Status & { scope: string }) | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [fresh, setFresh] = useState<string[]>([]);
  // Read while a click is being handled: the state above isn't up to date until the page has drawn.
  const running = useRef(new Set<string>());
  /** The last addition that failed, for as long as its message stands. */
  const failed = useRef<{ key: string; content: string; parts: Part[] } | null>(null);
  const undo = copy("Undo", "撤销", "元に戻す");
  type Result = Pick<Status, "text" | "action" | "focus">;
  /** `work` calls its argument after each request that went through, so a half-finished change isn't reported as nothing. */
  const attempt = async (place: Place, key: string, work: (step: () => void) => Promise<Result>, again: () => void, { done, hold }: { done?: () => void; hold?: boolean } = {}) => {
    if (running.current.has(key)) return;
    running.current.add(key);
    setPending((now) => [...now, key]);
    const release = () => { running.current.delete(key); setPending((now) => now.filter((k) => k !== key)); };
    let steps = 0;
    try {
      const result = await work(() => { steps++; });
      failed.current = null;
      setStatus({ place, scope, tone: "ok", ...result });
      announceExtensionsChanged();
      done?.();
      if (hold) setTimeout(release, HOLD_MS); else release();
    } catch (error) {
      const retry = { label: copy("Try again", "重试", "再試行"), run: again };
      if (steps) {
        setStatus({ place, scope, tone: "error", text: copy("Only part of that was saved.", "只保存了一部分。", "一部だけ保存されました。"), action: retry });
        announceExtensionsChanged();
      } else if ((error as { status?: number }).status === 400) setStatus({ place, scope, tone: "error", text: copy("Not saved. One of the values is outside what can be stored.", "未保存。有数值超出了可保存的范围。", "保存できませんでした。保存できる範囲を超えた値があります。") });
      else setStatus({ place, scope, tone: "error", text: copy("That didn't save.", "没有保存成功。", "保存できませんでした。"), action: retry });
      release();
    }
  };
  const addParts = (place: Place, key: string, content: string, parts: Part[], text: string, done?: () => void) => {
    void attempt(place, key, async (step) => {
      try {
        for (const part of parts) {
          if (part.saved) continue;
          const { records } = await extensionsApi.addRecords(id, part.collection, part.items, part.batch);
          part.saved = records.flatMap((r) => (r && typeof r === "object" && "id" in r ? [r as Row] : []));
          step();
        }
      } catch (error) {
        failed.current = { key, content, parts };
        throw error;
      }
      setFresh(parts.flatMap((part) => part.saved!.map((r) => r.id)));
      // A second try gets null for what the first one already saved, so only a complete answer can be undone.
      const all = parts.every((part) => part.saved!.length === part.items.length);
      return { text, action: all ? { label: undo, run: () => removeParts(place, parts.map((part) => ({ collection: part.collection, rows: part.saved! })), copy("Undone.", "已撤销。", "取り消しました。"), false) } : undefined };
    }, () => addParts(place, key, content, parts, text, done), { done, hold: parts[0].collection !== "water" });
  };
  /** Add records together. `text` is what to say when it worked. */
  const add = (place: Place, collection: string, items: RecordData[], text: string, { key = `add:${collection}`, also, done }: AddOptions = {}) => {
    const content = JSON.stringify([collection, items, also]);
    // Pressing the form's own button after a failure is a second try too, so it keeps the batch ids.
    const same = failed.current?.key === key && failed.current.content === content ? failed.current.parts : undefined;
    addParts(place, key, content, same ?? [{ collection, items }, ...(also ? [also] : [])].map((part) => ({ ...part, batch: newBatch() })), text, done);
  };
  const removeParts = (place: Place, parts: { collection: string; rows: Row[] }[], text: string, canUndo: boolean, done?: () => void) => {
    const [{ collection, rows }] = parts;
    void attempt(place, `remove:${rows[0]?.id}`, async (step) => {
      for (const part of parts) for (const row of part.rows) {
        // One that is already gone is what was asked for.
        await extensionsApi.deleteRecord(id, part.collection, row.id).catch((error: { status?: number }) => { if (error.status !== 404) throw error; });
        step();
      }
      return { text, focus: canUndo, action: canUndo ? { label: undo, run: () => add(place, collection, rows.map((r) => r.data), copy("Put back.", "已恢复。", "元に戻しました。"), { key: `undo:${rows[0]?.id}` }) } : undefined };
    }, () => removeParts(place, parts, text, canUndo, done), { done });
  };
  const remove = (place: Place, collection: string, rows: Row[], text: string, done?: () => void) => removeParts(place, [{ collection, rows }], text, true, done);
  /** Change some fields of a record. `before` holds their earlier values, for Undo. */
  const update = (place: Place, collection: string, changes: { id: string; data: RecordData; before?: RecordData }[], text: string, done?: () => void) => {
    void attempt(place, `update:${changes[0]?.id}`, async (step) => {
      for (const change of changes) { await extensionsApi.updateRecord(id, collection, change.id, change.data); step(); }
      const back = changes.flatMap((c) => (c.before ? [{ id: c.id, data: c.before }] : []));
      return { text, action: back.length === changes.length ? { label: undo, run: () => update(place, collection, back, copy("Undone.", "已撤销。", "取り消しました。")) } : undefined };
    }, () => update(place, collection, changes, text, done), { done });
  };
  /** Save the one record of a single-record collection, with any record that belongs with it. */
  const save = (place: Place, collection: string, data: RecordData, text: string, { also, batch = newBatch(), done }: { also?: { collection: string; data: RecordData }; batch?: string; done?: () => void } = {}) => {
    void attempt(place, `save:${collection}`, async (step) => {
      await extensionsApi.addRecord(id, collection, data);
      step();
      if (also) await extensionsApi.addRecords(id, also.collection, [also.data], batch);
      return { text };
    }, () => save(place, collection, data, text, { also, batch, done }), { done });
  };
  return { status: status?.scope === scope ? status : null, pending, fresh, add, remove, update, save, busy: (key: string) => pending.includes(key) };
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
export type Actions = ReturnType<typeof useNutrition>;
