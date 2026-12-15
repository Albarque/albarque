import { cp, mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { vector } from "@electric-sql/pglite-pgvector";
import { LOCAL_USER_EMAIL, LOCAL_USER_ID } from "@/lib/local-user";
import { loadSchemaCache, type SchemaCache } from "./postgrest/schema-cache";
import type { PostgrestDatabase } from "./postgrest/handler";
import type { Queryable } from "./postgrest/types";
import { lockDatabaseWriter, WRITER_LOCK } from "./writer-lock";
export type LocalDatabase = PostgrestDatabase & {
  pg: PGlite;
  /** Re-read tables, keys and functions, e.g. after a migration in a test. */
  reloadSchemaCache(): Promise<SchemaCache>;
  close(): Promise<void>;
};
export type OpenLocalDatabaseOptions = {
  /** Folder for the database files. Omit for an in-memory database (tests). */
  dataDir?: string;
  /** Folder of `NNNN_name.sql` migrations. Defaults to `db/migrations` in the app folder. */
  migrationsDir?: string;
  /**
   * Where to copy the database before migrations change it. Each copy is a
   * plain folder: to go back, quit Albarque and put it in place of `database`.
   * Only an existing database on disk is copied, never a new one.
   */
  backupDir?: string;
  /** Open a database that a newer Albarque has migrated past this one. */
  allowNewerSchema?: boolean;
};
/** Backups kept in `backupDir`; older ones are removed after a new one is made. */
export const KEPT_BACKUPS = 3;
/**
 * A newer Albarque (such as a preview or development build) changed this
 * database in ways this version doesn't know. Thrown before anything is
 * written. `code` survives bundling, where `instanceof` may not.
 */
export class NewerDatabaseError extends Error {
  readonly code = "ALBARQUE_NEWER_DATABASE";
  constructor(readonly unknownMigrations: string[]) {
    super(
      `This data was last opened by a newer version of Albarque. It has changes this version doesn't know (${unknownMigrations.join(", ")}). ` +
        "Open it with the newer version, or wait for this one to update."
    );
    this.name = "NewerDatabaseError";
  }
}
async function migrationFiles(migrationsDir: string) {
  return (await readdir(migrationsDir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
}
async function appliedMigrations(pg: Pick<PGlite, "query">) {
  const { rows } = await pg.query<{ ok: boolean }>("select to_regclass('albarque_meta.migrations') is not null as ok");
  if (!rows[0]?.ok) return [];
  return (await pg.query<{ name: string }>("select name from albarque_meta.migrations")).rows.map((r) => r.name);
}
/**
 * Compare what the database has run with what this version ships.
 * `unknown`: migrations only a newer version has. `pending`: ours not yet run.
 */
export async function migrationStatus(pg: Pick<PGlite, "query">, migrationsDir: string) {
  const files = await migrationFiles(migrationsDir);
  const applied = await appliedMigrations(pg);
  const shipped = new Set(files);
  const ran = new Set(applied);
  return {
    applied,
    unknown: applied.filter((name) => !shipped.has(name)).sort(),
    pending: files.filter((name) => !ran.has(name))
  };
}
// Never open or copy the live lock file, even during a closed-Postgres backup.
function copyDatabase(dataDir: string, target: string) {
  const lock = path.resolve(dataDir, WRITER_LOCK);
  return cp(dataDir, target, { recursive: true, errorOnExist: true, force: false, filter: (file) => path.resolve(file) !== lock });
}
/**
 * Copy a closed database folder into `backupDir`, then keep only the newest
 * KEPT_BACKUPS copies. A failed copy is removed and the error thrown, so the
 * migration that needed it does not run.
 */
export async function backupDatabase(dataDir: string, backupDir: string, label: string, now = new Date()) {
  await mkdir(backupDir, { recursive: true });
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const target = path.join(backupDir, `${stamp}-before-${label.replace(/[^A-Za-z0-9_-]/g, "_")}`);
  try {
    await copyDatabase(dataDir, target);
  } catch (error) {
    await rm(target, { recursive: true, force: true }).catch(() => undefined);
    throw new Error(`Albarque could not back up its database before updating it, so it left it unchanged: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  // Names start with the time, so name order is age order.
  const backups = (await readdir(backupDir, { withFileTypes: true })).filter((e) => e.isDirectory() && /^\d{8}T\d{6}Z-before-/.test(e.name)).map((e) => e.name).sort();
  for (const old of backups.slice(0, Math.max(0, backups.length - KEPT_BACKUPS))) {
    await rm(path.join(backupDir, old), { recursive: true, force: true }).catch(() => undefined);
  }
  return target;
}
/** Weekly copies kept; the database also holds mail, so only two. */
export const KEPT_WEEKLY_BACKUPS = 2;
const WEEK_MS = 7 * 86_400_000;
const WEEKLY = /^(\d{8}T\d{6}Z)-weekly$/;
/** Whether the newest weekly copy in `backupDir` is a week old or there is none. */
export async function weeklyBackupDue(backupDir: string, now = new Date()) {
  const names = await readdir(backupDir).catch(() => [] as string[]);
  const newest = names.map((n) => WEEKLY.exec(n)?.[1]).filter((s): s is string => Boolean(s)).sort().pop();
  if (!newest) return true;
  const at = Date.parse(`${newest.slice(0, 4)}-${newest.slice(4, 6)}-${newest.slice(6, 8)}T${newest.slice(9, 11)}:${newest.slice(11, 13)}:${newest.slice(13, 15)}Z`);
  return !Number.isFinite(at) || now.getTime() - at >= WEEK_MS;
}
/**
 * Copy a closed database folder as this week's backup and keep the newest
 * KEPT_WEEKLY_BACKUPS. Extension records and other hand-entered data live only
 * here, so they get a copy even when no migration is due.
 */
export async function weeklyBackup(dataDir: string, backupDir: string, now = new Date()) {
  await mkdir(backupDir, { recursive: true });
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const target = path.join(backupDir, `${stamp}-weekly`);
  try {
    await copyDatabase(dataDir, target);
  } catch (error) {
    await rm(target, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  const weekly = (await readdir(backupDir, { withFileTypes: true })).filter((e) => e.isDirectory() && WEEKLY.test(e.name)).map((e) => e.name).sort();
  for (const old of weekly.slice(0, Math.max(0, weekly.length - KEPT_WEEKLY_BACKUPS))) {
    await rm(path.join(backupDir, old), { recursive: true, force: true }).catch(() => undefined);
  }
  return target;
}
export function defaultMigrationsDir() {
  return process.env.ALBARQUE_MIGRATIONS_DIR ?? path.join(process.env.ALBARQUE_APP_DIR || process.cwd(), "db", "migrations");
}
const SESSION_DEFAULTS = "reset all; set search_path to public, extensions;";
export async function applyMigrations(pg: PGlite, migrationsDir: string) {
  await pg.exec(`
    create schema if not exists albarque_meta;
    create table if not exists albarque_meta.migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    );
  `);
  const applied = new Set((await pg.query<{ name: string }>("select name from albarque_meta.migrations")).rows.map((r) => r.name));
  const files = await migrationFiles(migrationsDir);
  const ran: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(path.join(migrationsDir, file), "utf8");
    try {
      await pg.transaction(async (tx) => {
        await tx.exec(sql);
        await tx.query("insert into albarque_meta.migrations(name) values ($1)", [file]);
      });
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    } finally {
      // A schema dump sets session options such as an empty search_path; undo them.
      await pg.exec(SESSION_DEFAULTS);
    }
    ran.push(file);
  }
  return ran;
}
export async function openLocalDatabase(options: OpenLocalDatabaseOptions = {}): Promise<LocalDatabase> {
  // PGlite creates its own folder but not missing parents, as on a first launch.
  if (options.dataDir) await mkdir(options.dataDir, { recursive: true });
  const release = options.dataDir ? lockDatabaseWriter(options.dataDir) : undefined;
  let active: PGlite | undefined;
  const create = async () => {
    active = await PGlite.create({ dataDir: options.dataDir, extensions: { pg_trgm, pgcrypto, vector } });
    return active;
  };
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    if (active && !active.closed) await active.close();
    release?.();
  })();
  try {
    return await initializeDatabase(options, create, close);
  } catch (error) {
    await close();
    throw error;
  }
}
// The same writer reservation spans every close/reopen during backup.
async function initializeDatabase(options: OpenLocalDatabaseOptions, create: () => Promise<PGlite>, close: () => Promise<void>): Promise<LocalDatabase> {
  const migrationsDir = options.migrationsDir ?? defaultMigrationsDir();
  let pg = await create();
  const status = await migrationStatus(pg, migrationsDir);
  if (status.unknown.length && !options.allowNewerSchema) {
    throw new NewerDatabaseError(status.unknown);
  }
  if (options.dataDir && options.backupDir && status.pending.length && status.applied.length) {
    // Copy the files only while no one has them open.
    await pg.close();
    const backup = await backupDatabase(options.dataDir, options.backupDir, status.pending[0].replace(/\.sql$/, ""));
    console.log(`[database] backed up to ${backup} before ${status.pending.length} migration(s)`);
    pg = await create();
  } else if (options.dataDir && options.backupDir && status.applied.length && await weeklyBackupDue(options.backupDir)) {
    await pg.close();
    try {
      console.log(`[database] weekly backup at ${await weeklyBackup(options.dataDir, options.backupDir)}`);
    } catch (error) {
      // A missed weekly copy is retried next start; it never stops the app from opening.
      console.warn("[database] weekly backup failed", error instanceof Error ? error.message : String(error));
    }
    pg = await create();
  }
  await applyMigrations(pg, migrationsDir);
  await pg.exec(SESSION_DEFAULTS);
  await ensureLocalUser(pg);
  // Only the embedded database session carries the desktop entitlement exception.
  await pg.query("select set_config('albarque.local_user_id', $1, false)", [LOCAL_USER_ID]);

  let cache: Promise<SchemaCache> | null = null;
  const database = {
    schemaCache() {
      cache ??= loadSchemaCache(pg as unknown as Queryable);
      return cache;
    },
    reloadSchemaCache() {
      cache = loadSchemaCache(pg as unknown as Queryable);
      return cache;
    },
    transaction<T>(work: (tx: Queryable) => Promise<T>) {
      return pg.transaction((tx) => work(tx as unknown as Queryable));
    },
    close
  } as LocalDatabase;
  // Not enumerable: in development React keeps a copy of every value a server
  // component awaits, a few properties deep. Through `pg` that reaches PGlite's
  // WebAssembly memory (hundreds of MB), which React then fails to stream.
  Object.defineProperty(database, "pg", { value: pg, enumerable: false });
  return database;
}
/**
 * Make sure the local user's `auth.users` row exists: almost every table keys
 * on it. Runs on every open, so erasing the account leaves a fresh user behind.
 */
export async function ensureLocalUser(db: Pick<PGlite, "query">) {
  const { rows } = await db.query<{ ok: boolean }>("select to_regclass('auth.users') is not null as ok");
  if (!rows[0]?.ok) return;
  await db.query(
    "insert into auth.users(id, email) values ($1, $2) on conflict (id) do nothing",
    [LOCAL_USER_ID, LOCAL_USER_EMAIL]
  );
}
type LocalDatabaseGlobal = typeof globalThis & {
  __albarqueLocalDatabase?: Promise<LocalDatabase>;
  /**
   * Why the last open failed. The desktop app server reads it at startup
   * (desktop/app-server.mjs): in production Next.js only logs a failed startup hook.
   */
  __albarqueLocalDatabaseError?: unknown;
};
/** The database folder inside the user's data directory. */
export function localDatabaseDir(dataDir = process.env.ALBARQUE_DATA_DIR) {
  if (!dataDir) throw new Error("ALBARQUE_DATA_DIR is not set; the local database needs a data folder.");
  return path.join(dataDir, "database");
}
/** Copies of the database made before migrations, next to it. */
export function localDatabaseBackupDir(dataDir = process.env.ALBARQUE_DATA_DIR) {
  if (!dataDir) throw new Error("ALBARQUE_DATA_DIR is not set; the local database needs a data folder.");
  return path.join(dataDir, "database-backups");
}
/** One database per process, shared across requests (and across Next.js hot reloads). */
export function getLocalDatabase(): Promise<LocalDatabase> {
  const store = globalThis as LocalDatabaseGlobal;
  if (!store.__albarqueLocalDatabase) store.__albarqueLocalDatabaseError = undefined;
  store.__albarqueLocalDatabase ??= openLocalDatabase({
    ...(process.env.ALBARQUE_TEMPORARY_SESSION === "1" ? {} : { dataDir: localDatabaseDir(), backupDir: localDatabaseBackupDir() }),
    // Set by the desktop app when the user chose "Open anyway" (desktop/main.mjs).
    allowNewerSchema: process.env.ALBARQUE_ALLOW_NEWER_DATA === "1"
  }).catch((error) => {
    store.__albarqueLocalDatabase = undefined;
    store.__albarqueLocalDatabaseError = error;
    throw error;
  });
  return store.__albarqueLocalDatabase;
}
