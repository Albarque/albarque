// @vitest-environment node
// Checks that every migration applies to a new database and that a database
// left at an earlier release upgrades to the same schema as a new install.
// Release checkpoints live in db/release-schema-checkpoints.json.
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { applyMigrations, openLocalDatabase, type LocalDatabase } from "./database";

const migrationsDir = path.join(process.cwd(), "db", "migrations");
const temporary: string[] = [];

type Checkpoints = { releases: Record<string, string> };

async function migrationFiles() {
  return (await readdir(migrationsDir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
}

/** A copy of the migrations folder that stops after `last`. */
async function migrationsUpTo(last: string) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "albarque-migrations-"));
  temporary.push(dir);
  for (const file of await migrationFiles()) {
    if (file > last) break;
    await cp(path.join(migrationsDir, file), path.join(dir, file));
  }
  return dir;
}

/** Everything a migration can change that the app relies on, in a stable order. */
async function schemaSignature(database: LocalDatabase) {
  const query = async (sql: string) => (await database.pg.query<{ item: string }>(sql)).rows.map((row) => row.item);
  const ours = "n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast') and n.nspname not like 'pg_temp%'";
  return {
    columns: await query(`
      select format('%s.%s.%s %s null=%s default=%s', c.table_schema, c.table_name, c.column_name, c.data_type, c.is_nullable, coalesce(c.column_default, '')) as item
      from information_schema.columns c
      where c.table_schema not in ('pg_catalog', 'information_schema')
      order by 1`),
    functions: await query(`
      select format('%s.%s(%s) %s', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid), md5(pg_get_functiondef(p.oid))) as item
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where ${ours} and p.prokind in ('f', 'p') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
      order by 1`),
    indexes: await query(`select format('%s %s', schemaname, indexdef) as item from pg_indexes where schemaname not in ('pg_catalog', 'information_schema') order by 1`),
    constraints: await query(`
      select format('%s.%s %s %s', n.nspname, cl.relname, co.conname, pg_get_constraintdef(co.oid)) as item
      from pg_constraint co join pg_class cl on cl.oid = co.conrelid join pg_namespace n on n.oid = cl.relnamespace
      where ${ours} order by 1`),
    triggers: await query(`
      select format('%s %s', t.tgname, pg_get_triggerdef(t.oid)) as item
      from pg_trigger t join pg_class cl on cl.oid = t.tgrelid join pg_namespace n on n.oid = cl.relnamespace
      where ${ours} and not t.tgisinternal order by 1`),
    policies: await query(`select format('%s.%s %s %s %s %s', schemaname, tablename, policyname, cmd, coalesce(qual, ''), coalesce(with_check, '')) as item from pg_policies order by 1`),
    migrations: await query("select name as item from albarque_meta.migrations order by name"),
  };
}

afterAll(async () => {
  await Promise.all(temporary.map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("database migrations", () => {
  let fresh: Awaited<ReturnType<typeof schemaSignature>>;

  it("apply in order to a new database and run only once", async () => {
    const database = await openLocalDatabase({ migrationsDir });
    try {
      fresh = await schemaSignature(database);
      expect(fresh.migrations).toEqual(await migrationFiles());
      // Opening again must find nothing left to do.
      expect(await applyMigrations(database.pg, migrationsDir)).toEqual([]);
      expect(await schemaSignature(database)).toEqual(fresh);
    } finally {
      await database.close();
    }
  }, 180_000);

  it("upgrade a database from each release checkpoint to the same schema as a new install", async () => {
    const checkpoints = JSON.parse(await readFile(path.join(process.cwd(), "db", "release-schema-checkpoints.json"), "utf8")) as Checkpoints;
    const files = await migrationFiles();
    // A point between releases too, so an upgrade path is exercised even
    // when the latest release is already at the newest migration.
    const starts = new Map(Object.entries(checkpoints.releases).map(([release, last]) => [last, `release ${release}`]));
    starts.set(files[Math.floor(files.length / 2)], "midpoint");
    expect(fresh, "the new-install test must run first").toBeDefined();

    for (const [last, label] of starts) {
      expect(files, `${label} checkpoint ${last} must exist`).toContain(last);
      const dataDir = await mkdtemp(path.join(os.tmpdir(), "albarque-upgrade-"));
      temporary.push(dataDir);
      const old = await openLocalDatabase({ dataDir: path.join(dataDir, "database"), migrationsDir: await migrationsUpTo(last) });
      await old.close();
      const upgraded = await openLocalDatabase({ dataDir: path.join(dataDir, "database"), backupDir: path.join(dataDir, "backups"), migrationsDir });
      try {
        expect(await schemaSignature(upgraded), `upgrade from ${label} (${last})`).toEqual(fresh);
      } finally {
        await upgraded.close();
      }
    }
  }, 600_000);
});
