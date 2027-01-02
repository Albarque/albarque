import { readAccess, type AlbaAccess } from "@/lib/extensions/access";
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import type { DateRange, ExtensionCollection, ExtensionManifest, RecordFilter } from "@/lib/extensions/manifest";
import { addDays, checkRecord, cleanSender, matchText, rangeEnd, rangeStart, tidyVocabulary, vocabularyOf, type RecordData } from "@/lib/extensions/records";
import { mergeMediaIds, mergeRichText } from "@/lib/extensions/journal";
import { effectiveManifest, optionCollections, optionKey } from "@/lib/extensions/options";
import type { TipsState } from "@/lib/extensions/option-tips";
import { companionSettings, companionState, type CompanionSettings, type CompanionState } from "@/lib/extensions/companion";
import { catalogExtension } from "./catalog";
import { recordMedia, removeUnusedMedia } from "./media";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { currencyDigits, originalAfterEdit } from "@/lib/extensions/ledger";
import { recordRules } from "@/lib/extensions/record-rules";
export type ExtensionInstall = {
  extensionId: string;
  version: string;
  schemaVersion: number;
  enabled: boolean;
  pinned: boolean;
  pinOrder: number;
  grantedPermissions: string[];
  settings: { access?: AlbaAccess; pendingSetup?: boolean; timeZone?: string; mail?: ExtensionMailState; companion?: CompanionSettings; companionRevision?: number; companionState?: CompanionState; lock?: ExtensionLock; lockSummary?: { enabled: boolean; minutes: number }; tips?: TipsState };
  installedAt: string;
};
/** What the mail matcher keeps between runs: when it started watching (`since`), how far it has read, and what happened last. */
/**
 * `locked`: statements whose PDF needs a password; reading them again saves records.
 * `extrasLocked`: locked statements found by an extras-only scan (older mail read only for
 * bill suggestions); reading them again must never save records.
 */
export type ExtensionMailState = { since?: string; cursor?: string; locked?: { sender: string; messages: string[] }[]; extrasLocked?: { sender: string; messages: string[] }[]; pdfPasswords?: Record<string, string>; lastCheckedAt?: string; imported?: number; error?: string | null; dismissedSenders?: string[] };
/**
 * A PIN lock on an extension's pages. `pin` and `recovery` are scrypt hashes;
 * `epoch` goes up on every change, which ends every unlocked session at once.
 */
