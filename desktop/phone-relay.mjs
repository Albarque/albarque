// @ts-check
/**
 * Phone access through the Albarque relay (docs/phone-access.md#relay): keeps
 * the connection to the relay, this computer's certificate, and the HTTPS server
 * that ends a phone's encryption here. Requests then meet the same phone guard
 * as Tailscale's.
 */
import { createCipheriv, createDecipheriv, generateKeyPairSync, hkdfSync, randomBytes, X509Certificate } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";
import tls from "node:tls";
import { ACME_TLS, requestCertificate } from "./relay-certificate.mjs";
import { openRelayLink } from "./relay-link.mjs";
import { LOOPBACK_HOST } from "./shell.mjs";

const FILE = "phone-relay.json";
const RENEW_CHECK_MS = 6 * 60 * 60_000;
const FIRST_RETRY_MS = 10 * 60_000;
const LONGEST_RETRY_MS = 12 * 60 * 60_000;

/**
 * @typedef {{ domain: string, directory?: string, port?: number, connectTo?: string }} RelaySettings
 * @typedef {"off" | "connecting" | "not-allowed" | "certificate" | "certificate-failed" | "ready"} RelayStatus
 * @typedef {{ enabled: boolean, identityKey?: string, accountKey?: string, key?: string, cert?: string, certHost?: string }} Kept
 */

/**
 * Which relay to use, from ALBARQUE_RELAY. Unset hides the choice: there is no public relay yet.
 * @param {NodeJS.ProcessEnv} env
 * @returns {RelaySettings | undefined}
 */
export function relaySettings(env) {
  const domain = env.ALBARQUE_RELAY?.trim().toLowerCase();
  return domain && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) && domain.length < 200 ? { domain } : undefined;
}

/**
 * @param {{
 *   dataDir: string, encryptionKey: string, settings: RelaySettings,
 *   handle: (req: http.IncomingMessage, res: http.ServerResponse, phoneAddress: string) => void
 * }} options
 */
