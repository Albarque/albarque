import { isBlankEntry } from "@/lib/extensions/journal";
import type { JournalFields } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import { currentUndoScope } from "../pending-writes";
import { journalApi } from "./journal-client";
/**
 * Saving diary entries. A draft belongs to an entry, not to the editor on
 * screen, so words that are not saved yet survive a lock, a change of view or a
 * failed request and are sent again until they are kept. They live only in this
 * page's memory: browser storage would put them outside the diary's lock.
 */

const DELAY = 500;
/** Someone typing without a pause is still saved this often. */
const LONGEST_WAIT = 3000;
const RETRIES = [2000, 5000, 15_000, 30_000, 60_000];
/** Locking waits this long for last words, then locks anyway and keeps them for the unlock. */
export const LOCK_WAIT = 2500;
/** An entry saved this recently can be missing from a list that was already on its way. */
const JUST_SAVED = 10_000;
export type DraftStatus = "clean" | "waiting" | "saving" | "saved" | "failed" | "locked" | "refused";
export type DraftState = { status: DraftStatus; id: string | null };
export type DraftTarget = { extensionId: string; collection: string; dateField: string; fields: JournalFields; date: string };
export type DraftRecord = { id: string; data: RecordData; updatedAt?: string };
type Kept = Required<DraftRecord> & { extensionId: string; date: string; at: number };
type Failure = { status?: number; body?: { error?: string } };

/** What this page holds for one signed-in account. A new account starts with nothing. */
type Desk = { drafts: Set<EntryDraft>; kept: Map<string, Kept> };
const desks = new WeakMap<object, Desk>();
const signedOut = {};
const account = (): object => currentUndoScope() ?? signedOut;
function deskOf(owner: object) {
  const found = desks.get(owner) ?? { drafts: new Set(), kept: new Map() };
  desks.set(owner, found);
  return found;
}
const desk = () => deskOf(account());
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

export class EntryDraft {
  private id: string | null;
  /** What the server last confirmed. */
  private saved: RecordData;
  /** What the page holds, while that isn't saved. */
  private wanted: RecordData | null = null;
  /** Names a new entry until it has an id, so sending it twice never makes two. */
  private key = crypto.randomUUID();
  private readonly owner = account();
  private holders = 0;
  private gone = false;
  /** Deleted, but Undo is still offered. */
  private paused = false;
  private attempts = 0;
  private firstChange = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<boolean> | null = null;
  private state: DraftState;
  private readonly listeners = new Set<() => void>();

  constructor(readonly target: DraftTarget, record: DraftRecord | null, start: RecordData = {}) {
    this.id = record?.id ?? null;
    this.saved = record?.data ?? start;
    this.state = { status: "clean", id: this.id };
  }

  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly getState = () => this.state;
  /** The entry as last written here, saved or not. */
  get data() { return this.wanted ?? this.saved; }
  get entryId() { return this.id; }
  get blank() { return isBlankEntry(this.target.fields, this.data); }
  get removed() { return this.gone; }
  /** Whether there is something to send. A new page with nothing on it is not an entry yet. */
  get unsaved() { return !this.gone && !this.paused && this.wanted !== null && !(!this.id && this.blank); }
  get inUse() { return this.holders > 0 || this.running !== null || this.unsaved; }

  private set(status: DraftStatus) {
    if (this.state.status === status && this.state.id === this.id) return;
    this.state = { status, id: this.id };
    for (const listener of this.listeners) listener();
  }

  /** Keep a change: at once for a tap or a photo, or when typing pauses. */
  write(patch: RecordData, when: "now" | "soon" = "now") {
    if (this.gone) return;
    this.wanted = { ...this.data, ...patch };
    deskOf(this.owner).drafts.add(this);
    clearTimeout(this.timer);
    if (!this.unsaved) return;
    if (this.state.status !== "failed" && this.state.status !== "locked") this.set("waiting");
    this.firstChange ||= Date.now();
    const delay = when === "now" ? 0 : Math.max(0, Math.min(DELAY, this.firstChange + LONGEST_WAIT - Date.now()));
    if (delay) this.timer = setTimeout(() => void this.flush(), delay);
    else void this.flush();
  }

  /** Send what is waiting. Resolves to whether everything is kept. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.running) await this.running;
    if (!this.unsaved) return true;
    this.running ??= this.send().finally(() => {
      this.running = null;
      if (!this.inUse) deskOf(this.owner).drafts.delete(this);
    });
    return this.running;
  }
  /** "Try again": start the waiting times over. */
  retry() {
    this.attempts = 0;
    return this.flush();
  }

  private async send(): Promise<boolean> {
    while (this.unsaved && this.wanted) {
      // Never under another account's session.
      if (this.owner !== account()) { this.forget(); return false; }
      const data = this.wanted;
      this.firstChange = 0;
      if (!this.attempts) this.set("saving");
      try {
        const { extensionId, collection, dateField, date } = this.target;
        const changed = Object.fromEntries(Object.entries(data).filter(([name, value]) => !same(value, this.saved[name])));
        if (!this.id || Object.keys(changed).length) {
          const record = this.id ? await journalApi.update(extensionId, collection, this.id, changed)
            : await journalApi.add(extensionId, collection, { ...data, [dateField]: date }, { key: this.key });
          this.id = record.id;
          this.saved = { ...this.saved, ...data, ...record.data };
          deskOf(this.owner).kept.set(record.id, { id: record.id, data: this.saved, updatedAt: record.updatedAt ?? new Date().toISOString(), extensionId, date, at: Date.now() });
        }
        this.attempts = 0;
        if (this.wanted === data) this.wanted = null;
      } catch (error) {
        if (this.gone) return false;
        const { status, body } = error as Failure;
        if (status === 404 && body?.error === "not_found" && this.id) {
          // Deleted somewhere else while it was being written here: keep the words as a new entry.
          this.id = null;
          this.saved = {};
          this.key = crypto.randomUUID();
          continue;
        }
        if (status === 423) { this.set("locked"); return false; }
        // The server read it and won't keep it as it is, so sending the same again can't help.
        if (status === 400) { this.set("refused"); return false; }
        this.set("failed");
        this.timer = setTimeout(() => void this.flush(), RETRIES[Math.min(this.attempts++, RETRIES.length - 1)]);
        return false;
      }
    }
    if (!this.gone) this.set(this.id ? "saved" : "clean");
    return true;
  }

