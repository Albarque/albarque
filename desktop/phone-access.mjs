// @ts-check
/**
 * Phone access: lets the user's own phone open this computer's Albarque through
 * Tailscale or the Albarque relay (desktop/phone-relay.mjs). Each is off until
 * the user turns it on. See docs/phone-access.md.
 *
 * The phone never reaches the window's server. It gets a second listener, also
 * on loopback, that `tailscale serve` forwards to, with its own guard: the exact
 * host name, a key held by one paired phone, and a list of what a
 * phone may do. Kept free of Electron imports.
 */
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { phonePairingPage } from "./phone-pairing-page.mjs";
import { createPhoneRelay } from "./phone-relay.mjs";
import { LAUNCH_HEADER, LOOPBACK_HOST, readCookie } from "./shell.mjs";

export const PHONE_COOKIE = "__Host-albarque_phone";
export const PAIR_PATH = "/__phone/pair";
const FILE = "phone-access.json";
/** No look-alikes (I, O, 0, 1). 32 letters, so each carries 5 bits. */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10;
const CODE_TTL_MS = 5 * 60_000;
const MAX_WRONG_CODES = 10;
/**
 * Anyone can find a relay address (certificates are listed publicly) and try
 * codes on it, so there each caller gets a few tries and strangers can't easily
 * use up the owner's code. A thousand tries at 50 bits is still no chance.
 */
const MAX_WRONG_CODES_RELAY = 1000;
const MAX_WRONG_CODES_EACH = 5;
const MAX_PHONES = 10;
/** A phone unused for this long must pair again. */
export const IDLE_LIMIT_MS = 30 * 24 * 60 * 60_000;
const SEEN_SAVE_MS = 60 * 60_000;
/** Shown to anyone on the tailnet: the public name and icons, for "Add to Home Screen". */
const PUBLIC_FILES = new Set(["/manifest.webmanifest", "/apple-icon.png", "/icon.png", "/brand/albarque-icon-192.png", "/brand/albarque-icon-512.png"]);

/**
 * @typedef {{ id: string, name: string, keyHash: string, host: string, login: string | null, createdAt: number, lastSeenAt: number }} Phone
 * @typedef {{ enabled: boolean, port: number | null, address: string | null, phones: Phone[] }} Saved
 * @typedef {{ enabled: boolean, running: boolean, port: number | null, address: string | null,
 *   pairing: { code: string, url: string, expiresAt: number } | null,
 *   relay: { enabled: boolean, status: import("./phone-relay.mjs").RelayStatus, name: string | null } | null,
 *   phones: { id: string, name: string, createdAt: number, lastSeenAt: number }[] }} PhoneAccessState
 * @typedef {{ relay: boolean, host: string, caller: string }} Way how a request came in
 */

/**
 * The host (and port) `tailscale serve` prints, from what the user pasted. Only
 * Tailscale names: another tunnel could put the workspace on the open internet.
 * @param {unknown} value
 * @returns {string | null}
 */
