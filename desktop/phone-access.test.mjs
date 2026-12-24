// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPhoneAccess, IDLE_LIMIT_MS, parsePhoneAddress, PHONE_COOKIE, phoneMayRequest } from "./phone-access.mjs";

const HOST = "my-pc.example.ts.net";
const ORIGIN = `https://${HOST}`;
const APP_PORT = 4567;

describe("parsePhoneAddress", () => {
  it("accepts what tailscale serve prints", () => {
    expect(parsePhoneAddress(` ${ORIGIN}/ `)).toBe(HOST);
    expect(parsePhoneAddress("My-PC.example.ts.net")).toBe(HOST);
    expect(parsePhoneAddress(`${ORIGIN}:8443`)).toBe(`${HOST}:8443`);
  });
  it.each(["", null, "http://my-pc.example.ts.net", "https://evil.example.com", "https://my-pc.ts.net.evil.com", "https://ts.net", "https://a@my-pc.example.ts.net", "localhost"])("refuses %s", (value) => {
    expect(parsePhoneAddress(value)).toBeNull();
  });
});

describe("phoneMayRequest", () => {
  it.each([
    ["GET", "/today"], ["GET", "/_next/static/a.js"], ["GET", "/api/changes?tables=tasks"], ["GET", "/api/email/accounts"], ["GET", "/api/email/forwarding/confirmation"], ["GET", "/api/workspace"], ["PATCH", "/api/workspace"],
    ["PATCH", "/api/tasks/1"], ["POST", "/api/email/drafts/1/send"], ["POST", "/api/email/accounts/refresh"], ["POST", "/api/email/accounts/1/sync"],
    ["POST", "/api/workspace/mutations"], ["POST", "/api/workspace/mutations/undo"], ["POST", "/api/extensions/diary/records"], ["POST", "/api/agent"]
  ])("allows %s %s", (method, url) => expect(phoneMayRequest(method, url)).toBe(true));
  it.each([
    ["GET", "/api/workspace/export"], ["GET", "/api/workspace/export/"], ["GET", "/api/workspace/%65xport"], ["GET", "/api/Workspace/Export"], ["GET", "/api/extensions/diary/export"],
    ["GET", "/api//workspace/export"], ["GET", "/api/x/../workspace/export"], ["GET", "/api/x/%2e%2e/workspace/export"], ["GET", "/api/workspace%2fexport"], ["GET", "/api/workspace%252fexport"], ["GET", "/api/%"],
    ["POST", "/api/workspace/reset"], ["PUT", "/api/workspace/ai-provider"], ["PATCH", "/api/workspace/alba-control"], ["DELETE", "/api/account"],
    ["GET", "/api/email/accounts/oauth/authorize"], ["GET", "/api/calendar/connectors/google/oauth/authorize"], ["GET", "/api/email/connectors/gmail/oauth/callback"],
    ["POST", "/api/email/accounts"], ["DELETE", "/api/email/accounts/1"], ["POST", "/api/email/outgoing"], ["POST", "/api/email/messages/delete-forever"],
    ["POST", "/api/extensions"], ["DELETE", "/api/extensions/diary"], ["POST", "/api/cron/gmail-sync"], ["GET", "/api/brand-new-area"], ["POST", "/today"], [undefined, "/api/tasks"], ["GET", "http://x/api/tasks"]
  ])("refuses %s %s", (method, url) => {
    // A missing method is a write; tasks takes writes, so check it on a page.
    expect(phoneMayRequest(method, method ? url : "/today")).toBe(false);
  });
});

