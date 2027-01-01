import { isBlankEntry, joinMediaIds, MEDIA_LIMIT, mediaIds, mergeMediaIds, mergeRichText } from "@/lib/extensions/journal";
import type { JournalFields } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import { currentUndoScope } from "../pending-writes";
import { journalApi } from "./journal-client";
/**
 * Saving diary entries. A draft belongs to an entry, not to the editor on
 * screen, so words that are not saved yet, and photos on their way in or out,
 * survive a lock, a change of view or a failed request until they are kept.
 * Every view of an entry shares its one draft. Drafts live only in this page's
 * memory: browser storage would put them outside the diary's lock.
 */

const DELAY = 500;
/** Someone typing without a pause is still saved this often. */
const LONGEST_WAIT = 3000;
const RETRIES = [2000, 5000, 15_000, 30_000, 60_000];
/** Locking waits this long for last words, then locks anyway and keeps them for the unlock. */
export const LOCK_WAIT = 2500;
/** How long a deleted entry or a removed photo can be brought back. */
export const UNDO_TIME = 10_000;
/** An entry saved this recently can be missing from a list that was already on its way. */
const JUST_SAVED = 10_000;
/** A window out of sight for this long may be on its way out, and isn't always told when it goes. */
const AWAY = 2000;
export type DraftStatus = "clean" | "waiting" | "saving" | "saved" | "failed" | "locked" | "refused";
export type DraftState = {
  status: DraftStatus; id: string | null;
  /** The entry as pages show it, saved or not, and without a photo that was just taken off. */
  data: RecordData;
  /** How many photos are still on their way. */
  adding: number;
  /** The photo that was just taken off, while it can still be put back. */
  aside: string | null;
  /** Counts the changes to the words, with the editor that made the last one. */
  words: { turn: number; by: object | null };
  /** Something that went wrong with it, for whichever page shows it. */
  note: string | null;
  /** How many photos added here no longer fitted, because another window had filled the entry. */
  over: number;
};
export type DraftTarget = { extensionId: string; collection: string; dateField: string; fields: JournalFields; date: string };
export type DraftRecord = { id: string; data: RecordData; updatedAt?: string };
type Failure = { status?: number; body?: { error?: string } };
/** A save as it goes to the diary: the page it holds, the fields of it that are sent, and what those were made from. */
type Sending = { page: RecordData; changed: RecordData; was: { was?: RecordData } };

/** What this page holds for one signed-in account. A new account starts with nothing. */
type Desk = {
  /** One draft for each entry of the diary that was on screen, by extension and record id. */
  known: Map<string, EntryDraft>;
  /** Pages that aren't in the diary yet. */
  fresh: Set<EntryDraft>;
};
const desks = new WeakMap<object, Desk>();
const signedOut = {};
const account = (): object => currentUndoScope() ?? signedOut;
function deskOf(owner: object) {
  const found = desks.get(owner) ?? { known: new Map(), fresh: new Set() };
  desks.set(owner, found);
  return found;
}
const desk = () => deskOf(account());
const nameOf = (extensionId: string, id: string) => `${extensionId}/${id}`;
const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);

let shape = 0, made = 0;
const changes = new Map<string, number>();
const watchers = new Set<() => void>();
/** Which entries there are, on which day, and whether anything is on them. For lists of entries. */
export const draftShape = {
  subscribe: (listener: () => void) => { watchers.add(listener); return () => { watchers.delete(listener); }; },
  get: () => shape,
  /** How many entries were added from this page. */
  made: () => made,
};
/** Goes up with every change made here to a day's entries, so a view knows whether to read them again. */
export const draftChanges = (date: string) => changes.get(date) ?? 0;