export function parsePhoneAddress(value) {
  if (typeof value !== "string" || value.length > 300) return null;
  const text = value.trim().toLowerCase();
  let url;
  try {
    url = new URL(text.includes("://") ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.){2,}ts\.net$/.test(url.hostname) ? url.host : null;
}

/** Everyday parts of the app. An area not named here is refused, so a new one starts out closed to phones. */
const AREAS = new Set([
  "account", "activity", "agent", "approvals", "calendar", "changes", "email", "extensions", "feedback", "knowledge",
  "local-files", "manager", "memory", "notes", "opportunities", "projects", "proposals", "relationships", "review",
  "suggestion-groups", "tasks", "today", "usage", "work", "workspace"
]);
/** Refused whatever the method: sign-ins that must finish on the computer, and copies of everything. */
const COMPUTER_ONLY = [
  /^email\/accounts\/oauth(\/|$)/, /^email\/connectors\/gmail\/oauth(\/|$)/, /^calendar\/connectors\/google\/oauth(\/|$)/,
  /^email\/verify-forwarding$/, /^workspace\/(export|canonical-note-backups)(\/|$)/, /^extensions\/[^/]+\/export$/
];
/** Changes to accounts, credentials, permissions and installed extensions, and deletions that can't be undone. */
const COMPUTER_ONLY_WRITES = [
  /^account$/, /^usage(\/|$)/, /^calendar\/connectors(\/|$)/, /^email\/(connectors|outgoing)(\/|$)/, /^email\/messages\/delete-forever$/,
  /^email\/accounts(?!\/refresh$|\/[^/]+\/(sync|search|recent-triage)$)(\/|$)/,
  /^extensions(\/[^/]+)?$/, /^manager\/updates\/(devices|preferences)$/, /^approvals\/reset$/,
  /^workspace\/(?!(mutations(\/undo)?|manual-setup|sessions|calendar-color)$)/
];

/**
 * Whether a paired phone may make this request.
 * @param {string | undefined} method
 * @param {string | undefined} url the raw request target
 */
export function phoneMayRequest(method, url) {
  const raw = (url ?? "").split("?")[0];
  // Refuse any path that could be read two ways, before comparing it with the lists.
  if (!raw.startsWith("/") || raw.includes("//") || raw.includes("\\") || /%(?:2f|5c|25|00)/i.test(raw)) return false;
  let pathname;
  try {
    pathname = decodeURIComponent(raw);
  } catch {
    return false;
  }
  if (pathname.split("/").some((part) => part === "." || part === "..")) return false;
  const read = method === "GET" || method === "HEAD";
  const api = /^\/api(?:\/|$)(.*)$/i.exec(pathname);
  // Pages and their files. Nothing outside /api takes writes.
  if (!api) return read;
  const route = api[1].replace(/\/$/, "").toLowerCase();
  if (!AREAS.has(route.split("/")[0]) || COMPUTER_ONLY.some((rule) => rule.test(route))) return false;
  return read || !COMPUTER_ONLY_WRITES.some((rule) => rule.test(route));
}

/** @param {string} value */
const hash = (value) => createHash("sha256").update(value).digest("hex");

/** @param {string} a @param {string} b */
function same(a, b) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** @param {unknown} value */
const normalizeCode = (value) => typeof value === "string" ? value.slice(0, 40).toUpperCase().replace(/[^A-Z0-9]/g, "") : "";

function newCode() {
  return Array.from(randomBytes(CODE_LENGTH), (byte) => CODE_ALPHABET[byte & 31]).join("");
}

/** A name for the list of phones, from the browser's own description. @param {string | undefined} agent */
export function phoneName(agent = "") {
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Android/.test(agent)) return /Mobile/.test(agent) ? "Android phone" : "Android tablet";
  if (/Macintosh/.test(agent)) return "Mac or iPad";
  return "Browser";
}

/** @param {unknown} value @returns {Saved} */
function parseSaved(value) {
  const input = /** @type {Record<string, any>} */ (value && typeof value === "object" ? value : {});
  const port = Number.isInteger(input.port) && input.port > 1024 && input.port < 65536 ? input.port : null;
  const phones = (Array.isArray(input.phones) ? input.phones : []).filter((phone) =>
    phone && typeof phone.id === "string" && typeof phone.name === "string" && typeof phone.host === "string" && /^[a-f0-9]{64}$/.test(phone.keyHash) &&
    (phone.login === null || typeof phone.login === "string") && Number.isFinite(phone.createdAt) && Number.isFinite(phone.lastSeenAt));
  return { enabled: input.enabled === true, port, address: parsePhoneAddress(input.address), phones: phones.slice(0, MAX_PHONES) };
}

/**
 * @param {{
 *   dataDir: string,
 *   appPort: number,
 *   handle: (req: http.IncomingMessage, res: http.ServerResponse) => unknown,
 *   onPaired?: (name: string) => void,
 *   relay?: { encryptionKey: string, settings: import("./phone-relay.mjs").RelaySettings },
 *   now?: () => number
 * }} options
 */
