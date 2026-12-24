// @ts-check
/**
 * Gets this computer's own web certificate for its relay address, from Let's
 * Encrypt or another ACME service (RFC 8555). The private key is made here and
 * never leaves the computer, so the relay can't read what passes through it.
 * The service checks the address by connecting to it (TLS-ALPN-01, RFC 8737).
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";

export const LETS_ENCRYPT = "https://acme-v02.api.letsencrypt.org/directory";
export const ACME_TLS = "acme-tls/1";

// Just enough DER to write a certificate request and the short-lived test certificate.
/** @param {number} tag @param {...Uint8Array} parts */
function der(tag, ...parts) {
  const body = Buffer.concat(parts);
  const size = [];
  for (let left = body.length; left > 0; left >>>= 8) size.unshift(left & 255);
  return Buffer.concat([Buffer.from(body.length < 128 ? [tag, body.length] : [tag, 128 | size.length, ...size]), body]);
}
const sequence = (/** @type {Uint8Array[]} */ ...parts) => der(0x30, ...parts);
const octets = (/** @type {Uint8Array} */ value) => der(0x04, value);
const bits = (/** @type {Uint8Array} */ value) => der(0x03, Buffer.from([0]), value);
/** @param {string} dotted */
function oid(dotted) {
  const [first, second, ...rest] = dotted.split(".").map(Number);
  const bytes = [first * 40 + second];
  for (const value of rest) {
    const group = [value & 127];
    for (let left = Math.floor(value / 128); left > 0; left = Math.floor(left / 128)) group.unshift(128 | (left & 127));
    bytes.push(...group);
  }
  return der(0x06, Buffer.from(bytes));
}
const ECDSA_SHA256 = sequence(oid("1.2.840.10045.4.3.2"));
const addressExtension = (/** @type {string} */ host) => sequence(oid("2.5.29.17"), octets(sequence(der(0x82, Buffer.from(host, "ascii")))));
/** @param {import("node:crypto").KeyObject} key */
const publicDer = (key) => createPublicKey(key).export({ type: "spki", format: "der" });
/** @param {Buffer} body @param {import("node:crypto").KeyObject} key */
const signed = (body, key) => sequence(body, ECDSA_SHA256, bits(sign("sha256", body, key)));

function newKey() {
  return generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
}
/** @param {import("node:crypto").KeyObject} key */
const pem = (key) => /** @type {string} */ (key.export({ type: "pkcs8", format: "pem" }));

/** @param {string} host @param {import("node:crypto").KeyObject} key */
export function certificateRequest(host, key) {
  const extensions = sequence(oid("1.2.840.113549.1.9.14"), der(0x31, sequence(addressExtension(host))));
  return signed(sequence(der(0x02, Buffer.from([0])), sequence(), publicDer(key), der(0xa0, extensions)), key);
}

/** The self-signed certificate that answers the address check. @param {string} host @param {string} keyAuthorization */
export function challengeCertificate(host, keyAuthorization) {
  const key = newKey();
  const name = sequence(der(0x31, sequence(oid("2.5.4.3"), der(0x0c, Buffer.from("albarque-check")))));
  const time = (/** @type {number} */ at) => der(0x17, Buffer.from(new Date(at).toISOString().replace(/^..|[-:T]|\.\d+/g, "")));
  const proof = createHash("sha256").update(keyAuthorization).digest();
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, Buffer.from([1]), randomBytes(8)), ECDSA_SHA256, name,
    sequence(time(Date.now() - 86_400_000), time(Date.now() + 7 * 86_400_000)), name, publicDer(key),
    der(0xa3, sequence(addressExtension(host), sequence(oid("1.3.6.1.5.5.7.1.31"), der(0x01, Buffer.from([255])), octets(octets(proof)))))
  );
  const lines = signed(body, key).toString("base64").match(/.{1,64}/g) ?? [];
  return { key: pem(key), cert: `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n` };
}

/**
 * @param {{
 *   host: string, directory?: string, accountKey?: string, signal: AbortSignal,
 *   answer: (challenge: { key: string, cert: string } | null) => void
 * }} options `answer` puts up the check's certificate, and takes it down again with null
 * @returns {Promise<{ key: string, cert: string, accountKey: string }>}
 */
export async function requestCertificate({ host, directory = LETS_ENCRYPT, accountKey, signal, answer }) {
  const account = accountKey ? createPrivateKey(accountKey) : newKey();
  const { x, y } = createPublicKey(account).export({ format: "jwk" });
  const jwk = { crv: "P-256", kty: "EC", x, y };
  const encode = (/** @type {unknown} */ value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
  const limit = () => AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  const service = await (await fetch(directory, { signal: limit() })).json();
  /** @type {string | null} */
  let nonce = null;
  /** @type {string | undefined} */
  let kid;

  /** @param {string} url @param {unknown} payload "" reads @returns {Promise<{ response: Response, body: any }>} */
  async function post(url, payload = "", tries = 5) {
    nonce ??= (await fetch(service.newNonce, { method: "HEAD", signal: limit() })).headers.get("replay-nonce");
    const head = encode({ alg: "ES256", nonce, url, ...(kid ? { kid } : { jwk }) });
    const body = payload === "" ? "" : encode(payload);
    const signature = sign("sha256", Buffer.from(`${head}.${body}`), { key: account, dsaEncoding: "ieee-p1363" }).toString("base64url");
    const response = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/jose+json" }, body: JSON.stringify({ protected: head, payload: body, signature }), signal: limit()
    });
    nonce = response.headers.get("replay-nonce");
    const text = await response.text();
    const parsed = response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
    if (response.ok) return { response, body: parsed };
    if (parsed?.type === "urn:ietf:params:acme:error:badNonce" && tries > 1) return post(url, payload, tries - 1);
    throw new Error(`certificate: ${typeof parsed?.type === "string" ? parsed.type.split(":").at(-1) : response.status}`);
  }

  /** Waits for the service to finish with something. @param {string} url @param {string[]} waiting */
  async function settled(url, waiting) {
    for (let i = 0; i < 40; i += 1) {
      const { body } = await post(url);
      if (!waiting.includes(body.status)) return body;
      await new Promise((resolve) => setTimeout(resolve, 1500));
      signal.throwIfAborted();
    }
    throw new Error("certificate: timeout");
  }

  kid = (await post(service.newAccount, { termsOfServiceAgreed: true })).response.headers.get("location") ?? undefined;
  const created = await post(service.newOrder, { identifiers: [{ type: "dns", value: host }] });
  const orderUrl = created.response.headers.get("location") ?? "";
  for (const url of created.body.authorizations) {
    const { body } = await post(url);
    if (body.status === "valid") continue;
    const challenge = body.challenges.find((/** @type {{ type: string }} */ each) => each.type === "tls-alpn-01");
    if (!challenge) throw new Error("certificate: no-challenge");
    const thumbprint = createHash("sha256").update(JSON.stringify(jwk)).digest("base64url");
    answer(challengeCertificate(host, `${challenge.token}.${thumbprint}`));
    try {
      await post(challenge.url, {});
      if ((await settled(url, ["pending"])).status !== "valid") throw new Error("certificate: address-check");
    } finally {
      answer(null);
    }
  }
  const key = newKey();
  await post(created.body.finalize, { csr: certificateRequest(host, key).toString("base64url") });
  const order = await settled(orderUrl, ["pending", "ready", "processing"]);
  if (order.status !== "valid") throw new Error("certificate: order");
  return { key: pem(key), cert: (await post(order.certificate)).body, accountKey: pem(account) };
}