export class EntryDraft {
  readonly target: DraftTarget;
  private id: string | null;
  /** What the server last confirmed. */
  private saved: RecordData;
  /** What the page holds, while that isn't saved. */
  private wanted: RecordData | null = null;
  /** Names a new entry until it has an id, so sending it twice never makes two. */
  private key = crypto.randomUUID();
  private updatedAt = "";
  private savedAt = 0;
  private readonly owner = account();
  private holders = 0;
  private onEmptied: (() => void) | undefined;
  private gone = false;
  /** Deleted, but Undo is still offered. */
  private paused = false;
  private adding = 0;
  private aside: { id: string; timer: ReturnType<typeof setTimeout> } | null = null;
  private words: DraftState["words"] = { turn: 0, by: null };
  private note: string | null = null;
  private over = 0;
  private attempts = 0;
  private firstChange = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<boolean> | null = null;
  /** The last save, until its answer comes. When none came, the diary may have it or not. */
  private sending: Sending | null = null;
  /** Nobody is writing in it any more, so it goes if it turns out to be empty. */
  private left = false;
  /** An emptied entry is being deleted. What is written meanwhile waits, because it belongs in a new one. */
  private going = false;
  /** Waiting for the last photo to arrive, or for the diary to be opened again. */
  private arrivals: (() => void)[] = [];
  private openings: (() => void)[] = [];
  /** How much is on its way to it that waits for the lock. */
  private locked = 0;
  /** The entry as pages show it, what that was worked out from, and whether anything is on it. */
  private page: RecordData;
  private drawn: { held: RecordData; aside: string | null };
  private empty: boolean;
  private toldEmpty: boolean;
  private state: DraftState;
  private readonly listeners = new Set<() => void>();

  constructor(target: DraftTarget, record: DraftRecord | null, start: RecordData = {}) {
    this.target = { ...target };
    this.id = record?.id ?? null;
    this.saved = record?.data ?? start;
    this.updatedAt = record?.updatedAt ?? "";
    this.page = this.saved;
    this.drawn = { held: this.saved, aside: null };
    this.empty = this.toldEmpty = isBlankEntry(target.fields, this.saved);
    this.state = { status: "clean", id: this.id, data: this.saved, adding: 0, aside: null, words: this.words, note: null, over: 0 };
  }

  readonly subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  readonly getState = () => this.state;
  /** The entry as last written here, saved or not. */
  get data() { return this.page; }
  get entryId() { return this.id; }
  get blank() { return this.empty; }
  get removed() { return this.gone; }
  get open() { return this.holders > 0; }
  /** Whether there is something to show even with nothing on the page: photos on their way, or why one didn't make it. */
  get pending() { return this.adding > 0 || this.note !== null; }
  /** Whether it can still be sent: not deleted, and not under another account's session. */
  get usable() { return !this.gone && this.owner === account(); }
  /** Whether there is something to send. A new page with nothing on it is not an entry yet. */
  get unsaved() { return !this.gone && !this.paused && (this.sending !== null || (this.wanted !== null && !(!this.id && this.empty))); }
  private get working() { return this.running !== null || this.unsaved || this.adding > 0 || this.aside !== null; }
  private get busy() { return this.holders > 0 || this.working; }
  get inUse() { return this.busy || this.note !== null || this.locked > 0; }
  /** How many more photos fit. */
  get room() { return MEDIA_LIMIT - this.photosIn(this.data).length - this.adding; }

  /** What is sent. A photo that can still be put back is part of it. */
  private get held() { return this.wanted ?? this.saved; }
  private photosIn(data: RecordData) { const { media } = this.target.fields; return media ? mediaIds(data[media]) : []; }
  private withPhotos(photos: string[]): RecordData {
    const { media, layout } = this.target.fields;
    return media ? { [media]: joinMediaIds(photos), ...(layout ? { [layout]: photos.length > 1 ? this.held[layout] ?? "grid" : null } : {}) } : {};
  }