export type ExtensionLock = { pin: string; recovery: string; minutes: number; epoch: number; failures: number; blockedUntil?: string };
export type StoredRecord = { id: string; collection: string; data: RecordData; source: Record<string, unknown> | null; createdAt: string; updatedAt: string };
type InstallRow = {
  extension_id: string; version: string; schema_version: number; enabled: boolean; pinned: boolean; pin_order: number;
  granted_permissions: string[] | null; settings: Record<string, unknown> | null; installed_at: string;
};
type RecordRow = { id: string; collection: string; data: RecordData; source: Record<string, unknown> | null; created_at: string; updated_at: string };
const INSTALL_COLUMNS = "extension_id,version,schema_version,enabled,pinned,pin_order,granted_permissions,settings,installed_at";
const RECORD_COLUMNS = "id,collection,data,source,created_at,updated_at";
/** The most records one read returns; charts and lists never need more. */
export const RECORD_READ_LIMIT = 2000;
/** Records one extension may keep for one user. */
export const RECORD_LIMIT = 50_000;
/** Records deleted in one statement. Their ids go in the address of the request, which can't be much longer. */
const DELETE_CHUNK = 200;
export class ExtensionError extends Error {
  constructor(readonly code: "not_installed" | "needs_consent" | "disabled" | "invalid" | "not_found" | "limit" | "unavailable" | "locked", readonly problems: string[] = []) {
    super(code === "invalid" ? `EXTENSION_INVALID_INPUT: ${problems.join("; ")}` : `EXTENSION_${code.toUpperCase()}`);
  }
}
function installFromRow(row: InstallRow): ExtensionInstall {
  return {
    extensionId: row.extension_id, version: row.version, schemaVersion: row.schema_version, enabled: row.enabled,
    pinned: row.pinned, pinOrder: row.pin_order, grantedPermissions: row.granted_permissions ?? [],
    settings: {
      ...(row.settings?.access !== undefined ? { access: readAccess(row.settings.access) } : {}),
      ...(row.settings?.pendingSetup === true ? { pendingSetup: true } : {}),
      ...(typeof row.settings?.timeZone === "string" ? { timeZone: row.settings.timeZone } : {}),
      ...(row.settings?.mail && typeof row.settings.mail === "object" ? { mail: row.settings.mail as ExtensionMailState } : {}),
      ...(row.settings?.companion ? { companion: companionSettings(row.settings.companion) } : {}),
      ...(typeof row.settings?.companionRevision === "number" ? { companionRevision: row.settings.companionRevision } : {}),
      ...(row.settings?.companionState ? { companionState: companionState(row.settings.companionState) } : {}),
      ...(isLock(row.settings?.lock) ? { lock: row.settings.lock } : {}),
      ...(row.settings?.tips && typeof row.settings.tips === "object" ? { tips: tipsState(row.settings.tips) } : {}),
    },
    installedAt: row.installed_at,
  };
}
function tipsState(value: unknown): TipsState {
  const v = value as Record<string, unknown>;
  const dismissed = v.dismissed && typeof v.dismissed === "object" ? Object.fromEntries(Object.entries(v.dismissed as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && /^\d{4}-\d{2}$/.test(e[1]))) : {};
  return {
    ...(typeof v.month === "string" && /^\d{4}-\d{2}$/.test(v.month) ? { month: v.month } : {}),
    ...(Array.isArray(v.ids) ? { ids: v.ids.filter((id): id is string => typeof id === "string") } : {}),
    dismissed,
  };
}
function isLock(value: unknown): value is ExtensionLock {
  const lock = value as ExtensionLock | null;
  return Boolean(lock && typeof lock.pin === "string" && typeof lock.recovery === "string" && typeof lock.epoch === "number");
}
function recordFromRow(row: RecordRow): StoredRecord {
  return { id: row.id, collection: row.collection, data: row.data, source: row.source, createdAt: row.created_at, updatedAt: row.updated_at };
}
export async function listInstalls(userId: string, db: SupabaseClient = createSupabaseAdmin()): Promise<ExtensionInstall[]> {
  const { data, error } = await db.from("extension_installs").select(INSTALL_COLUMNS).eq("user_id", userId).order("pin_order").order("installed_at");
  if (error) throw new ExtensionError("unavailable");
  return ((data ?? []) as InstallRow[]).map(installFromRow);
}
export async function getInstall(userId: string, extensionId: string, db: SupabaseClient = createSupabaseAdmin()) {
  const { data, error } = await db.from("extension_installs").select(INSTALL_COLUMNS).eq("user_id", userId).eq("extension_id", extensionId).maybeSingle();
  if (error) throw new ExtensionError("unavailable");
  return data ? installFromRow(data as InstallRow) : undefined;
}
const queues = new Map<string, Promise<unknown>>();
/** Runs work for one key after the work queued before it, in this server process. */
export function oneAtATime<T>(key: string, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).catch(() => undefined).then(work);
  queues.set(key, run);
  void run.catch(() => undefined).finally(() => { if (queues.get(key) === run) queues.delete(key); });
  return run;
}
/** Install, or re-grant after an update: records the permissions the user agreed to. */
export async function installExtension(userId: string, manifest: ExtensionManifest, options: { timeZone?: string; pin?: boolean; fresh?: ExtensionInstall["settings"] }, db: SupabaseClient = createSupabaseAdmin()) {
  const existing = await getInstall(userId, manifest.id, db);
  const columns = { version: manifest.version, schema_version: manifest.schemaVersion, granted_permissions: [...manifest.permissions] };
  if (existing && options.fresh) throw new ExtensionError("needs_consent");
  if (existing) return updateSettings(userId, manifest.id, db, (current) => ({ ...current, ...(options.timeZone ? { timeZone: options.timeZone } : {}) }), columns);
  const installs = await listInstalls(userId, db);
  const row = {
    user_id: userId, extension_id: manifest.id, ...columns, updated_at: new Date().toISOString(),
    enabled: !options.fresh?.pendingSetup, pinned: options.pin ?? false, pin_order: installs.length,
    settings: { ...options.fresh, ...(options.timeZone ? { timeZone: options.timeZone } : {}) },
  };
  // Insert only: if another request installed it meanwhile (and the user may have set a lock since),
  // that row is kept and this becomes a counted update instead of an overwrite.
  const { data, error } = await db.from("extension_installs").upsert(row, { onConflict: "user_id,extension_id", ignoreDuplicates: true }).select(INSTALL_COLUMNS);
  if (error) throw new ExtensionError("unavailable");
  if (data?.length) return installFromRow(data[0] as InstallRow);
  if (options.fresh) throw new ExtensionError("needs_consent");
  return updateSettings(userId, manifest.id, db, (current) => ({ ...current, ...(options.timeZone ? { timeZone: options.timeZone } : {}) }), columns);
}
export async function updateInstall(userId: string, extensionId: string, patch: Partial<Pick<ExtensionInstall, "enabled" | "pinned" | "pinOrder">> & { timeZone?: string }, db: SupabaseClient = createSupabaseAdmin()) {
  const row: Record<string, unknown> = {};
  if (patch.enabled !== undefined) row.enabled = patch.enabled;
  if (patch.pinned !== undefined) row.pinned = patch.pinned;
  if (patch.pinOrder !== undefined) row.pin_order = patch.pinOrder;
  const companionEnabledChanged = patch.enabled !== undefined && Boolean(catalogExtension(extensionId)?.companion);
  if (patch.timeZone || companionEnabledChanged) return updateSettings(userId, extensionId, db, (current) => ({
    ...current,
    ...(patch.timeZone ? { timeZone: patch.timeZone } : {}),
    ...(companionEnabledChanged ? { companionRevision: (current.companionRevision ?? 0) + 1 } : {}),
  }), row);
  const existing = await getInstall(userId, extensionId, db);
  if (!existing) throw new ExtensionError("not_installed");
  const { data, error } = await db.from("extension_installs").update({ ...row, updated_at: new Date().toISOString() }).eq("user_id", userId).eq("extension_id", extensionId).select(INSTALL_COLUMNS).single();
  if (error || !data) throw new ExtensionError("unavailable");
  return installFromRow(data as InstallRow);
}
/**
 * Rewrite an install's settings from its current ones. Every settings write bumps a revision number
 * kept in the settings (`rev`), and a write only lands if the revision is still the one it read
 * (compare-and-set), retrying on a fresh read. So a background run can't put back a lock the user
 * just changed, or the other way round, however close together the two writes are.
 */