export function createPhoneAccess({ dataDir, appPort, handle, onPaired, relay: relayOptions, now = Date.now }) {
  const file = path.join(dataDir, FILE);
  /** @type {Saved} */
  let saved = { enabled: false, port: null, address: null, phones: [] };
  /** @type {http.Server | null} */
  let server = null;
  /** @type {{ code: string, expiresAt: number, host: string, wrong: number, wrongBy: Map<string, number> } | null} */
  let pairing = null;
  /** Answers in progress for each phone, so that removing one also cuts its live updates. @type {Map<string, Set<http.ServerResponse>>} */
  const open = new Map();
  /** @type {Map<string, number>} */
  const seenSavedAt = new Map();
  /** @type {Promise<unknown>} */
  let writes = Promise.resolve();
  /** @type {Promise<unknown>} */
  let commands = Promise.resolve();

  const relay = relayOptions && createPhoneRelay({
    dataDir, ...relayOptions,
    handle: (req, res, caller) => receive(req, res, relay?.host ? { relay: true, host: relay.host, caller } : null)
  });

  function save() {
    const next = writes.catch(() => undefined).then(async () => {
      await mkdir(dataDir, { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      await writeFile(temporary, JSON.stringify(saved, null, 2) + "\n", { mode: 0o600 });
      await rename(temporary, file);
    });
    writes = next;
    return next;
  }

  /** @param {number} port */
  function listen(port) {
    const next = http.createServer((req, res) => receive(req, res, saved.address ? { relay: false, host: saved.address, caller: "" } : null));
    return new Promise((resolve, reject) => {
      next.once("error", reject);
      // Loopback only: Tailscale on this computer is the sole way in from outside.
      next.listen(port, LOOPBACK_HOST, () => {
        const address = next.address();
        server = next;
        resolve(typeof address === "object" && address ? address.port : port);
      });
    });
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {Way | null} way */
  function receive(req, res, way) {
    if (!way) return refuse(res, 403, "Forbidden");
    answer(req, res, way).catch(() => {
      if (!res.headersSent) refuse(res, 500, "Something went wrong.");
      else res.destroy();
    });
  }

  async function close() {
    if (pairing?.host === saved.address) pairing = null;
    const closing = server;
    server = null;
    if (!closing) return;
    const closed = new Promise((resolve) => closing.close(resolve));
    closing.closeAllConnections();
    await closed;
  }

  function activePairing() {
    if (pairing && pairing.expiresAt <= now()) pairing = null;
    return pairing;
  }

  /** @returns {PhoneAccessState} */
  function state() {
    const current = activePairing();
    return {
      enabled: saved.enabled,
      running: Boolean(server),
      port: saved.port,
      address: saved.address && `https://${saved.address}`,
      relay: relay?.state() ?? null,
      pairing: current
        // After "#", so the code stays out of server and proxy logs.
        ? { code: current.code, url: `https://${current.host}/#pair=${current.code}`, expiresAt: current.expiresAt }
        : null,
      phones: saved.phones.map(({ id, name, createdAt, lastSeenAt }) => ({ id, name, createdAt, lastSeenAt }))
    };
  }

  /** @param {string} id */
  function disconnect(id) {
    for (const res of open.get(id) ?? []) res.destroy();
    open.delete(id);
  }

  /** The Tailscale account that sent this. The relay's callers could write anything there. @param {http.IncomingMessage} req @param {Way} way @returns {string | null} */
  function loginOf(req, way) {
    if (way.relay) return null;
    const value = req.headers["tailscale-user-login"];
    return typeof value === "string" && value ? value.slice(0, 320) : null;
  }

  /** @param {http.IncomingMessage} req @param {Way} way */
  function phoneOf(req, way) {
    const key = readCookie(req.headers.cookie, PHONE_COOKIE);
    if (!key) return null;
    const keyHash = hash(key);
    const phone = saved.phones.find((each) => same(each.keyHash, keyHash));
    if (!phone || now() - phone.lastSeenAt > IDLE_LIMIT_MS || phone.host !== way.host || phone.login !== loginOf(req, way)) return null;
    return phone;
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {Way} way */
  async function answer(req, res, way) {
    const { headers } = req;
    if (headers.host !== way.host) return refuse(res, 403, "Forbidden");
    // Tailscale marks requests that came from the public internet (Funnel).
    if (!way.relay && headers["tailscale-funnel-request"] !== undefined) return refuse(res, 403, "Albarque can't be opened through Tailscale Funnel.");
    const read = req.method === "GET" || req.method === "HEAD";
    const origin = `https://${way.host}`;
    // Another site, including another computer on the same tailnet, can't act through the phone's key.
    const site = headers["sec-fetch-site"];
    if ((site !== undefined && site !== "same-origin" && site !== "none") || (read ? headers.origin !== undefined && headers.origin !== origin : headers.origin !== origin)) {
      return refuse(res, 403, "Forbidden");
    }
    if (req.method === "POST" && req.url === PAIR_PATH) return pair(req, res, way);

    const phone = phoneOf(req, way);
    if (!phone) {
      if (read && PUBLIC_FILES.has((req.url ?? "").split("?")[0])) return forward(req, res, origin);
      const page = req.method === "GET" && !/^\/(?:api|_next)(?:\/|$)/.test(req.url ?? "") && /\btext\/html\b/.test(headers.accept ?? "");
      if (!page) return refuse(res, 401, "Connect this phone from Albarque on your computer.");
      const nonce = randomBytes(16).toString("base64");
      res.writeHead(401, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
      }).end(phonePairingPage(headers["accept-language"], nonce, PAIR_PATH));
      return;
    }

    if (!phoneMayRequest(req.method, req.url)) {
      res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify({ error: "Do this in Albarque on your computer.", code: "computer_only" }));
      return;
    }
    phone.lastSeenAt = now();
    if (phone.lastSeenAt - (seenSavedAt.get(phone.id) ?? 0) > SEEN_SAVE_MS) {
      seenSavedAt.set(phone.id, phone.lastSeenAt);
      void save().catch(() => undefined);
    }
    const answers = open.get(phone.id) ?? new Set();
    open.set(phone.id, answers.add(res));
    res.once("close", () => answers.delete(res));
    return forward(req, res, origin);
  }

  /**
   * Hands a checked request to the app as if it came from the window, whose
   * address the app's own redirects and origin checks expect.
   * @param {http.IncomingMessage} req
   * @param {http.ServerResponse} res
   * @param {string} outside the address the phone uses
   */
  function forward(req, res, outside) {
    const inside = `http://localhost:${appPort}`;
    const { headers } = req;
    for (const name of Object.keys(headers)) {
      if (/^(?:tailscale-|x-forwarded-|x-middleware-|x-real-ip$|forwarded$)/.test(name)) delete headers[name];
    }
    delete headers[LAUNCH_HEADER];
    headers.host = `localhost:${appPort}`;
    if (headers.origin) headers.origin = inside;
    if (headers.referer) headers.referer = headers.referer.startsWith(`${outside}/`) ? inside + headers.referer.slice(outside.length) : inside;
    // The key is this guard's business only.
    const cookies = (headers.cookie ?? "").split(";").filter((part) => part.trim() && part.split("=")[0].trim() !== PHONE_COOKIE);
    if (cookies.length) headers.cookie = cookies.join(";").trim();
    else delete headers.cookie;

    const writeHead = res.writeHead;
    res.writeHead = /** @type {any} */ (function (/** @type {any[]} */ ...args) {
      const extra = args.at(-1);
      if (extra && typeof extra === "object" && !Array.isArray(extra)) {
        for (const [name, value] of Object.entries(extra)) if (value !== undefined) res.setHeader(name, value);
        args.pop();
      }
      const location = res.getHeader("location");
      if (typeof location === "string" && (location === inside || location.startsWith(`${inside}/`))) res.setHeader("location", outside + location.slice(inside.length));
      return writeHead.apply(res, /** @type {any} */ (args));
    });
    return handle(req, res);
  }

  /** @param {http.IncomingMessage} req @param {http.ServerResponse} res @param {Way} way */
  async function pair(req, res, way) {
    const code = normalizeCode((await readSmallJson(req))?.code);
    const current = activePairing();
    // A code works only at the address it was made for.
    if (!current || current.host !== way.host) return pairingAnswer(res, 410, "expired");
    const wrongBefore = current.wrongBy.get(way.caller) ?? 0;
    if (way.relay && wrongBefore >= MAX_WRONG_CODES_EACH) return pairingAnswer(res, 429, "wrong");
    if (!same(code, current.code)) {
      current.wrong += 1;
      current.wrongBy.set(way.caller, wrongBefore + 1);
      if (current.wrong >= (way.relay ? MAX_WRONG_CODES_RELAY : MAX_WRONG_CODES)) pairing = null;
      return pairingAnswer(res, 403, "wrong");
    }
    // One phone for each code.
    pairing = null;
    if (saved.phones.length >= MAX_PHONES) return pairingAnswer(res, 409, "full");
    const key = randomBytes(32).toString("base64url");
    const at = now();
    /** @type {Phone} */
    const phone = { id: randomUUID(), name: phoneName(req.headers["user-agent"]), keyHash: hash(key), host: way.host, login: loginOf(req, way), createdAt: at, lastSeenAt: at };
    saved = { ...saved, phones: [...saved.phones, phone] };
    try {
      await save();
    } catch (error) {
      saved = { ...saved, phones: saved.phones.filter((each) => each.id !== phone.id) };
      throw error;
    }
    seenSavedAt.set(phone.id, at);
    onPaired?.(phone.name);
    // The idle limit above ends a key sooner; 400 days is the most browsers keep a cookie.
    res.setHeader("Set-Cookie", `${PHONE_COOKIE}=${key}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${400 * 24 * 60 * 60}`);
    return pairingAnswer(res, 200, "paired");
  }

  /** @param {boolean} on */
  async function setEnabled(on) {
    if (!on) {
      saved = { ...saved, enabled: false };
      await close();
      return save();
    }
    if (!server) {
      // Keep the port `tailscale serve` already forwards to, unless something else has taken it.
      const port = await listen(saved.port ?? 0).catch((error) => {
        if (error?.code !== "EADDRINUSE") throw error;
        return listen(0);
      });
      saved = { ...saved, port };
    }
    saved = { ...saved, enabled: true };
    return save();
  }

  /** @param {unknown} action @param {unknown} value */
  async function run(action, value) {
    switch (action) {
      case "get": break;
      case "enable": await setEnabled(value === true); break;
      case "address": {
        const address = parsePhoneAddress(value);
        if (!address) throw new Error("invalid-address");
        if (pairing?.host === saved.address) pairing = null;
        saved = { ...saved, address };
        await save();
        break;
      }
      case "relay":
        if (!relay) throw new Error("unavailable");
        if (value !== true) pairing = null;
        await relay.setEnabled(value === true);
        break;
      case "pair": {
        const host = value === "relay" ? (relay?.state().status === "ready" ? relay.host : null) : server && saved.address;
        if (!host) throw new Error("not-ready");
        if (saved.phones.length >= MAX_PHONES) throw new Error("full");
        pairing = { code: newCode(), expiresAt: now() + CODE_TTL_MS, host, wrong: 0, wrongBy: new Map() };
        break;
      }
      case "cancel": pairing = null; break;
      case "remove":
        saved = { ...saved, phones: saved.phones.filter((phone) => phone.id !== value) };
        if (typeof value === "string") disconnect(value);
        await save();
        break;
      default: throw new Error("unknown-action");
    }
    return state();
  }

  return {
    /** Reads the saved choice and starts listening if it was on. Never stops the app from opening. */
    async start() {
      try {
        saved = parseSaved(JSON.parse(await readFile(file, "utf8")));
      } catch {
        // Never turned on, or unreadable: stay off, with no phones.
      }
      // A taken port shows as "not running" in Settings; moving silently would leave Tailscale pointing at the other program.
      if (saved.enabled && saved.port) await listen(saved.port).catch(() => undefined);
      await relay?.start();
    },
    /** One change at a time. @param {unknown} action @param {unknown} [value] @returns {Promise<PhoneAccessState>} */
    command(action, value) {
      const next = commands.catch(() => undefined).then(() => run(action, value));
      commands = next;
      return next;
    },
    async stop() {
      await close();
      await relay?.stop();
      await writes.catch(() => undefined);
    }
  };
}

/** @param {http.ServerResponse} res @param {number} status @param {string} text */
function refuse(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" }).end(text);
}

/** @param {http.ServerResponse} res @param {number} status @param {string} result */
function pairingAnswer(res, status, result) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify({ result }));
}

/** @param {http.IncomingMessage} req @returns {Promise<any>} */
async function readSmallJson(req) {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 1024) return null;
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
