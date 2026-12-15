// @ts-check
/**
 * Albarque's master key: one random 32-byte key that protects mail passwords,
 * OAuth tokens and the per-user key that encrypts drafts. It is created on
 * first launch and kept in `keys.json` in the data folder, encrypted with
 * Electron's safeStorage, which uses the operating system's keychain
 * (Windows DPAPI, the macOS Keychain, or a Linux secret service).
 *
 * The main process loads it and sends it to the app server over the utility
 * process channel. It is never written anywhere unencrypted, unless the
 * system offers no encryption at all, and then the settings say so.
 *
 * Kept free of Electron imports; `safeStorage` is passed in.
 */
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const KEYS_FILE = "keys.json";

/**
 * @typedef {{
 *   isEncryptionAvailable(): boolean,
 *   encryptString(plainText: string): Buffer,
 *   decryptString(encrypted: Buffer): string,
 *   getSelectedStorageBackend?: () => string
 * }} SafeStorageLike
 *
 * "os": encrypted by the keychain. "weak": Linux with no keyring, where
 * Chromium falls back to a fixed built-in password. "none": no encryption
 * available, so the key is stored as plain text.
 * @typedef {"os" | "weak" | "none"} KeyProtection
 *
 * "created": first launch. "loaded": the saved key. "replaced": the saved key
 * could not be read (a new OS install, or a data folder copied from another
 * computer), so a new key was made and the old file set aside.
 * @typedef {{ key: string, protection: KeyProtection, status: "created" | "loaded" | "replaced", setAside?: string }} MasterKey
 */

/**
 * @param {SafeStorageLike} safeStorage
 * @param {NodeJS.Platform} platform
 * @returns {KeyProtection}
 */
export function keyProtection(safeStorage, platform) {
  if (!safeStorage.isEncryptionAvailable()) return "none";
  if (platform === "linux") {
    const backend = safeStorage.getSelectedStorageBackend?.() ?? "unknown";
    if (backend === "basic_text" || backend === "unknown") return "weak";
  }
  return "os";
}

/**
 * @param {string} dataDir
 * @param {SafeStorageLike} safeStorage
 * @param {{ platform?: NodeJS.Platform, now?: () => Date }} [options]
 * @returns {Promise<MasterKey>}
 */
export async function loadMasterKey(dataDir, safeStorage, { platform = process.platform, now = () => new Date() } = {}) {
  const file = path.join(dataDir, KEYS_FILE);
  const protection = keyProtection(safeStorage, platform);
  let raw;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code !== "ENOENT") throw error;
  }

  if (raw !== undefined) {
    const key = readSavedKey(raw, safeStorage);
    if (key) {
      const saved = JSON.parse(raw);
      if (protection === "os" && saved.protection !== "os") {
        await storeKey(dataDir, safeStorage, protection, key);
        return { key, protection, status: "loaded" };
      }
      return { key, protection: saved.encrypted === false ? "none" : protection, status: "loaded" };
    }
    let saved;
    try { saved = JSON.parse(raw); } catch { /* The damaged-file recovery below keeps the original. */ }
    // Older Linux profiles did not record which keyring encrypted the key.
    // Switching keyrings can make a valid key temporarily unreadable.
    const priorLinuxKeyring = platform === "linux" && saved?.encrypted === true && saved.protection !== "os";
    if (protection !== "os" || priorLinuxKeyring) {
      throw new Error("Reopen this profile with its original system keychain or restore its key from a backup. The existing key has been preserved.");
    }
    const setAside = `keys.unreadable-${now().toISOString().replace(/[:.]/g, "-")}.json`;
    await rename(file, path.join(dataDir, setAside));
    return { ...(await createKey(dataDir, safeStorage, protection)), status: "replaced", setAside };
  }
  return { ...(await createKey(dataDir, safeStorage, protection)), status: "created" };
}

/**
 * @param {string} raw
 * @param {SafeStorageLike} safeStorage
 */
function readSavedKey(raw, safeStorage) {
  try {
    const saved = JSON.parse(raw);
    if (saved?.version !== 1 || typeof saved.key !== "string") return null;
    const key = saved.encrypted === false ? saved.key : safeStorage.decryptString(Buffer.from(saved.key, "base64"));
    return Buffer.from(key, "base64").length === 32 ? key : null;
  } catch {
    return null;
  }
}

/**
 * @param {string} dataDir
 * @param {SafeStorageLike} safeStorage
 * @param {KeyProtection} protection
 */
async function createKey(dataDir, safeStorage, protection) {
  const key = randomBytes(32).toString("base64");
  return storeKey(dataDir, safeStorage, protection, key);
}

/**
 * @param {string} dataDir
 * @param {SafeStorageLike} safeStorage
 * @param {KeyProtection} protection
 * @param {string} key
 */
async function storeKey(dataDir, safeStorage, protection, key) {
  const encrypted = protection !== "none";
  const saved = {
    version: 1,
    protection,
    encrypted,
    key: encrypted ? safeStorage.encryptString(key).toString("base64") : key
  };
  await mkdir(dataDir, { recursive: true });
  // Write then rename, so a crash never leaves a half-written key file.
  const temporary = path.join(dataDir, `${KEYS_FILE}.${process.pid}.tmp`);
  await writeFile(temporary, JSON.stringify(saved, null, 2) + "\n", { mode: 0o600 });
  await rename(temporary, path.join(dataDir, KEYS_FILE));
  return { key, protection };
}