export async function updateSettings(userId: string, extensionId: string, db: SupabaseClient, build: (settings: ExtensionInstall["settings"], install: ExtensionInstall) => ExtensionInstall["settings"] | undefined | Promise<ExtensionInstall["settings"] | undefined>, columns: Record<string, unknown> = {}, installedAt?: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: row, error: readError } = await db.from("extension_installs").select(INSTALL_COLUMNS).eq("user_id", userId).eq("extension_id", extensionId).maybeSingle();
    if (readError) throw new ExtensionError("unavailable");
    // With installedAt, only that install: one put back since counts as not installed.
    if (!row || (installedAt !== undefined && (row as InstallRow).installed_at !== installedAt)) throw new ExtensionError("not_installed");
    const rev = settingsRevision((row as InstallRow).settings);
    const install = installFromRow(row as InstallRow);
    const next = await build(install.settings, install);
    if (!next) return install;
    const settings = { ...next, rev: rev + 1 };
    // installed_at pins the write to the install that was read: a reinstall starts its revisions again.
    const query = db.from("extension_installs").update({ ...columns, settings, updated_at: new Date().toISOString() }).eq("user_id", userId).eq("extension_id", extensionId).eq("installed_at", (row as InstallRow).installed_at);
    const { data, error } = await (rev ? query.eq("settings->>rev", String(rev)) : query.is("settings->>rev", null)).select(INSTALL_COLUMNS);
    if (error) throw new ExtensionError("unavailable");
    if (data?.length) return installFromRow(data[0] as InstallRow);
  }
  throw new ExtensionError("unavailable");
}
/** The settings revision: 0 before the first counted write. */
export const settingsRevision = (settings: Record<string, unknown> | null | undefined) => {
  const rev = settings?.rev;
  return typeof rev === "number" && Number.isSafeInteger(rev) && rev > 0 ? rev : 0;
};
/** Change only the lock generation the caller observed. Returning undefined skips the write. */
export async function updateLock(userId: string, install: ExtensionInstall, change: (current: ExtensionLock | undefined) => ExtensionLock | null | undefined | Promise<ExtensionLock | null | undefined>, db: SupabaseClient = createSupabaseAdmin()) {
  const expected = install.settings.lock;
  return updateSettings(userId, install.extensionId, db, async ({ lock: current, ...rest }) => {
    if (expected?.epoch !== current?.epoch || expected?.pin !== current?.pin || expected?.recovery !== current?.recovery) {
      throw new ExtensionError("locked");
    }
    const next = await change(current);
    return next === undefined ? undefined : next === null ? rest : { ...rest, lock: next };
  }, {}, install.installedAt);
}
/** Change the companion settings (patch) and the server's run state (state) of one install. */
export async function saveCompanion(userId: string, extensionId: string, change: { patch?: Partial<CompanionSettings>; state?: CompanionState }, db: SupabaseClient = createSupabaseAdmin(), installedAt?: string) {
  return updateSettings(userId, extensionId, db, (current) => ({
    ...current,
    ...(change.patch ? { companion: { ...companionSettings(current.companion), ...change.patch,
      // The in-diary switch grants future entries only. Including older
      // entries is a separate choice in extension setup.
      ...(change.patch.chatSearch && !current.companion?.chatSearch ?
        { chatReadingSince: new Date().toISOString() } : {}),
      ...(change.patch.learning && current.companion?.learning === false ? { readingSince: new Date().toISOString() } : {}),
    }, companionRevision: (current.companionRevision ?? 0) + 1 } : {}),
    ...(change.state ? { companionState: { ...current.companionState, ...change.state } } : {}),
  }), {}, installedAt);
}
/** Remove the install. With deleteData, its records go too, at once. */
export async function uninstallExtension(userId: string, extensionId: string, deleteData: boolean, db: SupabaseClient = createSupabaseAdmin()) {
  const manifest = catalogExtension(extensionId);
  if (deleteData) {
    const media = manifest?.collections.some((c) => c.fields.some((f) => f.type === "media"))
      ? (await new ExtensionRecords(userId, manifest, db).all()).flatMap((r) => recordMedia(manifest, r.collection, r.data))
      : [];
    const { error } = await db.from("extension_records").delete().eq("user_id", userId).eq("extension_id", extensionId);
    if (error) throw new ExtensionError("unavailable");
    await removeUnusedMedia(userId, extensionId, media, db);
  }
  const { error } = await db.from("extension_installs").delete().eq("user_id", userId).eq("extension_id", extensionId);
  if (error) throw new ExtensionError("unavailable");
}
/** Records of one extension: the scope every record action works inside. */
export class ExtensionRecords {
  /** The manifest with the user's own options folded in (see loadOptions). */
  manifest: ExtensionManifest;
  private rules?: Map<string, string>;

  constructor(
    readonly userId: string,
    readonly base: ExtensionManifest,
    readonly db: SupabaseClient = createSupabaseAdmin(),
  ) {
    this.manifest = base;
  }

