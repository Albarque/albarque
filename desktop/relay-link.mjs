// @ts-check
/**
 * This computer's connection to the Albarque relay. The computer calls out, so
 * no router or firewall has to be opened, and the relay then hands each phone's
 * still-encrypted connection to it as an HTTP/2 stream.
 */
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import http2 from "node:http2";
import tls from "node:tls";

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
const WINDOW = 1024 * 1024;
const HANDSHAKE_MS = 15_000;
/** The relay pings every 30 seconds; this much silence means the connection is dead. */
const SILENCE_MS = 75_000;
const LONGEST_WAIT_MS = 60_000;
const REFUSED_WAIT_MS = 5 * 60_000;

/** @param {string} identityKey PEM @returns {{ raw: Buffer, name: string }} */
export function relayIdentity(identityKey) {
  const raw = Buffer.from(createPublicKey(identityKey).export({ format: "jwk" }).x ?? "", "base64url");
  return { raw, name: relayName(raw) };
}

/** This computer's name on the relay: 130 bits of a hash of its public key. The relay works it out the same way. @param {Uint8Array} raw */
export function relayName(raw) {
  let name = "";
  let value = 0;
  let bits = 0;
  for (const byte of createHash("sha256").update(raw).digest()) {
    value = ((value << 8) | byte) & 0xfff;
    bits += 8;
    while (bits >= 5 && name.length < 26) {
      bits -= 5;
      name += BASE32[(value >> bits) & 31];
    }
  }
  return name;
}

/**
 * @param {{
 *   domain: string, port?: number, connectTo?: string, identityKey: string,
 *   onPhone: (stream: import("node:http2").ServerHttp2Stream, address: string) => void,
 *   onState: (state: "connecting" | "connected" | "not-allowed") => void
 * }} options `connectTo` is for tests: the machine to call instead of looking the relay up
 */
export function openRelayLink({ domain, port = 443, connectTo, identityKey, onPhone, onState }) {
  const host = `connect.${domain}`;
  const key = createPrivateKey(identityKey);
  const { raw, name } = relayIdentity(identityKey);
  let stopped = false;
  let failures = 0;
  /** @type {NodeJS.Timeout | undefined} */
  let retry;
  /** @type {tls.TLSSocket | null} */
  let current = null;

  function open() {
    onState("connecting");
    // Checked against the usual public authorities, so nobody can stand in for the relay.
    const socket = tls.connect({ host: connectTo ?? host, port, servername: host, minVersion: "TLSv1.3", noDelay: true });
    current = socket;
    let refused = false;
    const deadline = setTimeout(() => socket.destroy(), HANDSHAKE_MS);
    socket.on("error", () => undefined);
    socket.once("close", () => {
      clearTimeout(deadline);
      if (current === socket) current = null;
      if (stopped) return;
      failures += 1;
      onState(refused ? "not-allowed" : "connecting");
      const wait = refused ? REFUSED_WAIT_MS : Math.min(LONGEST_WAIT_MS, 1000 * 2 ** Math.min(failures - 1, 6));
      // Spread out, so a restarted relay isn't called by everyone at once.
      retry = setTimeout(open, wait * (0.5 + Math.random() / 2));
    });
    void join(socket).then((answer) => {
      if (answer !== "joined") {
        refused = answer === "not-allowed";
        socket.destroy();
        return;
      }
      clearTimeout(deadline);
      failures = 0;
      onState("connected");
    }).catch(() => socket.destroy());
  }

  /** @param {tls.TLSSocket} socket */
  async function join(socket) {
    const { v, nonce } = JSON.parse(await readLine(socket));
    if (v !== 1 || typeof nonce !== "string" || nonce.length > 100) return "unknown-relay";
    const signature = sign(null, Buffer.from(`albarque-relay-v1\n${host}\n${nonce}`), key);
    // Node aborts the process if HTTP/2 takes a socket over during a write, so let this one finish first.
    await new Promise((resolve, reject) => socket.write(
      JSON.stringify({ v: 1, key: raw.toString("base64url"), signature: signature.toString("base64url") }) + "\n",
      (error) => error ? reject(error) : setImmediate(resolve)
    ));
    const answer = JSON.parse(await readLine(socket));
    if (!answer.ok || answer.name !== name) return answer.error === "not-allowed" ? "not-allowed" : "unknown-relay";
    if (socket.destroyed) return "closed";
    const session = http2.performServerHandshake(socket, { settings: { initialWindowSize: WINDOW, maxConcurrentStreams: 100 } });
    session.on("error", () => undefined);
    session.setLocalWindowSize(16 * WINDOW);
    session.setTimeout(SILENCE_MS, () => session.destroy());
    // A ping alone doesn't count as activity for the timer above.
    session.on("ping", () => session.setTimeout(SILENCE_MS));
    session.once("close", () => socket.destroy());
    session.on("stream", (stream, headers) => {
      stream.on("error", () => undefined);
      if (headers[":path"] !== "/phone") return stream.close();
      stream.respond({ ":status": 200 });
      const address = headers["x-phone-address"];
      onPhone(stream, typeof address === "string" ? address.slice(0, 64) : "");
    });
    return "joined";
  }

  open();
  return {
    name,
    host: `${name}.${domain}`,
    stop() {
      stopped = true;
      clearTimeout(retry);
      current?.destroy();
    }
  };
}

/** One line of at most 1 KB, leaving anything after it in the socket. @param {tls.TLSSocket} socket @returns {Promise<string>} */
function readLine(socket) {
  return new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    const finish = () => {
      socket.off("readable", read);
      socket.off("close", closed);
    };
    const closed = () => { finish(); reject(new Error("closed")); };
    const read = () => {
      for (let chunk = socket.read(); chunk !== null; chunk = socket.read()) {
        bytes = Buffer.concat([bytes, chunk]);
        const end = bytes.indexOf(10);
        if (end >= 0) {
          finish();
          if (end + 1 < bytes.length) socket.unshift(bytes.subarray(end + 1));
          return resolve(bytes.toString("utf8", 0, end));
        }
        if (bytes.length > 1024) { finish(); return reject(new Error("too-long")); }
      }
    };
    socket.on("readable", read);
    socket.once("close", closed);
    read();
  });
}