describe("phone access", () => {
  /** @type {string} */ let dataDir;
  /** @type {ReturnType<typeof createPhoneAccess>} */ let access;
  let time = 1_000_000;
  /** @type {any[]} */ let seen;
  const onPaired = vi.fn();
  const create = () => createPhoneAccess({
    dataDir, appPort: APP_PORT, onPaired, now: () => time,
    handle(req, res) {
      seen.push({ url: req.url, headers: { ...req.headers } });
      if (req.url === "/stream") { res.writeHead(200, { "Content-Type": "text/event-stream" }); res.write("ready"); return; }
      if (req.url === "/old") { res.statusCode = 307; res.setHeader("location", `http://localhost:${APP_PORT}/new`); return res.end(); }
      if (req.url === "/away") return res.writeHead(302, { Location: "https://example.com/" }).end();
      res.end("app");
    }
  });

  /** @param {string} url @param {{ method?: string, headers?: Record<string, string>, body?: string }} [options] */
  async function call(url, { method = "GET", headers = {}, body } = {}) {
    const { port } = await access.command("get");
    return new Promise((resolve, reject) => {
      const req = http.request({ host: "127.0.0.1", port, path: url, method, headers: { host: HOST, ...headers }, agent: false }, (res) => {
        let text = "";
        res.on("data", (chunk) => {
          text += chunk;
          if (url === "/stream") resolve({ status: res.statusCode, res });
        });
        res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
        res.on("error", () => undefined);
      });
      req.on("error", reject);
      req.end(body);
    });
  }
  const sendCode = (/** @type {string} */ code, headers = {}) =>
    call("/__phone/pair", { method: "POST", headers: { origin: ORIGIN, "user-agent": "iPhone", ...headers }, body: JSON.stringify({ code }) });
  async function pairPhone(headers = {}) {
    const { pairing } = await access.command("pair");
    const answer = await sendCode(pairing?.code ?? "", headers);
    expect(answer.status).toBe(200);
    return answer.headers["set-cookie"][0].split(";")[0];
  }

  beforeEach(async () => {
    time = 1_000_000;
    seen = [];
    onPaired.mockClear();
    dataDir = await mkdtemp(path.join(os.tmpdir(), "albarque-phone-"));
    access = create();
    await access.start();
    await access.command("enable", true);
    await access.command("address", ORIGIN);
  });
  afterEach(async () => {
    await access.stop();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("is off, with nothing listening, until turned on", async () => {
    await access.stop();
    await rm(path.join(dataDir, "phone-access.json"));
    access = create();
    await access.start();
    expect(await access.command("get")).toEqual({ enabled: false, running: false, port: null, address: null, relay: null, pairing: null, phones: [] });
    await expect(access.command("pair")).rejects.toThrow("not-ready");
  });

  it("pairs a phone once, keeps only a hash of its key, and lets it in", async () => {
    const { pairing } = await access.command("pair");
    expect(pairing?.url).toBe(`${ORIGIN}/#pair=${pairing?.code}`);
    const answer = await sendCode(`${pairing?.code.slice(0, 5).toLowerCase()}-${pairing?.code.slice(5)}`);
    expect(answer.status).toBe(200);
    expect(answer.headers["set-cookie"][0]).toMatch(/^__Host-albarque_phone=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict/);
    expect(onPaired).toHaveBeenCalledWith("iPhone");
    expect((await sendCode(pairing?.code ?? "")).status).toBe(410);
    const cookie = answer.headers["set-cookie"][0].split(";")[0];
    expect(await readFile(path.join(dataDir, "phone-access.json"), "utf8")).not.toContain(cookie.split("=")[1]);
    expect((await call("/today", { headers: { cookie } })).text).toBe("app");
  });

  it("gives an unpaired phone the pairing page and nothing from the app", async () => {
    const page = await call("/today", { headers: { accept: "text/html" } });
    expect(page.status).toBe(401);
    expect(page.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(page.text).toContain("Connect to Albarque");
    expect((await call("/api/tasks", { headers: { accept: "text/html" } })).status).toBe(401);
    expect((await call("/api/tasks", { headers: { cookie: `${PHONE_COOKIE}=wrong` } })).status).toBe(401);
    expect(seen).toEqual([]);
  });

  it("ends a code after ten wrong tries or five minutes", async () => {
    const first = (await access.command("pair")).pairing;
    for (let i = 0; i < 10; i += 1) expect((await sendCode("AAAAAAAAAA")).status).toBe(403);
    expect((await sendCode(first?.code ?? "")).status).toBe(410);
    const second = (await access.command("pair")).pairing;
    time += 5 * 60_000;
    expect((await sendCode(second?.code ?? "")).status).toBe(410);
  });

  it("refuses other hosts, public Funnel traffic and other sites, even with a phone's key", async () => {
    const cookie = await pairPhone();
    for (const headers of [
      { host: "localhost" }, { host: "other.example.ts.net" }, { "tailscale-funnel-request": "?1" },
      { "sec-fetch-site": "same-site" }, { "sec-fetch-site": "cross-site" }, { origin: "https://other.example.ts.net" }
    ]) expect((await call("/today", { headers: { cookie, ...headers } })).status, JSON.stringify(headers)).toBe(403);
    expect((await call("/api/tasks/1", { method: "PATCH", headers: { cookie } })).status).toBe(403);
    expect((await call("/api/tasks/1", { method: "PATCH", headers: { cookie, origin: ORIGIN } })).status).toBe(200);
    expect(seen).toHaveLength(1);
  });

  it("keeps computer-only actions from a paired phone", async () => {
    const cookie = await pairPhone();
    const answer = await call("/api/workspace/export", { headers: { cookie } });
    expect(answer.status).toBe(403);
    expect(JSON.parse(answer.text).code).toBe("computer_only");
    expect(seen).toEqual([]);
  });

  it("ties a key to the Tailscale account that paired it", async () => {
    const cookie = await pairPhone({ "tailscale-user-login": "me@example.com" });
    expect((await call("/today", { headers: { cookie, "tailscale-user-login": "me@example.com" } })).status).toBe(200);
    expect((await call("/today", { headers: { cookie, "tailscale-user-login": "you@example.com" } })).status).toBe(401);
    expect((await call("/today", { headers: { cookie } })).status).toBe(401);
  });

  it("passes requests on as the window's, without the key or proxy headers, and maps redirects back", async () => {
    const cookie = await pairPhone();
    await call("/today", { headers: { cookie: `NEXT_LOCALE=ja; ${cookie}`, origin: ORIGIN, referer: `${ORIGIN}/inbox`, "x-forwarded-for": "100.64.0.1", "x-middleware-subrequest": "x", "x-albarque-launch": "x" } });
    expect(seen[0].headers).toMatchObject({ host: `localhost:${APP_PORT}`, origin: `http://localhost:${APP_PORT}`, referer: `http://localhost:${APP_PORT}/inbox`, cookie: "NEXT_LOCALE=ja" });
    for (const name of ["x-forwarded-for", "x-middleware-subrequest", "x-albarque-launch"]) expect(seen[0].headers).not.toHaveProperty(name);
    expect((await call("/old", { headers: { cookie } })).headers.location).toBe(`${ORIGIN}/new`);
    expect((await call("/away", { headers: { cookie } })).headers.location).toBe("https://example.com/");
  });

  it("cuts a removed phone off at once, live updates included", async () => {
    const cookie = await pairPhone();
    const other = await pairPhone();
    const stream = await call("/stream", { headers: { cookie } });
    const closed = new Promise((resolve) => stream.res.once("close", resolve));
    const { phones } = await access.command("get");
    await access.command("remove", phones[0].id);
    await closed;
    expect((await call("/today", { headers: { cookie } })).status).toBe(401);
    expect((await call("/today", { headers: { cookie: other } })).status).toBe(200);
  });

  it("remembers phones and the port after a restart, and forgets an idle phone", async () => {
    const cookie = await pairPhone();
    const { port } = await access.command("get");
    await access.stop();
    access = create();
    await access.start();
    expect(await access.command("get")).toMatchObject({ running: true, port, pairing: null });
    expect((await call("/today", { headers: { cookie } })).status).toBe(200);
    time += IDLE_LIMIT_MS + 1;
    expect((await call("/today", { headers: { cookie } })).status).toBe(401);
  });

  it("stops listening when turned off", async () => {
    const { port } = await access.command("get");
    expect(await access.command("enable", false)).toMatchObject({ enabled: false, running: false });
    await expect(new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port }, resolve).on("error", reject))).rejects.toThrow("ECONNREFUSED");
  });
});