  /** Fold the user's added, renamed and hidden options into `manifest`. */
  async loadOptions() {
    const owners = optionCollections(this.base);
    const vocab = this.base.collections.filter((c) => c.fields.some((f) => f.vocabulary));
    if (!owners.size && !vocab.length) return this.manifest;
    const rows = new Map<string, RecordData[]>();
    for (const id of owners.keys()) rows.set(id, (await this.list(id, { limit: 200 })).map((r) => r.data));
    let manifest = effectiveManifest(this.base, rows);
    // Vocabulary values in use over the last year, so the model and saves reuse them. Only values
    // the user stands behind: entries told in chat or typed in, and corrections remembered per shop.
    // A value read out of an email or a file is someone else's text and never reaches the prompts.
    const learn = this.base.learn;
    const rules = learn && vocab.some((c) => c.id === learn.collection) ? (await this.list(learn.rules, { limit: RECORD_READ_LIMIT })).map((r) => r.data) : [];
    for (const c of vocab) {
      const recent = (await this.list(c.id, c.dateField ? { from: addDays(new Date().toISOString().slice(0, 10), -365) } : {}))
        .filter((r) => !["mail", "import"].includes(String(r.source?.kind))).map((r) => r.data);
      const remembered = (name: string) => (learn?.collection === c.id ? rules.filter((r) => r.field === name).map((r) => ({ [name]: r.value })) : []);
      manifest = { ...manifest, collections: manifest.collections.map((x) => (x.id !== c.id ? x : {
        ...x, fields: x.fields.map((f) => (f.vocabulary ? { ...f, used: vocabularyOf([...recent, ...remembered(f.name)], f.name) } : f)),
      })) };
    }
    this.manifest = manifest;
    return this.manifest;
  }

  /** Vocabulary fields tidied and spelled like a value already in use. */
  private tidy(collection: ExtensionCollection, data: RecordData) {
    for (const f of collection.fields) if (f.vocabulary && typeof data[f.name] === "string") data[f.name] = tidyVocabulary(data[f.name], f.used) as string;
    return data;
  }

  /** The key a new option is saved under: an existing option with the same name (any case) keeps its key. */
  private optionKeyFor(collectionId: string, value: RecordData) {
    const fields = optionCollections(this.base).get(collectionId) ?? [];
    const existing = fields.flatMap(({ collection, field }) => {
      const f = this.collection(collection).fields.find((x) => x.name === field);
      return (f?.options ?? []).map((o) => ({ key: o, label: f?.optionLabels?.[o]?.en ?? o }));
    });
    const wanted = optionKey(value.key) || optionKey(value.name);
    const lower = wanted.toLowerCase();
    return existing.find((o) => o.key.toLowerCase() === lower || o.label.toLowerCase() === lower)?.key ?? wanted;
  }

  /** What an imported record will look like once remembered corrections apply (for duplicate checks). */
  async withLearned(collectionId: string, value: RecordData) {
    return this.manifest.learn?.collection === collectionId ? { ...value, ...(await this.learned(value)) } : value;
  }

  /** The remembered values of the learned fields for this record's key text, by field. */
  private async learned(value: RecordData) {
    const learn = this.manifest.learn!;
    const match = matchText(value[learn.key]);
    if (!match) return {};
    // A rule names its field; rules from before `also` existed are for the main field.
    if (!this.rules) this.rules = new Map((await this.list(learn.rules, { limit: RECORD_READ_LIMIT }))
      .map((r) => [`${typeof r.data.field === "string" && r.data.field ? r.data.field : learn.field}\u0000${String(r.data.match)}`, String(r.data.value)]));
    const found: RecordData = {};
    for (const name of [learn.field, ...(learn.also ?? [])]) {
      if (name === "income_source" && value.kind !== "income") continue;
      if ((name === "category" || name === "tag") && (value.kind === "income" || value.kind === "transfer")) continue;
      // Money back from a shop stays a refund, whatever its purchases are remembered as.
      if (name === "kind" && (value.kind === "income" || value.kind === "transfer" || Number(value.amount) < 0)) continue;
      const remembered = this.rules.get(`${name}\u0000${match}`);
      const field = this.collection(learn.collection).fields.find((f) => f.name === name);
      if (remembered && (field?.options?.includes(remembered) || (field?.type === "string" && field.vocabulary))) found[name] = remembered;
    }
    return found;
  }

  collection(id: string): ExtensionCollection {
    const found = this.manifest.collections.find((c) => c.id === id);
    if (!found) throw new ExtensionError("invalid", [`unknown collection ${id}`]);
    return found;
  }

  private scoped() {
    return this.db.from("extension_records");
  }

  private dateOf(collection: ExtensionCollection, data: RecordData) {
    if (!collection.dateField) return null;
    const value = data[collection.dateField];
    return typeof value === "string" ? value.slice(0, 10) : null;
  }

  keyedId(key: string) {
    return `rec_${createHash("sha256").update(`${this.userId}\0${this.manifest.id}\0${key}`).digest("hex").slice(0, 24)}`;
  }

  /** First writer wins: a retry must not reopen a dismissed suggestion or send a second alert. */
  async insertOnce(collectionId: string, input: RecordData, key: string, source?: Record<string, unknown>) {
    return this.insertInternal(collectionId, input, { key, source, ignoreDuplicate: true });
  }