  /** Work out the page after a change to what is held or to the photo set aside. */
  private draw() {
    const { held } = this, aside = this.aside?.id ?? null;
    if (this.drawn.held === held && this.drawn.aside === aside) return;
    this.drawn = { held, aside };
    this.page = aside ? { ...held, [this.target.fields.media!]: joinMediaIds(this.photosIn(held).filter((photo) => photo !== aside)) } : held;
    this.empty = isBlankEntry(this.target.fields, this.page);
  }
  /** Tell the views what there is now. `later` is for a change made while they are being drawn. */
  private show(status = this.state.status, later = false) {
    this.draw();
    const before = this.state, { id, page: data, adding, words, note, over, empty } = this;
    const aside = this.aside?.id ?? null;
    if (before.status === status && before.id === id && before.data === data && before.adding === adding && before.aside === aside && before.words === words && before.note === note && before.over === over) return;
    const reshaped = before.id !== id || this.toldEmpty !== empty || !before.adding !== !adding || !before.note !== !note;
    this.toldEmpty = empty;
    this.state = { status, id, data, adding, aside, words, note, over };
    const tell = () => {
      if (reshaped) this.reshape();
      for (const listener of this.listeners) listener();
    };
    if (later) queueMicrotask(tell); else tell();
  }
  private count(date = this.target.date) { changes.set(date, draftChanges(date) + 1); }
  /** What went wrong stays with the entry until someone has seen it there. */
  say(note: string | null) {
    if (this.gone) return;
    this.note = note;
    this.over = 0;
    if (note !== null) this.register();
    this.show();
  }
  private reshape() {
    shape++;
    for (const watcher of watchers) watcher();
  }
  /** Within reach for as long as something of it has to be kept. */
  private register() {
    const { known, fresh } = deskOf(this.owner);
    if (!this.id) { fresh.add(this); return; }
    fresh.delete(this);
    known.set(nameOf(this.target.extensionId, this.id), this);
  }
  private unregister() {
    const { known, fresh } = deskOf(this.owner);
    fresh.delete(this);
    const name = this.id && nameOf(this.target.extensionId, this.id);
    if (name && known.get(name) === this) known.delete(name);
  }

  /** Keep a change: at once for a tap or a photo, or when typing pauses. `by` is the editor making it. */
  write(patch: RecordData, when: "now" | "soon" = "now", by: object | null = null) {
    if (this.gone) return;
    const { text, template } = this.target.fields;
    this.wanted = { ...this.held, ...patch };
    if (text in patch || (template && template in patch)) this.words = { turn: this.words.turn + 1, by };
    this.count();
    this.register();
    clearTimeout(this.timer);
    this.draw();
    const { status } = this.state;
    // An empty new page has nothing to save, whatever happened to the words that were on it, unless the diary may have them.
    this.show(!this.id && this.empty && !this.sending ? "clean" : this.unsaved && status !== "failed" && status !== "locked" ? "waiting" : status);
    if (!this.unsaved) return;
    this.firstChange ||= Date.now();
    const delay = when === "now" ? 0 : Math.max(0, Math.min(DELAY, this.firstChange + LONGEST_WAIT - Date.now()));
    if (delay) this.timer = setTimeout(() => void this.flush(), delay);
    else void this.flush();
  }

  /* ---------- Photos ---------- */

  /** Photos are on their way: the page is kept until each has arrived. Call the returned function once for each, arrived or not. */
  expect(count: number) {
    if (this.aside && this.photosIn(this.held).length + this.adding + count > MEDIA_LIMIT) this.settlePhoto();
    this.adding += count;
    this.count();
    this.register();
    this.show();
    let left = count;
    return () => {
      if (!left) return;
      left--;
      this.adding--;
      this.show();
      if (this.adding) return;
      for (const done of this.arrivals.splice(0)) done();
      void this.leave();
    };
  }
  /** Returns how many fitted. */
  addPhotos(ids: string[]) {
    if (this.gone || !this.target.fields.media) return 0;
    if (this.aside && this.photosIn(this.held).length + ids.length > MEDIA_LIMIT) this.settlePhoto();
    const photos = this.photosIn(this.held);
    const kept = ids.slice(0, Math.max(0, MEDIA_LIMIT - photos.length));
    if (kept.length) this.write(this.withPhotos([...photos, ...kept]));
    return kept.length;
  }
  /** Leaves the page at once and the diary a little later, so it can be put back. */
  removePhoto(id: string) {
    this.settlePhoto();
    this.aside = { id, timer: setTimeout(() => this.settlePhoto(), UNDO_TIME) };
    this.count();
    this.show();
  }
  returnPhoto() {
    if (this.aside) clearTimeout(this.aside.timer);
    this.aside = null;
    this.show();
    // All that is on a new page that couldn't be saved, so nothing else would send it.
    if (this.unsaved && this.state.status === "clean") { this.show("waiting"); void this.flush(); }
  }
  /** The time to put it back is over. */
  settlePhoto() {
    if (!this.aside) return;
    const { id } = this.aside;
    clearTimeout(this.aside.timer);
    this.aside = null;
    this.write(this.withPhotos(this.photosIn(this.held).filter((photo) => photo !== id)));
  }

