// @ts-check
/**
 * The desktop shell's pure parts: where data lives, which port the app uses,
 * and which requests may reach the in-process server. Kept free of Electron
 * imports so they can be tested in Node.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createWriteStream, mkdirSync, renameSync, statSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { isReleaseChannel } from "./updates.mjs";

export const LAUNCH_HEADER = "x-albarque-launch";
export const LAUNCH_COOKIE = "albarque_launch";

/** The server log is kept to this size; at launch a larger one becomes `server.log.1`. */
export const SERVER_LOG_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Opens `logs/server.log` in the data folder for the app server's output. A
 * packaged Windows app has no console, so without it the server's errors
 * (such as why a mail sync failed) are lost. The server logs only fixed
 * categories for mail, never mailbox text. A log that can't be written
 * (a full disk, say) is dropped silently: it must never stop the app.
 * @param {string} dataDir
 * @param {string} version
 * @param {number} [maxBytes]
 * @returns {import("node:fs").WriteStream | null}
 */
export function openServerLog(dataDir, version, maxBytes = SERVER_LOG_MAX_BYTES) {
  try {
    const dir = path.join(dataDir, "logs");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "server.log");
    try {
      if (statSync(file).size > maxBytes) renameSync(file, `${file}.1`);
    } catch {
      // No log yet.
    }
    const stream = createWriteStream(file, { flags: "a" });
    stream.on("error", () => undefined);
    stream.write(`--- ${new Date().toISOString()} Albarque ${version} started\n`);
    return stream;
  } catch {
    return null;
  }
}
export const LOOPBACK_HOST = "127.0.0.1";

const PROFILE_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/**
 * The hidden `--profile <name>` (or `--profile=<name>`) launch option, for
 * testing, demo data and power users (plan decision 7). Returns null when absent.
 * @param {readonly string[]} argv
 */
export function parseProfileArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    let value;
    if (arg === "--profile") value = argv[i + 1];
    else if (arg.startsWith("--profile=")) value = arg.slice("--profile=".length);
    else continue;
    if (value === undefined || !PROFILE_NAME.test(value)) {
      throw new Error("--profile needs a name of lowercase letters, digits, - or _ (at most 40 characters).");
    }
    return value;
  }
  return null;
}

/**
 * The one place the data folder is decided. Without a profile it is Electron's
 * per-user `userData` folder; a profile gets its own folder beneath it, so its
 * database, browser storage and single-instance lock are all separate.
 * @param {string} userData
 * @param {string | null} profile
 */
export function resolveDataDir(userData, profile) {
  return profile ? path.join(userData, "profiles", profile) : userData;
}

/** @param {number} port */
function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, LOOPBACK_HOST, () => server.close(() => resolve(true)));
  });
}

function anyFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, LOOPBACK_HOST, () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/**
 * The app's port, kept across launches. Browser storage belongs to an origin,
 * and the origin includes the port, so a new port would forget it. A new port
 * is chosen only when the saved one is taken.
 * @param {string} dataDir
 * @returns {Promise<number>}
 */
export async function chooseAppPort(dataDir) {
  const file = path.join(dataDir, "desktop.json");
  /** @type {{ port?: unknown }} */
  let saved = {};
  try {
    saved = JSON.parse(await readFile(file, "utf8"));
  } catch {
    // First launch, or an unreadable file: choose a new port.
  }
  const savedPort = saved.port;
  if (typeof savedPort === "number" && Number.isInteger(savedPort) && savedPort > 1024 && savedPort < 65536 && (await portIsFree(savedPort))) {
    return savedPort;
  }
  const port = await anyFreePort();
  await mkdir(dataDir, { recursive: true });
  await writeFile(file, JSON.stringify({ ...saved, port }, null, 2) + "\n");
  return port;
}

/** A fresh secret for this launch only. */
export function newLaunchSecret() {
  return randomBytes(32).toString("base64url");
}

/**
 * @param {string | undefined} header
 * @param {string} name
 */