  /** Extra rules an Official extension adds to its records (see record-rules.ts). */
  private checkRules(collection: string, data: RecordData): RecordData {
    const rules = recordRules(this.manifest.id);
    const problems = rules?.check?.(collection, data) ?? [];
    if (problems.length) throw new ExtensionError("invalid", problems);
    return rules?.prepare?.(collection, data) ?? data;
  }

  private async checkPatchRules(collection: string, current: RecordData, patch: RecordData) {
    const problems = await recordRules(this.manifest.id)?.checkPatch?.(collection, current, patch, (c, id) => this.get(c, id)) ?? [];
    if (problems.length) throw new ExtensionError("invalid", problems);
  }

  /**
   * Add a record. A single-record collection keeps one row, which this replaces.
   * `key` makes the write idempotent: the same key always writes the same row,
   * so a retried chat turn does not log a meal twice. With `was` too, one already written is changed
   * as `update` does, so what was added to it since stays.
   */
  async insert(collectionId: string, input: unknown, options: { key?: string; source?: Record<string, unknown>; defaults?: RecordData; was?: RecordData; beforeWrite?: () => Promise<void> } = {}): Promise<StoredRecord> {
    // A single record is read, merged and written whole, so its saves run one at a time.
    if (this.collection(collectionId).single) return (await this.singleWrite(collectionId, () => this.insertInternal(collectionId, input, options)))!;
    return (await this.insertInternal(collectionId, input, options))!;
  }

  private singleWrite<T>(collectionId: string, work: () => Promise<T>) {
    return oneAtATime(`single:${this.userId}:${this.manifest.id}:${collectionId}`, work);
  }

  private async insertInternal(collectionId: string, input: unknown, options: { key?: string; source?: Record<string, unknown>; defaults?: RecordData; was?: RecordData; ignoreDuplicate?: boolean; beforeWrite?: () => Promise<void> }) {
    const collection = this.collection(collectionId);
    const owners = optionCollections(this.base);
    let prepared = input;
    if (owners.has(collectionId) && prepared && typeof prepared === "object") {
      // An option is stored under its key, so adding "Social" twice, or hiding a built-in, updates one row.
      const key = this.optionKeyFor(collectionId, prepared as RecordData);
      if (!key) throw new ExtensionError("invalid", ["name is required"]);
      prepared = { hidden: false, ...(prepared as RecordData), key };
      const scope = collectionId === "income_categories" ? "income-option:" : "option:";
      options = { ...options, key: `${scope}${key.toLowerCase()}` };
    }
    // A single record (settings) keeps fields a save leaves out, so saving the currency from a
    // chat can't quietly turn limit alerts back on.
    const current = collection.single ? await this.single(collectionId) : undefined;
    if (current && prepared && typeof prepared === "object" && !Array.isArray(prepared)) prepared = { ...current.data, ...(prepared as RecordData) };
    const checked = checkRecord(collection, prepared, { defaults: options.defaults });
    if (!checked.ok) throw new ExtensionError("invalid", checked.problems);
    this.tidy(collection, checked.value);
    const learn = this.manifest.learn;
    if (learn?.collection === collectionId && ["mail", "import"].includes(String(options.source?.kind))) {
      Object.assign(checked.value, await this.learned(checked.value));
    }
    const senders = this.manifest.mail?.senders;
    if (senders?.collection === collectionId) {
      const address = cleanSender(checked.value[senders.field]);
      if (!address) throw new ExtensionError("invalid", [`${senders.field} must be an email address, or @domain for a whole domain`]);
      checked.value[senders.field] = address;
    }
    await this.checkPatchRules(collectionId, checked.value, checked.value);
    if (current) {
      if (options.beforeWrite) await options.beforeWrite();
      return this.write(current.id, collection, checked.value, options.source, current.createdAt);
    }
    const count = await this.scoped().select("id", { count: "exact", head: true }).eq("user_id", this.userId).eq("extension_id", this.manifest.id);
    if ((count.count ?? 0) >= RECORD_LIMIT) throw new ExtensionError("limit");
    const id = options.key
      ? this.keyedId(options.key)
      : `rec_${randomUUID().replace(/-/g, "").slice(0, 24)}`;
    if (options.beforeWrite) await options.beforeWrite();
    if (options.key && options.was && await this.get(collectionId, id)) return this.update(collectionId, id, input, { was: options.was });
    const saved = options.ignoreDuplicate
      ? await this.writeOnce(id, collection, checked.value, options.source)
      : await this.write(id, collection, checked.value, options.source);
    await this.afterWrite(collectionId);
    return saved;
  }

  async importOnce(collectionId: string, data: RecordData, options: { key: string; source: Record<string, unknown>; defaults: RecordData }) {
    return this.insertInternal(collectionId, data, { ...options, ignoreDuplicate: true });
  }

  private async writeOnce(id: string, collection: ExtensionCollection, value: RecordData, source?: Record<string, unknown>) {
    value = this.checkRules(collection.id, value);
    const { data, error } = await this.scoped().upsert({
      id, user_id: this.userId, extension_id: this.manifest.id, collection: collection.id,
      data: value, record_date: this.dateOf(collection, value), source: source ?? null,
    }, { onConflict: "id", ignoreDuplicates: true }).select(RECORD_COLUMNS);
    if (error) throw new ExtensionError("unavailable");
    return data?.[0] ? recordFromRow(data[0] as RecordRow) : undefined;
  }