  /* ---------- Sending ---------- */

  private run(work: () => Promise<boolean>) {
    return this.running ??= work().finally(() => { this.running = null; if (!this.id && !this.inUse) this.unregister(); });
  }
  /** Send what is waiting. Resolves to whether everything is kept. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    if (this.running) await this.running;
    while (this.going) await this.running;
    return this.unsaved ? this.run(() => this.send()) : true;
  }
  /** "Try again": start the waiting times over. */
  retry() {
    this.attempts = 0;
    return this.flush();
  }
  /** Everything about it is kept: photos on their way, words, and unless it can still be undone a photo taken off. */
  async settle(undo = false) {
    if (!undo) this.settlePhoto();
    while (this.adding && !this.gone) await new Promise<void>((done) => { this.arrivals.push(done); });
    if (!undo && await this.discard()) return true;
    return this.flush();
  }
  private changedIn(data: RecordData) { return Object.fromEntries(Object.entries(data).filter(([name, value]) => !same(value, this.saved[name]))); }

  /**
   * What to send for `page`. With the photos and the words goes what they were made from, so that what
   * another window did to them stays. A field the diary may have from a save without an answer goes again.
   */
  private asking(page: RecordData): Sending {
    const { dateField, date, fields: { media, text } } = this.target, { id, sending } = this;
    const again = id && sending ? Object.keys(sending.changed).map((name) => [name, page[name] ?? null]) : [];
    const changed = id ? { ...Object.fromEntries(again), ...this.changedIn(page) } : { ...page, [dateField]: date };
    const from = id ? this.saved : sending?.page ?? {};
    const was = Object.fromEntries([media, text].filter((name) => name && name in changed).map((name) => [name, from[name!] ?? null]));
    return { page, changed, was: Object.keys(was).length ? { was } : {} };
  }

