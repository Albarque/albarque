// @ts-check
/**
 * Albarque's app server: Next.js behind a loopback-only guard, in local mode.
 * Two hosts run it: the desktop app (desktop/server.mjs, an Electron utility
 * process) and the browser development server (scripts/dev-web.mjs, plain Node).
 * Kept free of Electron imports.
 */
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { isAllowedRequest, LAUNCH_COOKIE, LAUNCH_HEADER, LOOPBACK_HOST, signInReturnPage, signInReturnPath } from "./shell.mjs";
import { createPhoneAccess } from "./phone-access.mjs";
import { relaySettings } from "./phone-relay.mjs";

/**
 * `browserLogin` is for development only: it lets a normal browser receive the
 * launch cookie, which the desktop window otherwise sets itself.
 * `allowNewerData` opens a database that a newer Albarque has changed, after
 * the user chose "Open anyway".
 * `phoneAccess` offers the separate listener for paired phones (desktop/phone-access.mjs).
 * `onSignInReturn` receives the path a browser came back to after mail or
 * calendar sign-in (desktop only); the host opens it in the app window.
 * @typedef {{ port: number, secret: string, encryptionKey: string, dev: boolean, appDir: string, dataDir: string, browserLogin?: boolean, temporarySession?: boolean, turbopack?: boolean, allowNewerData?: boolean, onSignInReturn?: (path: string) => void, phoneAccess?: { onPaired?: (name: string) => void, relay?: import("./phone-relay.mjs").RelaySettings } }} StartOptions
 */

export const BROWSER_LOGIN_PATH = "/__dev/login";

/** @type {http.Server | null} */
let server = null;
/** Hot reload's WebSockets, which `closeAllConnections` does not reach. */
const upgraded = new Set();
/** @type {ReturnType<typeof createPhoneAccess> | null} */
let phones = null;

/** @param {StartOptions} start */
export async function startServer(start) {
  process.env.ALBARQUE_DATABASE = "local";
  process.env.ALBARQUE_DATA_DIR = start.dataDir;
  process.env.ALBARQUE_TEMPORARY_SESSION = start.temporarySession ? "1" : "0";
  process.env.ALBARQUE_MIGRATIONS_DIR = path.join(start.appDir, "db", "migrations");
  if (start.allowNewerData) process.env.ALBARQUE_ALLOW_NEWER_DATA = "1";
  // Code that reads the app's own files uses this, not the working folder,
  // which can't be inside app.asar (src/lib/server/app-root.ts).
  process.env.ALBARQUE_APP_DIR = start.appDir;
  // Behave as the desktop app (see src/instrumentation.ts).
  process.env.ALBARQUE_DESKTOP = "1";
  // Sends go through the queue: that gives Undo, scheduled sending, and the
  // held list for messages that were due while the app was closed.
  process.env.ALBARQUE_SAFE_SEND_ENABLED ??= "true";
  // The master key, unlocked by the host (desktop/keys.mjs, or
  // scripts/dev-data.mjs). It protects mail credentials and drafts.
  if (Buffer.from(start.encryptionKey ?? "", "base64").length !== 32) throw new Error("The app's encryption key is missing.");
  process.env.ALBARQUE_ENCRYPTION_KEY = start.encryptionKey;
  // OAuth redirects come back to this window's origin.
  process.env.ALBARQUE_APP_URL = `http://localhost:${start.port}`;
  // Mail accounts of every kind, synced by the background work.
  process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL ??= "true";
  process.env.ALBARQUE_ADDITIONAL_EMAIL_PROVIDERS ??= "true";
  // Updates: Alba reads new mail, calendar and project changes in the background
  // and writes short notes about what changed; Today shows the ones that matter now.
  // The hosted service switched this on with a flag the desktop app never set.
  process.env.ALBARQUE_CONNECTED_UPDATES ??= "on";
  await applyBundledOAuthClients(start.appDir);
  if (!start.dev) process.env.NODE_ENV = "production";
  const launch = { port: start.port, secret: start.secret };

  // Imported only now, so next.config.mjs sees local mode.
  const { default: next } = await import("next");
  // Next.js must know the host name the window uses. With any other name it
  // treats its own locale rewrites as external, proxies them back to itself,
  // and the locale redirect then loops.
  const nextApp = next({ dev: start.dev, turbopack: Boolean(start.turbopack), dir: start.appDir, hostname: "localhost", port: start.port });
  await nextApp.prepare();
  await databaseOpened();
  const handle = nextApp.getRequestHandler();
  const upgrade = nextApp.getUpgradeHandler();

  server = http.createServer((req, res) => {
    if (start.dev && start.browserLogin && answerBrowserLogin(req, res, launch)) return;
    if (!isAllowedRequest(req.headers, launch, Boolean(start.browserLogin))) {
      const signInReturn = start.onSignInReturn ? signInReturnPath({ method: req.method, url: req.url, host: req.headers.host }, start.port) : null;
      if (signInReturn && start.onSignInReturn) {
        // The user's browser, back from Google or Microsoft. It has no launch
        // cookie and runs nothing here: the window finishes the sign-in.
        start.onSignInReturn(signInReturn);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'"
        }).end(signInReturnPage(req.headers["accept-language"]));
        return;
      }
      if (process.env.ALBARQUE_DEBUG_GUARD) {
        console.warn(`refused ${req.method} ${JSON.stringify(req.url)} host=${JSON.stringify(req.headers.host)} cookie=${req.headers.cookie ? "present" : "absent"}`);
      }
      res.writeHead(403, { "Content-Type": "text/plain" }).end(
        start.browserLogin ? "Forbidden. Open the sign-in link that `npm run dev:web` printed." : "Forbidden"
      );
      return;
    }
    delete req.headers[LAUNCH_HEADER];
    void handle(req, res);
  });
  server.on("upgrade", (req, socket, head) => {
    // Development hot reload uses a WebSocket; it needs the same secret.
    if (!isAllowedRequest(req.headers, launch, Boolean(start.browserLogin))) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    delete req.headers[LAUNCH_HEADER];
    upgraded.add(socket);
    socket.once("close", () => upgraded.delete(socket));
    void upgrade(req, socket, head);
  });
  await new Promise((resolve, reject) => {
    server?.once("error", reject);
    // Loopback only: nothing on the network can connect.
    server?.listen(start.port, LOOPBACK_HOST, () => resolve(undefined));
  });
  if (start.phoneAccess) {
    const settings = start.phoneAccess.relay ?? relaySettings(process.env);
    phones = createPhoneAccess({
      dataDir: start.dataDir, appPort: start.port, handle, onPaired: start.phoneAccess.onPaired,
      relay: settings && { settings, encryptionKey: start.encryptionKey }
    });
    await phones.start();
  }
}

