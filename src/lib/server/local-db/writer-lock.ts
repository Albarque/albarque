import { lstatSync } from "node:fs";
import path from "node:path";
export const WRITER_LOCK = ".albarque-writer";
/**
 * Keep a kernel-backed lock on an empty file inside the physical database
 * directory. The file stays in place across launches. Unlinking it would let
 * a second opener lock a different inode. No PID or stale-lock recovery.
 */
export function lockDatabaseWriter(dataDir: string) {
  const file = path.join(dataDir, WRITER_LOCK);
  const entry = lstatSync(file, { throwIfNoEntry: false });
  if ((entry && (!entry.isFile() || entry.nlink !== 1 || entry.size !== 0)) ||
      ["-journal", "-wal", "-shm"].some((suffix) => lstatSync(file + suffix, { throwIfNoEntry: false }))) {
    throw new Error("Albarque could not verify the database lock file.");
  }
  // Only disk-backed local sessions need SQLite. The transaction never
  // writes a page. The OS also releases its file locks on process exit.
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
  const guard = new DatabaseSync(file);
  try {
    guard.exec("PRAGMA journal_mode=MEMORY; BEGIN EXCLUSIVE");
  } catch (error) {
    guard.close();
    if ((error as { errcode?: number }).errcode === 5) {
      throw Object.assign(new Error("This database is already open. Close the other Albarque session and try again."), {
        code: "ALBARQUE_DATABASE_BUSY"
      });
    }
    throw error;
  }
  return () => guard.close();
}
