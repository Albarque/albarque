// @vitest-environment node
import { createHash, generateKeyPairSync, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPhoneAccess } from "./phone-access.mjs";
import { createPhoneRelay, relaySettings } from "./phone-relay.mjs";
import { challengeCertificate } from "./relay-certificate.mjs";
import { relayName } from "./relay-link.mjs";

const HOST = "mzuhvlpymk6xo3epygfy5h4oea.relay.example.test";
/** @type {any} */ let relayOptions;
/** @type {any} */ let relayState;
vi.mock("./phone-relay.mjs", async (original) => {
  const actual = /** @type {any} */ (await original());
  return { ...actual, createPhoneRelay: vi.fn(actual.createPhoneRelay) };
});

describe("the computer's name", () => {
  it("matches the relay's (the same vector is in its tests)", () => {
    expect(relayName(Buffer.alloc(32))).toBe("mzuhvlpymk6xo3epygfy5h4oea");
  });
});

describe("relaySettings", () => {
  it("stays off without a plain host name", () => {
    expect(relaySettings({})).toBeUndefined();
    expect(relaySettings({ ALBARQUE_RELAY: "https://relay.example.com/x" })).toBeUndefined();
    expect(relaySettings({ ALBARQUE_RELAY: " Relay.Example.com " })).toEqual({ domain: "relay.example.com" });
  });
});

describe("the address check's certificate", () => {
  it("names the address and carries the proof", () => {
    const { cert, key } = challengeCertificate(HOST, "token.thumbprint");
    const parsed = new X509Certificate(cert);
    expect(parsed.subjectAltName).toBe(`DNS:${HOST}`);
    expect(parsed.verify(parsed.publicKey)).toBe(true);
    expect(key).toContain("PRIVATE KEY");
    expect(parsed.raw.includes(createHash("sha256").update("token.thumbprint").digest())).toBe(true);
  });
});

describe("what the computer keeps", () => {
  it("locks its keys with the app's master key and keeps its address", async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "albarque-relay-"));
    const options = { dataDir, encryptionKey: Buffer.alloc(32, 7).toString("base64"), settings: { domain: "relay.example.test", connectTo: "127.0.0.1", port: 1 }, handle: () => undefined };
    try {
      const relay = createPhoneRelay(options);
      await relay.start();
      expect(relay.state()).toEqual({ enabled: false, status: "off", name: null });
      await relay.setEnabled(true);
      const { name } = relay.state();
      await relay.stop();
      const file = await readFile(path.join(dataDir, "phone-relay.json"), "utf8");
      expect(file).not.toMatch(/PRIVATE|enabled/);
      const again = createPhoneRelay(options);
      await again.start();
      expect(again.state()).toMatchObject({ enabled: true, name });
      await again.stop();
      const other = createPhoneRelay({ ...options, encryptionKey: Buffer.alloc(32, 8).toString("base64") });
      await other.start();
      expect(other.state().enabled).toBe(false);
    } finally {
      await rm(dataDir, { recursive: true, force: true });
    }
  });
});

describe("requests from the relay", () => {
  /** @type {string} */ let dataDir;
  /** @type {ReturnType<typeof createPhoneAccess>} */ let access;
  /** @type {http.Server} */ let entrance;
  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), "albarque-relay-"));
    relayState = { enabled: true, status: "ready", name: "x" };
    vi.mocked(createPhoneRelay).mockImplementationOnce((options) => {
      relayOptions = options;
      return { start: async () => {}, stop: async () => {}, setEnabled: async () => {}, host: HOST, state: () => relayState };
    });
    access = createPhoneAccess({ dataDir, appPort: 4567, handle: (_req, res) => res.end("app"), relay: { encryptionKey: "", settings: { domain: "relay.example.test" } } });
    await access.start();
    // Stands in for the relay's HTTPS server, which passes on the caller's address.
    entrance = http.createServer((req, res) => relayOptions.handle(req, res, String(req.headers["x-test-caller"] ?? "198.51.100.1")));
    await new Promise((resolve) => entrance.listen(0, "127.0.0.1", () => resolve(undefined)));
  });
  afterEach(async () => {
    await access.stop();
    await new Promise((resolve) => entrance.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  /** @param {string} url @param {Record<string, string>} headers @param {string} [body] @returns {Promise<any>} */
  const call = (url, headers, body) => new Promise((resolve, reject) => {
    const address = /** @type {import("node:net").AddressInfo} */ (entrance.address());
    http.request({ host: "127.0.0.1", port: address.port, path: url, method: body ? "POST" : "GET", headers: { host: HOST, ...headers }, agent: false }, (res) => {
      let text = "";
      res.on("data", (chunk) => { text += chunk; }).on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
    }).on("error", reject).end(body);
  });
  const sendCode = (/** @type {string} */ code, headers = {}) => call("/__phone/pair", { origin: `https://${HOST}`, ...headers }, JSON.stringify({ code }));

  it("pairs at the relay address and ignores Tailscale headers a stranger could add", async () => {
    const { pairing } = await access.command("pair", "relay");
    expect(pairing?.url).toContain(`https://${HOST}/#pair=`);
    const answer = await sendCode(pairing?.code ?? "", { "tailscale-user-login": "a@example.com" });
    expect(answer.status).toBe(200);
    const cookie = answer.headers["set-cookie"][0].split(";")[0];
    expect((await call("/today", { cookie })).text).toBe("app");
    expect((await call("/api/workspace/export", { cookie })).status).toBe(403);
    expect((await call("/today", { cookie, host: "other.relay.example.test" })).status).toBe(403);
    expect((await call("/today", { cookie: `${cookie}x` })).status).toBe(401);
  });

  it("limits each caller's tries without letting a stranger use up the owner's code", async () => {
    const { pairing } = await access.command("pair", "relay");
    const stranger = { "x-test-caller": "203.0.113.5" };
    for (let i = 0; i < 5; i += 1) expect((await sendCode("AAAAAAAAAA", stranger)).status).toBe(403);
    // Even the right code is refused from there now.
    expect((await sendCode(pairing?.code ?? "", stranger)).status).toBe(429);
    expect((await sendCode(pairing?.code ?? "")).status).toBe(200);
  });

  it("offers no code until the relay is ready, and keeps the two ways apart", async () => {
    relayState = { enabled: true, status: "certificate", name: "x" };
    await expect(access.command("pair", "relay")).rejects.toThrow("not-ready");
    await access.command("enable", true);
    await access.command("address", "https://my-pc.example.ts.net");
    const { pairing } = await access.command("pair", "tailscale");
    expect((await sendCode(pairing?.code ?? "")).status).toBe(410);
  });
});

it("makes Ed25519 names that fit in a host name", () => {
  const x = generateKeyPairSync("ed25519").publicKey.export({ format: "jwk" }).x ?? "";
  expect(relayName(Buffer.from(x, "base64url"))).toMatch(/^[a-z2-7]{26}$/);
});