  private async send(): Promise<boolean> {
    while (this.unsaved) {
      if (this.owner !== account()) { this.forget(); return false; }
      // First as it was, so that it is known what the diary has. What changed since is sent after it.
      const again = this.sending !== null, sending = this.sending ?? this.asking(this.held), { page: data, changed, was } = sending;
      this.firstChange = 0;
      if (!this.attempts) this.show("saving");
      try {
        const { extensionId, collection } = this.target;
        if (!this.id || Object.keys(changed).length) {
          this.sending = sending;
          const record = this.id ? await journalApi.update(extensionId, collection, this.id, changed, was)
            : await journalApi.add(extensionId, collection, changed, { key: this.key, ...was });
          this.sending = null;
          if (!this.id) made++;
          this.id = record.id;
          const { media, text } = this.target.fields;
          const kept = { ...this.saved, ...data, ...record.data };
          // The diary leaves an empty field out, also when it was another window that took off the last photo or word.
          for (const name of [media, text]) if (name && name in changed) kept[name] = record.data[name] ?? null;
          this.settleOn(kept, data);
          this.updatedAt = record.updatedAt ?? new Date().toISOString();
          this.savedAt = Date.now();
          if (!this.gone) this.register();
        }
        this.attempts = 0;
        if (this.wanted === data) this.wanted = null;
      } catch (error) {
        const { status, body } = error as Failure;
        // An answer says that the diary doesn't have it. One that only came the second time may not.
        if (status === 400 || (status !== undefined && !again)) this.sending = null;
        if (this.gone) return false;
        // Being deleted here too: Undo sends it again, and finds out then.
        if (this.paused) return false;
        // Deleted somewhere else while it was being written here: keep the words as a new entry.
        if (status === 404 && body?.error === "not_found" && this.id) { this.startOver(); continue; }
        if (status === 423) { this.show("locked"); return false; }
        // Emptied meanwhile: there is nothing left to save on the new page.
        if (!this.id && this.empty && !this.sending) { this.attempts = 0; this.show("clean"); return true; }
        // The server read it and won't keep it as it is, so sending the same again can't help.
        if (status === 400) {
          if (again && this.wanted !== data) continue;
          this.show("refused");
          return false;
        }
        this.show("failed");
        this.timer = setTimeout(() => void this.flush(), RETRIES[Math.min(this.attempts++, RETRIES.length - 1)]);
        return false;
      }
    }
    if (!this.gone) this.show(this.id ? "saved" : "clean");
    if (this.left && this.empty) void this.leave();
    return true;
  }
  /**
   * The diary has `record` after `sent` was saved. Only what was changed here meanwhile goes on top,
   * so what another window did to the rest of the entry isn't undone by the next save. Words it wrote
   * come onto the page.
   */
  private settleOn(record: RecordData, sent: RecordData) {
    const { text, media } = this.target.fields, had = this.held[text], was = this.saved;
    if (media) this.over += this.photosIn(sent).filter((id) => !this.photosIn(was).includes(id) && !this.photosIn(record).includes(id)).length;
    this.saved = record;
    const later = Object.fromEntries(Object.entries(this.wanted ?? {}).filter(([name, value]) => !same(value, sent[name])));
    if (this.wanted === sent) this.wanted = null;
    else if (this.wanted) this.wanted = { ...record, ...later };
    if (media && this.wanted && media in later) this.wanted[media] = mergeMediaIds(sent[media], later[media], record[media]);
    if (this.wanted && text in later) this.wanted[text] = mergeRichText(sent[text], later[text], record[text]);
    if (!same(this.held[text], had)) this.words = { turn: this.words.turn + 1, by: null };
  }
  /** Its entry is no longer in the diary, so what is written from now on makes a new one. */
  private startOver() {
    this.unregister();
    const { media } = this.target.fields;
    // The entry's photos went with it and can't be used again. Those added since can.
    const photos = media ? mediaIds(mergeMediaIds(this.saved[media], this.held[media], null)) : [];
    if (this.aside && !photos.includes(this.aside.id)) { clearTimeout(this.aside.timer); this.aside = null; }
    this.saved = { ...this.held, ...this.withPhotos(photos) };
    if (this.wanted) this.wanted = this.saved;
    this.sending = null;
    this.draw();
    if (this.empty) this.wanted = null;
    this.id = null;
    this.key = crypto.randomUUID();
    this.savedAt = 0;
    this.count();
    if (this.inUse) this.register();
    this.show(this.unsaved ? "waiting" : "clean");
  }

  /** The page is going away and can't wait for an answer. Sending again later does no harm. */
  sendLast() {
    if (this.aside) {
      const { id } = this.aside;
      clearTimeout(this.aside.timer);
      this.aside = null;
      this.wanted = { ...this.held, ...this.withPhotos(this.photosIn(this.held).filter((photo) => photo !== id)) };
      this.show();
    }
    if (!this.unsaved || this.owner !== account()) return;
    const { extensionId, collection } = this.target;
    const sending = this.asking(this.held), { changed, was } = sending;
    if (this.id && !Object.keys(changed).length) return;
    // The page can also come back.
    if (!this.running) this.sending = sending;
    void (this.id ? journalApi.update(extensionId, collection, this.id, changed, { keepalive: true, ...was })
      : journalApi.add(extensionId, collection, changed, { key: this.key, keepalive: true, ...was })).catch(() => undefined);
  }

  /** Move the entry to another day. */
  move(date: string) {
    this.count();
    this.target.date = date;
    this.write({ [this.target.dateField]: date });
    this.reshape();
    return this.flush();
  }

  /* ---------- Coming and going ---------- */