  /** Records that used a deleted option of the user's move to the field's fallback. */
  private async retireOption(owners: { collection: string; field: string }[], key: string) {
    for (const { collection, field } of owners) {
      const base = this.base.collections.find((c) => c.id === collection)?.fields.find((f) => f.name === field);
      const fallback = base?.custom?.fallback;
      if (!fallback || base?.options?.includes(key)) continue;
      for (const record of (await this.all()).filter((r) => r.collection === collection && r.data[field] === key)) {
        await this.update(collection, record.id, { [field]: fallback }, { learn: false }).catch(() => undefined);
      }
    }
  }

  private async afterWrite(collectionId: string) {
    if (optionCollections(this.base).has(collectionId)) await this.loadOptions();
    if (this.manifest.learn?.rules === collectionId) this.rules = undefined;
  }

  private async write(id: string, collection: ExtensionCollection, value: RecordData, source?: Record<string, unknown>, createdAt?: string) {
    value = this.checkRules(collection.id, value);
    const now = new Date().toISOString();
    const { data, error } = await this.scoped().upsert({
      id, user_id: this.userId, extension_id: this.manifest.id, collection: collection.id, data: value,
      record_date: this.dateOf(collection, value), source: source ?? null, updated_at: now, ...(createdAt ? { created_at: createdAt } : {}),
    }, { onConflict: "id" }).select(RECORD_COLUMNS).single();
    if (error || !data) throw new ExtensionError("unavailable");
    return recordFromRow(data as RecordRow);
  }

  async get(collectionId: string, id: string) {
    const { data, error } = await this.scoped().select(RECORD_COLUMNS).eq("user_id", this.userId).eq("extension_id", this.manifest.id).eq("collection", collectionId).eq("id", id).maybeSingle();
    if (error) throw new ExtensionError("unavailable");
    return data ? recordFromRow(data as RecordRow) : undefined;
  }

  async update(collectionId: string, id: string, patch: unknown, options: { learn?: boolean; was?: RecordData } = {}) {
    if (this.collection(collectionId).single) return this.singleWrite(collectionId, () => this.updateInternal(collectionId, id, patch, options));
    // Two changes to one record at the same moment: the second starts from what the first saved.
    return oneAtATime(`record:${this.userId}:${this.manifest.id}:${id}`, () => this.updateInternal(collectionId, id, patch, options));
  }

  private async updateInternal(collectionId: string, id: string, patch: unknown, options: { learn?: boolean; was?: RecordData }) {
    const collection = this.collection(collectionId);
    const current = typeof id === "string" ? await this.get(collectionId, id) : undefined;
    if (!current) throw new ExtensionError("not_found");
    const checkedPatch = checkRecord(collection, patch, { partial: true });
    if (!checkedPatch.ok) throw new ExtensionError("invalid", checkedPatch.problems);
    this.tidy(collection, checkedPatch.value);
    const sentMedia = recordMedia(this.manifest, collectionId, checkedPatch.value);
    for (const { name, type } of collection.fields) {
      const merge = type === "media" ? mergeMediaIds : type === "richtext" ? mergeRichText : undefined;
      if (merge && name in checkedPatch.value && options.was && name in options.was) checkedPatch.value[name] = merge(options.was[name], checkedPatch.value[name], current.data[name]);
    }
    await this.checkPatchRules(collectionId, current.data, checkedPatch.value);
    if (this.manifest.id === EXPENSE_BOOK && collectionId === "expenses" && checkedPatch.value.original_currency) {
      const stored = (await this.single("settings"))?.data.currency;
      // Older settings may hold the code as it was typed, such as "usd".
      const home = typeof stored === "string" ? stored.trim().toUpperCase() : "";
      if (!home || checkedPatch.value.currency !== home) throw new ExtensionError("needs_consent");
      // The owner confirms their share. Keep the other shares and total in the same unit.
      if (current.data.paid != null || current.data.owed != null) {
        if (!current.data.amount) throw new ExtensionError("invalid", ["Resolve a zero-share split first."]);
        const digits = currencyDigits(home) ?? 2, amount = Number(checkedPatch.value.amount), before = Number(current.data.owed ?? 0);
        const whole = Number(current.data.paid ?? Number(current.data.amount) + before);
        // The others may have paid part of it back already.
        const all = Math.abs(whole - Number(current.data.amount) - before) < 1e-6, given = checkedPatch.value.paid;
        checkedPatch.value.original_paid = whole;
        const rate = typeof given === "number" ? given / whole : amount / Number(current.data.amount);
        const owed = Number((all && typeof given === "number" ? given - amount : before * rate).toFixed(digits));
        checkedPatch.value.owed = owed;
        checkedPatch.value.paid = typeof given === "number" ? given : Number((all ? amount + owed : whole * rate).toFixed(digits));
      }
    } else if (this.manifest.id === EXPENSE_BOOK && collectionId === "expenses" && current.data.original_currency) {
      Object.assign(checkedPatch.value, originalAfterEdit(current.data, checkedPatch.value, String((await this.single("settings"))?.data.currency ?? "").trim().toUpperCase()));
    }
    const merged = checkRecord(collection, { ...current.data, ...checkedPatch.value });
    if (!merged.ok) throw new ExtensionError("invalid", merged.problems);
    const saved = await this.write(current.id, collection, merged.value, current.source ?? undefined, current.createdAt);
    const kept = new Set(recordMedia(this.manifest, collectionId, saved.data));
    await this.dropMedia([...recordMedia(this.manifest, collectionId, current.data), ...sentMedia].filter((m) => !kept.has(m)));
    await this.afterWrite(collectionId);
    const learn = this.manifest.learn;
    if (learn?.collection === collectionId && options.learn !== false) {
      for (const name of [learn.field, ...(learn.also ?? [])]) {
        const changed = checkedPatch.value[name];
        if (typeof changed !== "string" || changed === current.data[name]) continue;
        // A correction is remembered for this shop, so the next card email from it is filed the same way.
        const match = matchText(merged.value[learn.key]);
        const main = name === learn.field;
        if (match) await this.insert(learn.rules, { match, value: changed, ...(main ? {} : { field: name }) }, { key: main ? `rule:${match}` : `rule:${name}:${match}` }).catch(() => undefined);
      }
      this.rules = undefined;
    }
    return saved;
  }