  /** The page is going away and can't wait for an answer. Sending again later does no harm. */
  sendLast() {
    if (!this.unsaved || !this.wanted || this.owner !== account()) return;
    const { extensionId, collection, dateField, date } = this.target;
    void (this.id ? journalApi.update(extensionId, collection, this.id, this.wanted, { keepalive: true })
      : journalApi.add(extensionId, collection, { ...this.wanted, [dateField]: date }, { key: this.key, keepalive: true })).catch(() => undefined);
  }

  /** Move the entry to another day. */
  move(date: string) {
    this.target.date = date;
    this.write({ [this.target.dateField]: date });
    return this.flush();
  }

  /** An editor shows this draft. The returned function says it no longer does. */
  readonly hold = () => {
    this.holders++;
    deskOf(this.owner).drafts.add(this);
    return () => {
      this.holders--;
      // React may take the editor off the page and put it straight back.
      setTimeout(() => { if (!this.holders) void this.leave(); }, 0);
    };
  };

  /** Nobody is writing in it: an entry emptied of everything goes, anything else is saved. */
  private async leave() {
    if (this.gone || this.paused) return;
    if (!this.blank) { if (await this.flush() && !this.inUse) deskOf(this.owner).drafts.delete(this); return; }
    if (this.running) await this.running;
    if (this.holders || !this.blank) return;
    const { id, target } = this;
    this.forget();
    if (id && this.owner === account()) await journalApi.remove(target.extensionId, target.collection, id).catch(() => undefined);
  }

  /** Deleted with a way back: nothing is sent until Undo. */
  pause() {
    this.paused = true;
    clearTimeout(this.timer);
  }
  resume() {
    this.paused = false;
    if (this.unsaved) void this.flush();
  }
  /** Stop saving it, because it is deleted. */
  forget() {
    this.gone = true;
    clearTimeout(this.timer);
    const { drafts, kept } = deskOf(this.owner);
    drafts.delete(this);
    if (this.id) kept.delete(this.id);
  }
}

/**
 * The draft for an entry that is already in the diary. Words still being saved win over what a list
 * says, and so does a save this page made after the list was read.
 */
export function draftFor(target: DraftTarget, record: DraftRecord): EntryDraft {
  const { drafts, kept } = desk();
  for (const draft of drafts) if (draft.entryId === record.id && draft.target.extensionId === target.extensionId && draft.inUse) return draft;
  const mine = kept.get(record.id);
  return new EntryDraft({ ...target }, mine && record.updatedAt && mine.updatedAt > record.updatedAt ? mine : record);
}
/** New entries for a day that a list from the server may not have yet: unsaved ones, and ones saved a moment ago. */
export function draftsMissingFrom(target: DraftTarget, listed: ReadonlySet<string>): EntryDraft[] {
  const { drafts, kept } = desk();
  const here = (x: { extensionId: string; date: string }) => x.extensionId === target.extensionId && x.date === target.date;
  const open = [...drafts].filter((d) => here(d.target) && (d.entryId ? !listed.has(d.entryId) && d.inUse : d.unsaved));
  const ids = new Set(open.map((d) => d.entryId));
  const recent = [...kept.values()].filter((k) => here(k) && !listed.has(k.id) && !ids.has(k.id) && Date.now() - k.at < JUST_SAVED);
  return [...open, ...recent.map((k) => new EntryDraft({ ...target }, k))];
}
const of = (extensionId?: string) => [...desk().drafts].filter((draft) => !extensionId || draft.target.extensionId === extensionId);
export const draftById = (extensionId: string, id: string) => of(extensionId).find((draft) => draft.entryId === id);
/** Save everything that is waiting. Used before locking, which would refuse it afterwards. */
export async function settleDrafts(extensionId: string) {
  await Promise.race([Promise.all(of(extensionId).map((draft) => draft.flush())), new Promise((resolve) => setTimeout(resolve, LOCK_WAIT))]);
}
/** The diary is locked: keep only words that still have to be saved. */
export function clearKept(extensionId: string) {
  const { kept } = desk();
  for (const [id, entry] of kept) if (entry.extensionId === extensionId) kept.delete(id);
}
/** After an unlock, or when the connection is back: send what couldn't be saved. */
export function resumeDrafts(extensionId?: string) {
  for (const draft of of(extensionId)) if (draft.unsaved) void draft.retry();
}

if (typeof window !== "undefined") {
  const flushAll = () => { for (const draft of of()) if (draft.unsaved && draft.getState().status !== "refused") void draft.flush(); };
  // Closing the desktop window hides it, and quitting then ends the page without a warning, so
  // words are saved as soon as attention leaves the window.
  window.addEventListener("blur", flushAll);
  window.addEventListener("online", () => resumeDrafts());
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushAll(); });
  window.addEventListener("pagehide", () => { for (const draft of of()) draft.sendLast(); });
}