  /**
   * An editor shows this draft. The returned function says it no longer does. `onEmptied` deletes
   * the entry, with a way back, when all that was on it is a photo that was just taken off.
   */
  readonly hold = (onEmptied?: () => void) => {
    this.holders++;
    this.left = false;
    this.onEmptied = onEmptied;
    this.register();
    return () => {
      this.holders--;
      // React may take the editor off the page and put it straight back.
      setTimeout(() => {
        if (!this.holders) this.say(null);
        void this.leave();
      }, 0);
    };
  };
  /** Nobody is writing in it, and nothing is on its way to it. */
  private get idle() { return !this.holders && !this.gone && !this.paused && !this.adding; }
  /** An entry emptied of everything goes, anything else is saved. */
  private async leave() {
    if (!this.idle) return;
    if (this.aside) {
      if (this.id && this.empty && this.onEmptied) { this.returnPhoto(); this.onEmptied(); return; }
      this.settlePhoto();
    }
    this.left = true;
    // Also when it is empty: another window may have written in it, and then it stays.
    if (!await this.flush() || !this.idle) return;
    if (this.id) await this.discard(); else if (!this.inUse) this.unregister();
  }
  /** Take an entry with nothing on it out of the diary. Resolves to whether it went. */
  private async discard(): Promise<boolean> {
    while (this.running) await this.running;
    if (this.id && this.empty && this.unsaved && !await this.flush()) return false;
    const { id, target: { extensionId, collection, fields } } = this;
    if (!id || !this.empty || !this.usable || this.paused) return false;
    clearTimeout(this.timer);
    this.going = true;
    return this.run(async () => {
      try {
        await journalApi.remove(extensionId, collection, id);
      } catch (error) {
        if ((error as Failure).status !== 404) {
          // It is still there, so at least what was on it goes.
          if (this.unsaved) this.timer = setTimeout(() => void this.flush(), RETRIES[0]);
          return false;
        }
      } finally {
        this.going = false;
      }
      if (this.gone) return true;
      this.startOver();
      // A page someone starts again is theirs, whoever wrote the entry that was on it.
      const theirs: RecordData = {};
      for (const [name, value] of [[fields.author, "you"], [fields.status, null], [fields.recap, null]] as const) if (name && this.held[name]) theirs[name] = value;
      if (this.wanted) this.wanted = { ...this.wanted, ...theirs }; else this.saved = { ...this.saved, ...theirs };
      this.show();
      return true;
    });
  }

  /** What a list from the server says, unless that is older or something here isn't saved. An open page takes only what is newer. */
  adopt(date: string, record: DraftRecord) {
    if (this.working || this.paused || (record.updatedAt && this.updatedAt && record.updatedAt < this.updatedAt)) return;
    if (this.holders && !((record.updatedAt ?? "") > this.updatedAt)) return;
    const { text, template } = this.target.fields, before = this.saved;
    this.saved = record.data;
    this.updatedAt = record.updatedAt ?? "";
    this.target.date = date;
    // The words on the page, and the caret in them, are left alone unless they changed.
    if (!same(before[text], record.data[text]) || (template && !same(before[template], record.data[template]))) this.words = { turn: this.words.turn + 1, by: null };
    this.show("clean", true);
  }
  /** Read an open entry again: another window, or a phone, may have written in it. */
  async refresh() {
    if (!this.id || !this.holders || this.working || !this.usable) return;
    const { extensionId, collection, date } = this.target;
    const record = (await journalApi.day(extensionId, collection, date).catch(() => [])).find(({ id }) => id === this.id);
    if (record && this.usable) this.adopt(this.target.date, record);
  }
  /** Whether a list for its day should have it, though the server's doesn't yet. */
  get missing() { return this.id ? this.inUse || Date.now() - this.savedAt < JUST_SAVED : this.unsaved || this.pending; }

