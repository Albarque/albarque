// @ts-check
import { lstatSync, readdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

export const RESET_DATA_ARG = "--complete-albarque-data-deletion=";
export const UNINSTALL_DATA_ARG = "--uninstall-albarque-data";
const REQUEST_PREFIX = ".delete-local-data-";
const INTERRUPTED_REQUEST = ".delete-local-data-in-progress";
const LOCK_FILES = new Set(["SingletonCookie", "SingletonLock", "SingletonSocket"]);

/** Reject redirected app directories before walking their contents. @param {string} dir */
function assertDirectory(dir) {
  if (!lstatSync(dir).isDirectory()) throw new Error("The Albarque data folder is not a regular directory.");
}

/** @param {string} dataDir @param {string} token */
function deletionMarker(dataDir, token) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("The Albarque data deletion request could not be verified.");
  return path.join(dataDir, REQUEST_PREFIX + token);
}

/** @param {string} dataDir @param {string} token */
export function scheduleDataDeletion(dataDir, token) {
  assertDirectory(dataDir);
  writeFileSync(deletionMarker(dataDir, token), "", { flag: "wx", mode: 0o600 });
}

/** @param {string} dataDir */
export function hasInterruptedDataDeletion(dataDir) {
  return Boolean(lstatSync(path.join(dataDir, INTERRUPTED_REQUEST), { throwIfNoEntry: false }));
}

/**
 * Runs under the current profile's single-instance lock, before any browser
 * session or database is opened. Keep the lock entries until Electron exits.
 * @param {string} dataDir
 * @param {{ token?: string, profiles: "keep" | "delete" | "nested" }} options
 * @param {typeof rmSync} [removeEntry]
 */
export function deleteDesktopData(dataDir, { token, profiles }, removeEntry = rmSync) {
  if (profiles === "delete" && !lstatSync(dataDir, { throwIfNoEntry: false })) return;
  if (profiles === "nested") {
    assertDirectory(path.dirname(path.dirname(dataDir)));
    assertDirectory(path.dirname(dataDir));
  }
  assertDirectory(dataDir);
  if (token !== undefined) {
    const request = deletionMarker(dataDir, token);
    // The token selects one directory entry. Unlink consumes it without
    // opening the file or following a link to another file.
    try {
      unlinkSync(request);
    } catch (error) {
      throw new Error("The Albarque data deletion request could not be verified.", { cause: error });
    }
    // Record the accepted request before deleting data. A subsequent launch
    // can ask the user to retry without replaying the one-time token.
    writeFileSync(path.join(dataDir, INTERRUPTED_REQUEST), "", { flag: "wx", mode: 0o600 });
  }
  for (const name of readdirSync(dataDir)) {
    if (name === INTERRUPTED_REQUEST || LOCK_FILES.has(name) || (profiles === "keep" && name === "profiles")) continue;
    removeEntry(path.join(dataDir, name), { recursive: true, force: true, maxRetries: 5 });
  }
  rmSync(path.join(dataDir, INTERRUPTED_REQUEST), { force: true });
}