export function createPhoneRelay({ dataDir, encryptionKey, settings, handle }) {
  const file = path.join(dataDir, FILE);
  // The file holds private keys, so it is locked with the app's master key, as mail passwords are.
  const lock = Buffer.from(hkdfSync("sha256", Buffer.from(encryptionKey, "base64"), "", "albarque-phone-relay-v1", 32));
  /** @type {Kept} */
  let kept = { enabled: false };
  /** @type {RelayStatus} */
  let status = "off";
  /** @type {ReturnType<typeof openRelayLink> | null} */
  let link = null;
  /** @type {https.Server | null} */
  let server = null;
  /** @type {AbortController | null} */
  let running = null;
  /** @type {tls.SecureContext | null} */
  let check = null;
  let certifying = false;
  let certificateFailures = 0;
  /** No new request before this, even when the connection to the relay comes and goes. */
  let nextCertificateTry = 0;
  /** @type {NodeJS.Timeout | undefined} */
  let renewal;
  /** The phone behind each loopback connection, by its port here. @type {Map<number, string>} */
  const phoneAddresses = new Map();
  /** @type {Set<import("node:stream").Duplex>} */
  const streams = new Set();

  async function save() {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", lock, nonce);
    const sealed = Buffer.concat([nonce, cipher.update(JSON.stringify(kept), "utf8"), cipher.final(), cipher.getAuthTag()]);
    const temporary = `${file}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify({ v: 1, sealed: sealed.toString("base64") }) + "\n", { mode: 0o600 });
    await rename(temporary, file);
  }

  async function load() {
    try {
      const sealed = Buffer.from(JSON.parse(await readFile(file, "utf8")).sealed, "base64");
      const open = createDecipheriv("aes-256-gcm", lock, sealed.subarray(0, 12), { authTagLength: 16 });
      open.setAuthTag(sealed.subarray(-16));
      kept = JSON.parse(Buffer.concat([open.update(sealed.subarray(12, -16)), open.final()]).toString("utf8"));
    } catch {
      // Never used, or made with another master key: start again, with a new address.
    }
  }

  /** Whether the saved certificate is for this address and has at least a third of its life left. @param {number} share */
  function certificateLasts(share) {
    if (!kept.cert || !kept.key || !link || kept.certHost !== link.host) return false;
    const { validFrom, validTo } = new X509Certificate(kept.cert);
    const from = Date.parse(validFrom);
    const to = Date.parse(validTo);
    return to - Date.now() > (to - from) * share;
  }

  async function certify() {
    const run = running;
    if (!run || !link || certifying) return;
    clearTimeout(renewal);
    let wait = RENEW_CHECK_MS;
    const early = nextCertificateTry - Date.now();
    if (!certificateLasts(1 / 3) && early > 0) {
      wait = early;
      if (!certificateLasts(0)) status = "certificate-failed";
    } else if (!certificateLasts(1 / 3)) {
      certifying = true;
      const usable = certificateLasts(0);
      if (!usable) status = "certificate";
      try {
        const { host } = link;
        const made = await requestCertificate({
          host, directory: settings.directory, accountKey: kept.accountKey, signal: run.signal,
          answer: (challenge) => { check = challenge && tls.createSecureContext(challenge); }
        });
        if (run.signal.aborted) return;
        kept = { ...kept, ...made, certHost: host };
        await save();
        certificateFailures = 0;
      } catch (error) {
        if (run.signal.aborted) return;
        // The reason has no personal data: a fixed word, or the service's own error type.
        console.warn("Phone relay certificate failed:", error instanceof Error ? error.message : "unknown");
        if (!usable) status = "certificate-failed";
        // The service limits how often it may be asked.
        wait = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** certificateFailures);
        certificateFailures += 1;
        nextCertificateTry = Date.now() + wait;
      } finally {
        certifying = false;
      }
    }
    if (certificateLasts(0)) {
      server?.setSecureContext({ key: kept.key, cert: kept.cert, minVersion: "TLSv1.2" });
      status = "ready";
    }
    renewal = setTimeout(() => void certify(), wait);
  }

  /** @param {import("node:http2").ServerHttp2Stream} stream @param {string} address */
  function onPhone(stream, address) {
    streams.add(stream);
    stream.once("close", () => streams.delete(stream));
    stream.once("data", (hello) => {
      stream.pause();
      stream.unshift(hello);
      if (hello.includes(ACME_TLS)) return answerCheck(stream);
      const target = server?.address();
      if (status !== "ready" || !target || typeof target !== "object") return stream.destroy();
      const inner = net.connect(target.port, LOOPBACK_HOST, () => {
        const { localPort } = inner;
        if (localPort) {
          phoneAddresses.set(localPort, address);
          inner.once("close", () => phoneAddresses.delete(localPort));
        }
        stream.pipe(inner);
        inner.pipe(stream);
      });
      inner.on("error", () => stream.destroy());
      inner.once("close", () => stream.destroy());
      stream.once("close", () => inner.destroy());
    });
  }

  /** The certificate service, checking that this computer has the address. @param {import("node:stream").Duplex} stream */
  function answerCheck(stream) {
    if (!check) return void stream.destroy();
    const socket = new tls.TLSSocket(stream, { isServer: true, secureContext: check, ALPNProtocols: [ACME_TLS] });
    socket.on("error", () => stream.destroy());
    socket.setTimeout(10_000, () => stream.destroy());
    socket.resume();
  }

  async function open() {
    running = new AbortController();
    if (!kept.identityKey) {
      kept = { ...kept, identityKey: /** @type {string} */ (generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" })) };
      await save();
    }
    // Strangers can reach this one, so it gives slow or silent callers little time.
    const next = https.createServer({ headersTimeout: 15_000, handshakeTimeout: 15_000, keepAliveTimeout: 60_000 }, (req, res) => {
      const address = phoneAddresses.get(req.socket.remotePort ?? 0);
      // Another program on this computer, not the relay.
      if (address === undefined) return res.writeHead(403).end();
      handle(req, res, address);
    });
    next.on("tlsClientError", (_error, socket) => socket.destroy());
    await new Promise((resolve, reject) => {
      next.once("error", reject);
      next.listen(0, LOOPBACK_HOST, () => resolve(undefined));
    });
    server = next;
    status = "connecting";
    link = openRelayLink({
      ...settings, identityKey: /** @type {string} */ (kept.identityKey), onPhone,
      onState(state) {
        if (state !== "connected") status = state;
        else void certify();
      }
    });
  }

  async function close() {
    running?.abort();
    running = null;
    clearTimeout(renewal);
    link?.stop();
    link = null;
    check = null;
    status = "off";
    for (const stream of streams) stream.destroy();
    const closing = server;
    server = null;
    if (!closing) return;
    const closed = new Promise((resolve) => closing.close(resolve));
    closing.closeAllConnections();
    await closed;
  }

  return {
    async start() {
      await load();
      if (kept.enabled) await open().catch(() => undefined);
    },
    /** @param {boolean} on */
    async setEnabled(on) {
      if (on && !link) await open();
      if (!on) await close();
      kept = { ...kept, enabled: on };
      await save();
    },
    stop: close,
    /** This computer's address on the relay, once it has one. */
    get host() { return link?.host ?? null; },
    /** What Settings shows. `name` is what the relay's owner needs to allow this computer. */
    state() { return { enabled: kept.enabled, status, name: link?.name ?? null }; }
  };
}