/**
 * Reads or changes phone access. Reached only from the app's window, through
 * the main process: no web request can pair or remove a phone.
 * @param {unknown} action
 * @param {unknown} [value]
 */
export async function phoneAccessCommand(action, value) {
  if (!phones) throw new Error("unavailable");
  return phones.command(action, value);
}

/**
 * Waits for the startup hook (src/instrumentation.ts) to open the database,
 * and fails the start if it couldn't, such as when a newer Albarque changed
 * it. In production Next.js runs the hook in the background and only logs
 * its errors, so without this the window would open on a broken app.
 * Gives up waiting after a while rather than hold the start forever.
 */
async function databaseOpened(timeoutMs = 4 * 60_000) {
  const store = /** @type {{ __albarqueLocalDatabase?: Promise<unknown>, __albarqueLocalDatabaseError?: unknown }} */ (globalThis);
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (store.__albarqueLocalDatabaseError) throw store.__albarqueLocalDatabaseError;
    if (store.__albarqueLocalDatabase) {
      await store.__albarqueLocalDatabase;
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Answers the development sign-in link by setting the launch cookie. The link
 * must carry the secret, and the same host and secret checks apply to it as to
 * every other request. Returns false for any other path.
 * @param {http.IncomingMessage} req
 * @param {http.ServerResponse} res
 * @param {{ port: number, secret: string }} launch
 */
export function answerBrowserLogin(req, res, launch) {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname !== BROWSER_LOGIN_PATH) return false;
  const cookie = `${LAUNCH_COOKIE}=${url.searchParams.get("token") ?? ""}`;
  if (!isAllowedRequest({ host: req.headers.host, cookie }, launch, true)) {
    res.writeHead(403, { "Content-Type": "text/plain" }).end("Forbidden");
    return true;
  }
  res.writeHead(303, {
    "Set-Cookie": `${cookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000`,
    "Cache-Control": "no-store",
    Location: "/"
  }).end();
  return true;
}

/**
 * Albarque's own Google and Microsoft app registrations, unless the
 * environment names others.
 * @param {string} appDir
 */
async function applyBundledOAuthClients(appDir) {
  /** @type {{ google?: { clientId?: string, clientSecret?: string }, microsoft?: { clientId?: string } }} */
  let clients = {};
  try {
    const desktop = path.join(appDir, "desktop");
    clients = JSON.parse(await readFile(path.join(desktop, "generated", "oauth-clients.json"), "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return readFile(path.join(desktop, "oauth-clients.json"), "utf8");
    }));
  } catch {
    // No bundled registrations: Gmail and Outlook show as needing setup.
  }
  /** @param {string} name @param {unknown} value */
  const fill = (name, value) => {
    if (!process.env[name]?.trim() && typeof value === "string" && value.trim()) process.env[name] = value.trim();
  };
  fill("GOOGLE_CLIENT_ID", clients.google?.clientId);
  fill("GOOGLE_CLIENT_SECRET", clients.google?.clientSecret);
  fill("MICROSOFT_CLIENT_ID", clients.microsoft?.clientId);
}

export async function stopServer() {
  await phones?.stop();
  phones = null;
  if (server) {
    const closed = new Promise((resolve) => server?.close(() => resolve(undefined)));
    server.closeAllConnections();
    for (const socket of upgraded) socket.destroy();
    await closed;
  }
  // Let background work finish its current step before the database closes.
  const drain = /** @type {{ __albarqueBackgroundDrain?: { stop(graceMs?: number): Promise<unknown> } }} */ (globalThis).__albarqueBackgroundDrain;
  await drain?.stop(5_000).catch(() => undefined);
  // Close the database cleanly so the next launch does not need recovery.
  const store = /** @type {{ __albarqueLocalDatabase?: Promise<{ close(): Promise<void> }> }} */ (globalThis);
  const database = await store.__albarqueLocalDatabase?.catch(() => undefined);
  await database?.close();
}