  /** Files a record no longer holds. A failure leaves a stray file, never a broken record. */
  private async dropMedia(ids: string[]) {
    if (!ids.length) return;
    await removeUnusedMedia(this.userId, this.manifest.id, ids, this.db).catch(() => console.error("[extensions] could not delete media files"));
  }

  async remove(collectionId: string, id: string) {
    this.collection(collectionId);
    const owners = optionCollections(this.base).get(collectionId);
    const owned = recordRules(this.manifest.id)?.owns?.[collectionId];
    const current = owners || owned ? await this.get(collectionId, id) : undefined;
    // First, so a delete that stops half way can be tried again.
    // A built-in option only loses its own name and color here. It stays, and so does what belongs to it.
    const key = owned && current?.data[owned.key];
    if (owned && typeof key === "string" && !this.base.collections.find((c) => c.id === owned.collection)?.fields.find((f) => f.name === owned.field)?.options?.includes(key)) await this.removeOwned(owned.collection, owned.field, key);
    const { data, error } = await this.scoped().delete().eq("user_id", this.userId).eq("extension_id", this.manifest.id).eq("collection", collectionId).eq("id", id).select("data");
    if (error) throw new ExtensionError("unavailable");
    if (!data?.length) throw new ExtensionError("not_found");
    await this.dropMedia(recordMedia(this.manifest, collectionId, data[0].data));
    await this.afterWrite(collectionId);
    if (owners && typeof current?.data.key === "string") await this.retireOption(owners, current.data.key);
  }

  private async removeOwned(collectionId: string, field: string, key: string) {
    for (;;) {
      const rows = await this.list(collectionId, { match: { field, values: [key] } });
      if (!rows.length || !(await this.removeMany(collectionId, rows.map((r) => r.id))).length) return;
    }
  }

  /** Replace a record's source note (the host's own bookkeeping), leaving its data and updated time alone. */
  async setSource(collectionId: string, id: string, source: Record<string, unknown>) {
    const { error } = await this.scoped().update({ source }).eq("user_id", this.userId).eq("extension_id", this.manifest.id).eq("collection", collectionId).eq("id", id);
    if (error) throw new ExtensionError("unavailable");
  }

  async single(collectionId: string) {
    const { data, error } = await this.scoped().select(RECORD_COLUMNS).eq("user_id", this.userId).eq("extension_id", this.manifest.id).eq("collection", collectionId).order("updated_at", { ascending: false }).limit(1);
    if (error) throw new ExtensionError("unavailable");
    const row = (data as RecordRow[] | null)?.[0];
    return row ? recordFromRow(row) : undefined;
  }

