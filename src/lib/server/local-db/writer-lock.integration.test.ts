// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openLocalDatabase } from "./database";
import { lockDatabaseWriter, WRITER_LOCK } from "./writer-lock";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "albarque-writer-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

// Exit without releasing the handle to exercise OS cleanup after a crash.
function contender(folder: string) {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { lockDatabaseWriter } from "./src/lib/server/local-db/writer-lock.ts";
    try {
      const release = lockDatabaseWriter(process.argv[1]);
      process.exit(0);
    } catch (error) {
      if (error.code === "ALBARQUE_DATABASE_BUSY") process.exit(7);
      throw error;
    }
  `, folder], { cwd: process.cwd(), timeout: 10_000, windowsHide: true, encoding: "utf8" });
  if (child.error) throw child.error;
  expect([0, 7], child.stderr).toContain(child.status);
  return child.status;
}

it("excludes a second writer across processes and releases on crash or clean shutdown", () => {
  expect(contender(root)).toBe(0);
  const release = lockDatabaseWriter(root);
  try {
    expect(contender(root)).toBe(7);
    expect(() => lockDatabaseWriter(root)).toThrow(/already open/);
    expect(contender(root)).toBe(7);
  } finally {
    release();
  }
  expect(contender(root)).toBe(0);
}, 30_000);

it("leaves unrecognized files untouched", async () => {
  const lock = path.join(root, WRITER_LOCK);
  await writeFile(lock, "unrelated");
  expect(() => lockDatabaseWriter(root)).toThrow(/verify/);
  expect(await readFile(lock, "utf8")).toBe("unrelated");
  await writeFile(lock, "");
  await writeFile(lock + "-journal", "unexpected");
  expect(() => lockDatabaseWriter(root)).toThrow(/verify/);
});

it("refuses another opener before migrations, then permits handoff without losing data", async () => {
  const dataDir = path.join(root, "database");
  const options = { dataDir, migrationsDir: root };
  await writeFile(path.join(root, "0001_initial.sql"), "create table fixture (note text)");
  const first = await openLocalDatabase(options);
  try {
    await first.pg.exec("insert into fixture values ('saved')");
    await writeFile(path.join(root, "0002_next.sql"), "alter table fixture add column done boolean default false");
    await expect(openLocalDatabase({ ...options, allowNewerSchema: true })).rejects.toMatchObject({ code: "ALBARQUE_DATABASE_BUSY" });
    expect((await first.pg.query("select * from fixture")).rows).toEqual([{ note: "saved" }]);
    expect(contender(dataDir)).toBe(7);
  } finally {
    await first.close();
  }

  const backupDir = path.join(root, "copies");
  const next = await openLocalDatabase({ ...options, backupDir });
  try {
    const [backup] = await readdir(backupDir);
    const contents = await readdir(path.join(backupDir, backup));
    expect(contents.some(name => name.startsWith(WRITER_LOCK))).toBe(false);
    expect((await next.pg.query("select * from fixture")).rows).toEqual([{ note: "saved", done: false }]);
    expect(contender(dataDir)).toBe(7);
  } finally {
    await next.close();
  }
  expect(contender(dataDir)).toBe(0);
}, 60_000);

it("releases the reservation on a failed migration", async () => {
  const dataDir = path.join(root, "database");
  await writeFile(path.join(root, "0001_invalid.sql"), "this is not SQL");
  await expect(openLocalDatabase({ dataDir, migrationsDir: root })).rejects.toThrow(/Migration 0001_invalid.sql failed/);
  expect(contender(dataDir)).toBe(0);
}, 60_000);
