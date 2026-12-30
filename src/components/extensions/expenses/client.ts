"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ExpenseScreen } from "@/lib/extensions/expense-book";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import type { EntriesData, ScreenData, StatementCheck, StatementEntry } from "@/lib/server/extensions/expense-book";
import type { EntryRow } from "@/lib/extensions/expense-book";
import type { Copy } from "../copy";
import { deviceTimeZone, onExtensionsChanged } from "../extensions-client";

export type Ctx = { manifest: ExtensionManifest; locale: string; copy: Copy; reload: () => void; setAt?: (date: string) => void };

async function json<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw Object.assign(new Error(body.error ?? "unavailable"), { status: response.status });
  return body as T;
}
const path = (id: string) => `/api/extensions/${encodeURIComponent(id)}/expense-book`;

function get<T>(ctx: Ctx, params: Record<string, string | undefined>, signal?: AbortSignal) {
  const query = new URLSearchParams({ locale: ctx.locale, tz: deviceTimeZone() ?? "" });
  for (const [name, value] of Object.entries(params)) if (value !== undefined) query.set(name, value);
  return fetch(`${path(ctx.manifest.id)}?${query}`, { cache: "no-store", signal }).then(r => json<T>(r));
}
function post<T>(ctx: Ctx, body: Record<string, unknown>) {
  return fetch(path(ctx.manifest.id), {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, timeZone: deviceTimeZone() }),
  }).then(r => json<T>(r));
}
export const book = {
  screen: <T extends ScreenData>(ctx: Ctx, screen: ExpenseScreen, at?: string) => get<T>(ctx, { screen, at }),
  find: (ctx: Ctx, query: { q?: string; from?: string; to?: string; group?: string; key?: string; kind?: string; offset?: string }, signal?: AbortSignal) =>
    get<EntriesData>(ctx, { find: "1", ...query }, signal),
  add: (ctx: Ctx, batch: string, data: RecordData) => post<{ entry: EntryRow }>(ctx, { action: "add", batch, data }),
  remove: (ctx: Ctx, ids: string[]) => post<{ undo: string; count: number }>(ctx, { action: "delete", ids }),
  restore: (ctx: Ctx, undo: string) => post<{ count: number }>(ctx, { action: "restore", undo }),
  limit: (ctx: Ctx, category: string, monthly: number | null) => post(ctx, { action: "limit", category, monthly }),
  check: (ctx: Ctx, rows: (StatementEntry & { line: number })[]) => post<{ rows: StatementCheck }>(ctx, { action: "check", rows }),
  save: (ctx: Ctx, part: { import: string; file: string; at: string; rows: (StatementEntry & { line: number })[] }) => post<{ saved: number }>(ctx, { action: "import", ...part }),
  undoImport: (ctx: Ctx, id: string) => post<{ undo: string; count: number }>(ctx, { action: "undo-import", import: id }),
  convert: (ctx: Ctx, from: string, rate: number, ids?: string[]) => post<{ count: number; ids: string[] }>(ctx, { action: "convert", from, rate, ...(ids ? { ids } : {}) }),
  undoConvert: (ctx: Ctx, ids: string[]) => post<{ count: number }>(ctx, { action: "undo-convert", ids }),
  currency: (ctx: Ctx, to: string, how: { mode: "relabel" } | { mode: "convert"; rate: number }) => post(ctx, { action: "currency", to, ...how }),
};
export const newKey = () => crypto.randomUUID();

/** A screen's data, kept fresh after every change and when the window comes back to the front. */
export function useScreen<T extends ScreenData>(ctx: Ctx, initial: T, atOf: (data: T) => string | undefined) {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);
  const shown = useRef({ ctx, at: atOf(initial), atOf });
  useEffect(() => { shown.current.ctx = ctx; shown.current.atOf = atOf; });

  /** Loads another month or year, `null` for the current one, or what is shown again. What is on screen stays until the answer is there. */
  const load = useCallback(async (to?: string | null) => {
    const at = to === undefined ? shown.current.at : to ?? undefined;
    const request = ++latest.current;
    const { ctx: current } = shown.current;
    shown.current.at = at;
    setLoading(true);
    try {
      const next = await book.screen<T>(current, initial.screen, at);
      if (request !== latest.current) return;
      setData(next); setFailed(false);
    } catch (error) {
      if (request !== latest.current) return;
      // The page shows the lock screen when it finds the extension locked.
      if ((error as { status?: number }).status === 423) current.reload(); else setFailed(true);
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [initial.screen]);

  useEffect(() => {
    const refresh = () => void load();
    const stop = onExtensionsChanged(refresh);
    window.addEventListener("focus", refresh);
    return () => { stop(); window.removeEventListener("focus", refresh); };
  }, [load]);
  return { data, loading, failed, load };
}

/**
 * Brings a panel into view when what it shows was chosen elsewhere on the page. In a narrow
 * window the panel is below or above, and choosing would seem to do nothing.
 */
export function useReveal(chosen: string | undefined) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const top = chosen && panel.current?.getBoundingClientRect().top;
    if (top && (top < 0 || top > window.innerHeight * 0.75)) panel.current!.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [chosen]);
  return panel;
}

/**
 * Opens another view of this extension. The page keeps the chosen view to itself, so this presses
 * its tab. Where an edition has moved the view elsewhere there is no tab, and the address finds it.
 */
export function openView(view: string, go: (href: string) => void) {
  const tab = document.querySelector<HTMLButtonElement>(`[data-tour="view-${view}"]`);
  if (tab) tab.click(); else go(`/extensions/expenses?view=${view}`);
}