export function readCookie(header, name) {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/**
 * Whether a request may reach the app. Local mode treats every request as the
 * user, so the server answers only the app's own window: the request must name
 * a loopback host and carry this launch's secret header (or the browser development cookie),
 * which only the window's session holds. The window uses `localhost`;
 * `127.0.0.1` is the address the server listens on.
 * @param {{ host?: string, cookie?: string, "x-albarque-launch"?: string | string[] }} headers
 * @param {{ port: number, secret: string }} launch
 */
export function isAllowedRequest(headers, launch, browserLogin = false) {
  if (headers.host !== `${LOOPBACK_HOST}:${launch.port}` && headers.host !== `localhost:${launch.port}`) return false;
  const presented = browserLogin ? readCookie(headers.cookie, LAUNCH_COOKIE) : headers[LAUNCH_HEADER];
  if (typeof presented !== "string" || !presented) return false;
  const a = Buffer.from(presented);
  const b = Buffer.from(launch.secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Where a link should open: inside the app window, in the user's browser or
 * mail app, or nowhere.
 * @param {string} url
 * @param {string} appOrigin
 * @returns {"app" | "external" | "block"}
 */
export function linkTarget(url, appOrigin) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return "block";
  }
  if (parsed.origin === appOrigin) return "app";
  if (parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:") return "external";
  return "block";
}

/**
 * Where Google and Microsoft send the browser back after mail or calendar
 * sign-in. Sign-in happens in the user's own browser (RFC 8252: providers
 * refuse or discourage embedded sign-in pages), so these are the only paths
 * the browser may reach without the launch cookie.
 */
export const SIGN_IN_RETURN_PATHS = Object.freeze([
  "/api/email/accounts/oauth/callback",
  "/api/email/connectors/gmail/oauth/callback"
]);

/** How long a sign-in started in the browser may take to come back. */
export const SIGN_IN_TTL_MS = 10 * 60_000;

/**
 * The path and query of a browser's return from sign-in, or null when the
 * request is anything else. The app window, which holds the sign-in's state
 * cookie, then opens that path to finish signing in.
 * @param {{ method?: string, url?: string, host?: string }} request
 * @param {number} port
 * @returns {string | null}
 */
export function signInReturnPath(request, port) {
  if (request.method !== "GET" || !request.url) return null;
  if (request.host !== `${LOOPBACK_HOST}:${port}` && request.host !== `localhost:${port}`) return null;
  let parsed;
  try {
    parsed = new URL(request.url, `http://localhost:${port}`);
  } catch {
    return null;
  }
  if (!SIGN_IN_RETURN_PATHS.includes(parsed.pathname) || !parsed.searchParams.get("state")) return null;
  return parsed.pathname + parsed.search;
}

/**
 * The `state` of a provider's sign-in page, so that only the return from a
 * sign-in this app started reaches the window. Null when the URL has none.
 * @param {string} url
 */
export function signInState(url) {
  try {
    return new URL(url).searchParams.get("state") || null;
  } catch {
    return null;
  }
}

/**
 * The page the browser shows once it has handed sign-in back to the app.
 * @param {string | undefined} acceptLanguage
 */
export function signInReturnPage(acceptLanguage) {
  const lang = (acceptLanguage ?? "").trim().slice(0, 2).toLowerCase();
  const text =
    lang === "zh"
      ? { lang: "zh-CN", title: "已返回 Albarque", body: "登录已完成。你可以关闭此标签页，回到 Albarque。" }
      : lang === "ja"
        ? { lang: "ja", title: "Albarque に戻りました", body: "サインインが完了しました。このタブを閉じて Albarque に戻ってください。" }
        : { lang: "en", title: "Back to Albarque", body: "Sign-in is done. You can close this tab and return to Albarque." };
  return `<!DOCTYPE html><html lang="${text.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${text.title}</title><style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#1f2933;background:#faf7f2}main{max-width:28rem;padding:2rem;text-align:center}h1{font-size:1.4rem}</style></head><body><main><h1>${text.title}</h1><p>${text.body}</p></main></body></html>`;
}

/**
 * Desktop preferences kept in `desktop.json` next to the port.
 * - closeToTray: closing the window leaves Albarque running in the tray, so
 *   mail keeps syncing and scheduled mail goes out (Windows and Linux; on
 *   macOS the app stays in the Dock, as Mac apps do).
 * - closeNoticeShown: the first close has explained how to quit.
 * - updateChannel: which versions to update to: "stable", "preview" or
 *   "dev" (desktop/updates.mjs). null until the user chooses, so a copy
 *   follows the channel it was downloaded from.
 * - previewUpdates: the older on/off form of updateChannel, from 0.1.3. It
 *   is still read when updateChannel is missing, and written beside it so a
 *   0.1.3 copy opening the same data keeps a similar choice.
 * - locale: the language picked in the app ("en", "zh-CN", "ja"), so the
 *   windows Albarque shows before the app opens (starting, updating) match it.
 * - lastVersion: the version that last started on this data, to tell a start
 *   after an update.
 * "Open at login" is not stored here: the operating system owns it.
 * @typedef {import("./updates.mjs").ReleaseChannel} UpdateChannel
 * @typedef {{ closeToTray: boolean, closeNoticeShown: boolean, updateChannel: UpdateChannel | null, locale: string | null, lastVersion: string | null }} DesktopPreferences
 */

/** @param {string} dataDir */
async function readDesktopFile(dataDir) {
  try {
    const value = JSON.parse(await readFile(path.join(dataDir, "desktop.json"), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * @param {string} dataDir
 * @returns {Promise<DesktopPreferences>}
 */
export async function readDesktopPreferences(dataDir) {
  const saved = await readDesktopFile(dataDir);
  return {
    closeToTray: typeof saved.closeToTray === "boolean" ? saved.closeToTray : true,
    closeNoticeShown: saved.closeNoticeShown === true,
    updateChannel: savedUpdateChannel(saved),
    locale: isLocaleTag(saved.locale) ? saved.locale : null,
    lastVersion: typeof saved.lastVersion === "string" && saved.lastVersion.length <= 64 ? saved.lastVersion : null
  };
}

/**
 * @param {Record<string, unknown>} saved
 * @returns {UpdateChannel | null}
 */
function savedUpdateChannel(saved) {
  if (isReleaseChannel(saved.updateChannel)) return saved.updateChannel;
  if (typeof saved.previewUpdates === "boolean") return saved.previewUpdates ? "preview" : "stable";
  return null;
}

/**
 * A short language tag such as "en", "ja" or "zh-CN".
 * @param {unknown} value
 * @returns {value is string}
 */
function isLocaleTag(value) {
  return typeof value === "string" && /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/.test(value);
}

/**
 * Saves preferences, keeping everything else in the file (such as the port).
 * @param {string} dataDir
 * @param {Partial<DesktopPreferences>} patch
 */
export function writeDesktopPreferences(dataDir, patch) {
  // One write at a time per folder, so two settings saved together both stay.
  const previous = preferenceWrites.get(dataDir) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => mergeDesktopPreferences(dataDir, patch));
  preferenceWrites.set(dataDir, next);
  void next.catch(() => undefined).then(() => { if (preferenceWrites.get(dataDir) === next) preferenceWrites.delete(dataDir); });
  return next;
}

/** @type {Map<string, Promise<void>>} */
const preferenceWrites = new Map();

/**
 * @param {string} dataDir
 * @param {Partial<DesktopPreferences>} patch
 */
async function mergeDesktopPreferences(dataDir, patch) {
  const saved = await readDesktopFile(dataDir);
  // Nothing new (the page sends its language on every load): leave the file alone.
  if (Object.entries(patch).every(([key, value]) => saved[key] === value)) return;
  /** @type {Record<string, unknown>} */
  const next = { ...saved, ...patch };
  if (patch.updateChannel) next.previewUpdates = patch.updateChannel !== "stable";
  await mkdir(dataDir, { recursive: true });
  // Write a copy, then swap it in, so a crash mid-write never leaves an empty file.
  const file = path.join(dataDir, "desktop.json");
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(next, null, 2) + "\n");
  await rename(temporary, file);
}

/**
 * The settings a page may change, from untrusted renderer input. Unknown keys
 * and values of the wrong kind are dropped.
 * @param {unknown} value
 * @returns {{ closeToTray?: boolean, openAtLogin?: boolean, updateChannel?: UpdateChannel, locale?: string }}
 */
export function parseSettingsPatch(value) {
  /** @type {{ closeToTray?: boolean, openAtLogin?: boolean, updateChannel?: UpdateChannel, locale?: string }} */
  const patch = {};
  if (!value || typeof value !== "object") return patch;
  const input = /** @type {Record<string, unknown>} */ (value);
  if (typeof input.closeToTray === "boolean") patch.closeToTray = input.closeToTray;
  if (typeof input.openAtLogin === "boolean") patch.openAtLogin = input.openAtLogin;
  if (isReleaseChannel(input.updateChannel)) patch.updateChannel = input.updateChannel;
  if (isLocaleTag(input.locale)) patch.locale = input.locale;
  return patch;
}

/**
 * Hides a closed window while the app keeps running. The page is told first:
 * unlike in a minimized window, nothing in it can be reached any more, so it
 * can stop what needs someone there, such as an open microphone.
 * @param {{ hide: () => void, webContents: { send: (channel: string) => void } }} window
 */
export function putWindowAway(window) {
  window.webContents.send("albarque:window:put-away");
  window.hide();
}

/**
 * Closes windows for good. Their pages are told, so each can send what it still
 * has, such as the last words of a diary entry. One that hangs is destroyed.
 * @param {import("electron").BrowserWindow[]} windows
 */
export async function closeWindows(windows, wait = 1000) {
  await Promise.all(windows.map((window) => new Promise((resolve) => {
    const timer = setTimeout(() => window.destroy(), wait);
    window.once("closed", () => {
      clearTimeout(timer);
      resolve(undefined);
    });
    // A page with unsent work can object, but the app is quitting either way.
    window.webContents.on("will-prevent-unload", (event) => event.preventDefault());
    window.close();
  })));
}

/**
 * Where a notification click may take the window: a path inside the app only.
 * @param {unknown} url
 * @param {string} appOrigin
 * @returns {string | null}
 */
export function notificationTarget(url, appOrigin) {
  if (typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.includes("\\")) return null;
  try {
    const target = new URL(url, appOrigin);
    return target.origin === appOrigin ? target.toString() : null;
  } catch {
    return null;
  }
}

/**
 * What a second copy of Albarque says when the data folder is already open.
 * Every build (stable, preview, development) uses the same folder and lock,
 * so a different build is told to wait instead of opening the window of the
 * one that is running, which would look like the wrong version started.
 * @param {unknown} running the version that holds the lock
 * @param {unknown} starting what the second copy sent with its request
 * @returns {string | null} a message, or null when it is the same version
 */
export function otherVersionRunningMessage(running, starting) {
  const version = starting && typeof starting === "object" ? /** @type {{ version?: unknown }} */ (starting).version : undefined;
  if (typeof version !== "string" || !version || version === running) return null;
  return `Albarque ${running} is already open with your data. Quit it from the tray (or Cmd+Q) before opening Albarque ${version.slice(0, 40)}: two versions can't use the same mail at once.`;
}

/**
 * Registers the long-lived `onMessage` handler before posting `startMessage` and
 * awaiting `"ready"`, so background work started during Next.js preparation
 * (such as statement PDF extraction or notifications) is handled immediately.
 * @param {{
 *   on(event: "message", cb: (message: any) => void): unknown;
 *   once(event: "exit" | "spawn", cb: (...args: any[]) => void): unknown;
 *   removeListener(event: "message" | "exit", cb: (...args: any[]) => void): unknown;
 *   postMessage(message: unknown): void;
 * }} child
 * @param {unknown} startMessage
 * @param {(message: any) => void} onMessage
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
export function startDesktopServerProcess(child, startMessage, onMessage, timeoutMs) {
  child.on("message", onMessage);
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      child.removeListener("message", onReadyMessage);
      child.removeListener("exit", onEarlyExit);
    };
    const onReadyMessage = (/** @type {any} */ message) => {
      if (message?.type === "ready") {
        cleanup();
        resolve();
      } else if (message?.type === "failed") {
        cleanup();
        reject(Object.assign(new Error(`The app server failed to start.\n\n${message.message}`), { code: message.code ?? null }));
      }
    };
    const onEarlyExit = (/** @type {number} */ code) => {
      cleanup();
      reject(new Error(`The app server stopped while starting (exit code ${code}).`));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("The app server did not start in time."));
    }, timeoutMs);
    child.on("message", onReadyMessage);
    child.once("exit", onEarlyExit);
    child.once("spawn", () => child.postMessage(startMessage));
  });
}