  /** Deleted with a way back: nothing is sent until Undo. */
  pause() {
    this.paused = true;
    // All that was on the page is a photo just taken off. Undo gives back the entry, so it gives back that too.
    if (this.empty) this.returnPhoto();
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
    if (this.aside) clearTimeout(this.aside.timer);
    this.aside = null;
    this.note = null;
    this.count();
    this.unregister();
    for (const done of [...this.arrivals.splice(0), ...this.openings.splice(0)]) done();
    this.reshape();
  }
  private woken() { return new Promise<void>((done) => { if (this.usable) this.openings.push(done); else done(); }); }
  /** Resolves when a locked diary has been opened again, to whether this can still be written in. It stays within reach until then, so that the page shown after the PIN is this one. */
  async opened() {
    if (!this.usable) return false;
    this.locked++;
    this.register();
    await this.woken();
    this.locked--;
    return this.usable;
  }
  /** Waits before a photo is sent again after the connection failed. Resolves to false once that was tried often enough. */
  async again(attempt: number) {
    if (attempt >= RETRIES.length) return false;
    await Promise.race([this.woken(), new Promise((resolve) => setTimeout(resolve, RETRIES[attempt]))]);
    return true;
  }
  /** The diary is open, or the connection is back. */
  wake() {
    for (const done of this.openings.splice(0)) done();
    if (this.unsaved) void this.retry();
  }
}

/**
 * The draft for an entry that is already in the diary: always the same one, so no two views can save
 * over each other. Words still being saved win over what a list says, and so does a save this page
 * made after the list was read.
 */
export function draftFor(target: DraftTarget, record: DraftRecord): EntryDraft {
  const { known } = desk();
  const name = nameOf(target.extensionId, record.id);
  const mine = known.get(name);
  if (mine) { mine.adopt(target.date, record); return mine; }
  const draft = new EntryDraft(target, record);
  known.set(name, draft);
  return draft;
}
/** Entries for a day that a list from the server may not have yet: unsaved ones, and ones saved a moment ago. */
export function draftsMissingFrom({ extensionId, date }: DraftTarget, listed: ReadonlySet<string>): EntryDraft[] {
  return of(extensionId).filter((draft) => draft.target.date === date && !(draft.entryId && listed.has(draft.entryId)) && draft.missing);
}
const of = (extensionId?: string) => { const { known, fresh } = desk(); return [...fresh, ...known.values()].filter((draft) => !extensionId || draft.target.extensionId === extensionId); };
export const draftById = (extensionId: string, id: string) => desk().known.get(nameOf(extensionId, id));
/** Keep everything that is waiting, photos on their way too, before a lock would refuse it. */
export async function settleDrafts(extensionId: string) {
  await Promise.race([Promise.all(of(extensionId).map((draft) => draft.settle())), new Promise((resolve) => setTimeout(resolve, LOCK_WAIT))]);
}
/** Resolves when what was changed on these days is in the diary, however long a photo takes. A photo that can still be put back is left alone. */
export async function settleDays(extensionId: string, days: ReadonlySet<string>) {
  await Promise.all(of(extensionId).map((draft) => (days.has(draft.target.date) ? draft.settle(true) : draft.flush())));
}
/** The diary is locked: keep only what still has to be saved. */
export function clearKept(extensionId: string) {
  const { known } = desk();
  for (const [name, draft] of known) if (draft.target.extensionId === extensionId && !draft.inUse) known.delete(name);
}
/** After an unlock, or when the connection is back: send what couldn't be saved. */
export function resumeDrafts(extensionId?: string) {
  for (const draft of of(extensionId)) draft.wake();
}

if (typeof window !== "undefined") {
  const flushAll = () => { for (const draft of of()) if (draft.unsaved && draft.getState().status !== "refused") void draft.flush(); };
  // Closing the desktop window hides it, and quitting then ends the page without a warning, so
  // words are saved as soon as attention leaves the window.
  window.addEventListener("blur", flushAll);
  window.addEventListener("online", () => resumeDrafts());
  // Until attention is back, the same entry can be written in elsewhere.
  const catchUp = () => { for (const draft of of()) void draft.refresh(); };
  window.addEventListener("focus", catchUp);
  let away: ReturnType<typeof setTimeout> | undefined;
  document.addEventListener("visibilitychange", () => {
    clearTimeout(away);
    if (document.visibilityState !== "hidden") { catchUp(); return; }
    flushAll();
    // A glance at another window leaves a removed photo's Undo alone.
    away = setTimeout(() => { for (const draft of of()) draft.settlePhoto(); }, AWAY);
  });
  window.addEventListener("pagehide", () => { for (const draft of of()) draft.sendLast(); });
}
