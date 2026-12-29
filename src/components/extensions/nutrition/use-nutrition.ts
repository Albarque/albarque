"use client";
import { useState } from "react";
import type { RecordData } from "@/lib/extensions/records";
import type { Row } from "@/lib/extensions/nutrition/model";
import type { Copy } from "../copy";
import { announceExtensionsChanged, extensionsApi } from "../extensions-client";
/** Where on the page a result belongs, so it is said next to what the person just did. */
export type Place = "log" | "meals" | "water" | "exercise" | "weight" | "profile" | "foods" | "saved";
export type Status = { place: Place; tone: "ok" | "error"; text: string; action?: { label: string; run: () => void } };
/** A batch id. `randomUUID` needs a secure page, which a phone on the home network doesn't have. */
function newBatch() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}
/**
 * Every change the Nutrition screens make. Each one says what happened, and can be undone or tried
 * again: adding uses a batch id, so trying again never logs a food twice. The page reloads itself
 * when it hears that records changed.
 */
export function useNutrition({ id, copy }: { id: string; copy: Copy }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [fresh, setFresh] = useState<string[]>([]);
  const undo = copy("Undo", "撤销", "元に戻す");
  const attempt = async (place: Place, key: string, work: () => Promise<Pick<Status, "text" | "action">>, again: () => void) => {
    setPending((now) => [...now, key]);
    try {
      const done = await work();
      setStatus({ place, tone: "ok", ...done });
      announceExtensionsChanged();
      return true;
    } catch (error) {
      const code = (error as { status?: number }).status;
      if (code === 400) setStatus({ place, tone: "error", text: copy("Not saved. One of the values is outside what can be stored.", "未保存。有数值超出了可保存的范围。", "保存できませんでした。保存できる範囲を超えた値があります。") });
      else setStatus({ place, tone: "error", text: copy("That didn't save.", "没有保存成功。", "保存できませんでした。"), action: { label: copy("Try again", "重试", "再試行"), run: again } });
      return false;
    } finally {
      setPending((now) => now.filter((k) => k !== key));
    }
  };
  /** Add records together. `text` is what to say when it worked. */
  const add = (place: Place, collection: string, items: RecordData[], text: string, key = `add:${collection}`, batch = newBatch()): Promise<boolean> =>
    attempt(place, key, async () => {
      const { records } = await extensionsApi.addRecords(id, collection, items, batch);
      // A retry gets null for a food its first try already saved, so only a complete answer can be undone.
      const added = records.flatMap((r) => (r && typeof r === "object" && "id" in r ? [r as Row] : []));
      setFresh(added.map((r) => r.id));
      return { text, action: added.length === items.length ? { label: undo, run: () => void remove(place, collection, added, copy("Undone.", "已撤销。", "取り消しました。"), false) } : undefined };
    }, () => void add(place, collection, items, text, key, batch));
  const remove = (place: Place, collection: string, rows: Row[], text: string, canUndo = true): Promise<boolean> =>
    attempt(place, `remove:${rows[0]?.id}`, async () => {
      for (const row of rows) {
        // One that is already gone is what was asked for.
        await extensionsApi.deleteRecord(id, collection, row.id).catch((error: { status?: number }) => { if (error.status !== 404) throw error; });
      }
      return { text, action: canUndo ? { label: undo, run: () => void add(place, collection, rows.map((r) => r.data), copy("Put back.", "已恢复。", "元に戻しました。"), `undo:${rows[0]?.id}`) } : undefined };
    }, () => void remove(place, collection, rows, text, canUndo));
  /** Change some fields of a record. `before` holds their earlier values, for Undo. */
  const update = (place: Place, collection: string, changes: { id: string; data: RecordData; before?: RecordData }[], text: string): Promise<boolean> =>
    attempt(place, `update:${changes[0]?.id}`, async () => {
      for (const change of changes) await extensionsApi.updateRecord(id, collection, change.id, change.data);
      const back = changes.flatMap((c) => (c.before ? [{ id: c.id, data: c.before }] : []));
      return { text, action: back.length === changes.length ? { label: undo, run: () => void update(place, collection, back, copy("Undone.", "已撤销。", "取り消しました。")) } : undefined };
    }, () => void update(place, collection, changes, text));
  /** Save the one record of a single-record collection, with any records that belong with it. */
  const save = (place: Place, collection: string, data: RecordData, text: string, also?: { collection: string; data: RecordData }, batch = newBatch()): Promise<boolean> =>
    attempt(place, `save:${collection}`, async () => {
      await extensionsApi.addRecord(id, collection, data);
      if (also) await extensionsApi.addRecords(id, also.collection, [also.data], batch);
      return { text };
    }, () => void save(place, collection, data, text, also, batch));
  return { status, pending, fresh, add, remove, update, save, busy: (key: string) => pending.includes(key) };
}
export type Actions = ReturnType<typeof useNutrition>;