  /** Records in a date range (by the collection's date field), newest first. */
  async list(collectionId: string, options: { range?: DateRange; from?: string; to?: string; today?: string; limit?: number; offset?: number; oldestFirst?: boolean; match?: { field: string; values: string[] }; where?: RecordFilter[]; source?: { kind: string; import?: string } } = {}) {
    const collection = this.collection(collectionId);
    let query = this.scoped().select(RECORD_COLUMNS).eq("user_id", this.userId).eq("extension_id", this.manifest.id).eq("collection", collectionId);
    // Legacy chat writes carry no proof that the user approved the sender. Keep them
    // in exports, but leave them out of the active list and mail matching.
    if (this.manifest.mail?.senders.collection === collectionId) {
      query = query.or("source->>kind.is.null,source->>kind.not.in.(chat)");
    }
    // Only records whose text field is one of the values (the foods of chosen saved meals).
    if (options.match) {
      if (!collection.fields.some((f) => f.name === options.match!.field && (f.type === "string" || f.type === "enum"))) throw new ExtensionError("invalid", [`cannot match on ${options.match.field}`]);
      query = query.in(`data->>${options.match.field}`, options.match.values);
    }
    if (options.source) query = query.eq("source->>kind", options.source.kind);
    if (options.source?.import) query = query.eq("source->>import", options.source.import);
    // Filters applied before the read cap; callers still check every filter in memory.
    for (const f of options.where ?? []) {
      if (!collection.fields.some((x) => x.name === f.field)) continue;
      if (f.set === true) query = query.not(`data->>${f.field}`, "is", null).neq(`data->>${f.field}`, "");
      else if (f.is && f.set === undefined) query = query.in(`data->>${f.field}`, f.is.map(String));
      // "not" keeps empty values, so a missing field (an entry that isn't income) still passes.
      else if (f.not?.length && f.set === undefined && !f.is && f.not.every((v) => /^[\w-]+$/.test(String(v)))) {
        query = query.or(`data->>${f.field}.is.null,data->>${f.field}.not.in.(${f.not.map(String).join(",")})`);
      }
    }
    const from = options.from ?? (options.range && options.today ? rangeStart(options.range, options.today) : undefined);
    const to = options.to ?? (options.range && options.range !== "all" && options.today ? rangeEnd(options.range, options.today) ?? options.today : undefined);
    if (collection.dateField && from) query = query.gte("record_date", from);
    if (collection.dateField && to) query = query.lte("record_date", to);
    const ascending = options.oldestFirst === true;
    if (collection.dateField) query = query.order("record_date", { ascending });
    const limit = Math.min(options.limit ?? RECORD_READ_LIMIT, RECORD_READ_LIMIT);
    const ordered = query.order("created_at", { ascending });
    const { data, error } = await (options.offset === undefined ? ordered.limit(limit)
      : ordered.order("id").range(options.offset, options.offset + limit - 1));
    if (error) throw new ExtensionError("unavailable");
    return ((data ?? []) as RecordRow[]).map(recordFromRow);
  }

  /** Every record, oldest first, for export. */
  async all() {
    const rows: StoredRecord[] = [];
    for (let page = 0; page * 1000 < RECORD_LIMIT; page++) {
      const { data, error } = await this.scoped().select(RECORD_COLUMNS).eq("user_id", this.userId).eq("extension_id", this.manifest.id)
        .order("created_at").order("id").range(page * 1000, page * 1000 + 999);
      if (error) throw new ExtensionError("unavailable");
      rows.push(...((data ?? []) as RecordRow[]).map(recordFromRow));
      if ((data?.length ?? 0) < 1000) break;
    }
    return rows;
  }

  /** Delete several records and hand them back as they were, so `restore` can undo it. */
  async removeMany(collectionId: string, ids: readonly string[]) {
    this.collection(collectionId);
    const removed: StoredRecord[] = [];
    for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
      const { data, error } = await this.scoped().delete().eq("user_id", this.userId).eq("extension_id", this.manifest.id).eq("collection", collectionId)
        .in("id", ids.slice(i, i + DELETE_CHUNK)).select(RECORD_COLUMNS);
      if (error) throw new ExtensionError("unavailable");
      removed.push(...((data ?? []) as RecordRow[]).map(recordFromRow));
    }
    return removed;
  }

  /** Delete one import and hand its records back. It is a single statement, so it can't stop with some gone and nothing to restore them from. */
  async removeImport(collectionId: string, id: string) {
    this.collection(collectionId);
    const { data, error } = await this.scoped().delete().eq("user_id", this.userId).eq("extension_id", this.manifest.id).eq("collection", collectionId)
      .eq("source->>kind", "import").eq("source->>import", id).select(RECORD_COLUMNS);
    if (error) throw new ExtensionError("unavailable");
    return ((data ?? []) as RecordRow[]).map(recordFromRow);
  }

  /** Put deleted records back with the ids, sources and dates they had. One that exists again is left alone. */
  async restore(records: readonly StoredRecord[]) {
    await this.writeMany(records.map((record) => ({ record, data: record.data })), true);
  }

  /** Change several records at once. Each is checked like any other edit before any is written, and they are saved together or not at all. `keepTime` is for a change that isn't an edit of the record, such as its unit. */
  async rewrite(changes: readonly { record: StoredRecord; data: RecordData; keepTime?: boolean }[]) {
    await this.writeMany(changes, false);
  }

  private async writeMany(changes: readonly { record: StoredRecord; data: RecordData; keepTime?: boolean }[], ignoreDuplicates: boolean) {
    const now = new Date().toISOString();
    const rows = changes.map(({ record, data, keepTime }) => {
      const collection = this.collection(record.collection);
      const checked = checkRecord(collection, data);
      if (!checked.ok) throw new ExtensionError("invalid", checked.problems);
      const value = this.checkRules(collection.id, checked.value);
      return { id: record.id, user_id: this.userId, extension_id: this.manifest.id, collection: collection.id, data: value,
        record_date: this.dateOf(collection, value), source: record.source, created_at: record.createdAt, updated_at: ignoreDuplicates || keepTime ? record.updatedAt : now };
    });
    if (!rows.length) return;
    // supabase-js gathers the column names by copying its list again for every row, which takes half a minute for a full book. All rows here have the same ones.
    Object.assign(rows, { reduce: () => Object.keys(rows[0]) });
    // A single statement, so it can't stop with some of them changed.
    const { error } = await this.scoped().upsert(rows, { onConflict: "id", ignoreDuplicates });
    if (error) throw new ExtensionError("unavailable");
  }
}
