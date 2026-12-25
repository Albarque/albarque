// Phone access against the compiled app. A local HTTPS proxy stands in for
// `tailscale serve`: it ends TLS, keeps the Host header and adds the caller's
// Tailscale identity. The computer side goes through the real settings card.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { expect } from "@playwright/test";
import { chromium, devices } from "playwright";
import { phoneAccessCommand } from "../../desktop/app-server.mjs";
import { launchOptions, openWorkspace, withApp } from "./harness.mjs";

const HOST = "my-pc.example.ts.net";

await withApp("phone-access", async ({ page, origin, errors, resultsDir }) => {
  // The desktop window's bridge, answered by the same function the main process reaches.
  await page.exposeFunction("phoneAccessForTest", (action, value) =>
    phoneAccessCommand(action, value).then((state) => ({ state }), (error) => ({ error: error.message })));
  await page.addInitScript(() => {
    window.albarqueDesktop = {
      getSettings: () => Promise.resolve({ platform: "linux", closeToTray: true, openAtLogin: null }),
      setSettings: () => Promise.resolve({ platform: "linux", closeToTray: true, openAtLogin: null }),
      phoneAccess: (action, value) => window.phoneAccessForTest(action, value)
    };
  });
  await openWorkspace(page, origin, expect);
  await page.goto(origin + "/settings/phone");
  await expect(page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Phone" })).toBeVisible();
  const card = page.getByRole("region", { name: "Phone access" });
  await card.getByLabel("Allow connected phones").click();
  await expect(card.getByText(/^tailscale serve --bg \d+$/)).toBeVisible();
  const { port } = await phoneAccessCommand("get");
  await card.getByLabel(/https address/).fill("https://not-tailscale.example.com");
  await card.getByRole("button", { name: "Save address" }).click();
  await expect(card.getByRole("alert")).toContainText(".ts.net");
  await card.getByLabel(/https address/).fill(`https://${HOST}/`);
  await card.getByRole("button", { name: "Save address" }).click();
  await card.getByRole("button", { name: "Connect a phone" }).click();
  await expect(card.getByAltText(/^QR code/)).toBeVisible();
  await page.screenshot({ path: path.join(resultsDir, "computer.png"), fullPage: true });
  const { pairing } = await phoneAccessCommand("get");

  const proxy = await tailscaleServe(port);
  const browser = await chromium.launch({ headless: true, ...launchOptions(), args: ["--no-proxy-server", `--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${proxy.port}, MAP * ~NOTFOUND`] });
  try {
    const { defaultBrowserType: _browser, ...iPhone } = devices["iPhone 15"];
    const context = await browser.newContext({ ...iPhone, locale: "en-US", ignoreHTTPSErrors: true });
    const phone = await context.newPage();
    const failures = new Set();
    phone.on("pageerror", (error) => errors.push("phone: " + error.message));
    await phone.goto(pairing.url);
    await expect(phone.getByLabel("Code")).toHaveValue(pairing.code);
    assert.equal(new URL(phone.url()).hash, "");
    await phone.screenshot({ path: path.join(resultsDir, "phone-pairing.png") });
    phone.on("response", (response) => {
      if (response.status() >= 400 && new URL(response.url()).pathname.startsWith("/api/")) failures.add(response.status() + " " + new URL(response.url()).pathname);
    });
    await phone.getByRole("button", { name: "Connect" }).click();
    await expect(phone).toHaveURL(`https://${HOST}/today`);
    await expect(phone.locator("main").first()).toBeVisible();
    await expect(card.getByText("iPhone", { exact: true })).toBeVisible();

    for (const route of ["today", "inbox", "calendar", "projects", "relationships", "knowledge", "settings/app", "settings/phone"]) {
      await phone.goto(`https://${HOST}/${route}`);
      await phone.waitForTimeout(1000);
      // Redirects, such as the language one, must not send the phone to the computer's own address.
      assert.equal(new URL(phone.url()).host, HOST);
      await expect(phone.locator("main").first()).toBeVisible();
      if (route === "today" || route === "calendar") await phone.screenshot({ path: path.join(resultsDir, `phone-${route}.png`) });
      console.log("Opened on phone", route);
    }
    // The last page opened was Settings > Phone, which only the computer's window can use.
    await expect(phone.getByText("Open this page in Albarque on your computer", { exact: false })).toBeVisible();
    await expect(phone.getByRole("region", { name: "Phone access" })).toHaveCount(0);
    await expect(phone.locator('option[value="/settings/phone"], a[href$="/settings/phone"]')).toHaveCount(0);
    assert.deepEqual([...failures], []);

    // A change on the phone reaches the computer, and the computer-only parts stay shut.
    const created = await phone.evaluate(async () => (await fetch("/api/workspace/mutations", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "apply", mutation: { kind: "create_note", title: "Written on the phone", folderPath: "Notes", noteType: "user", bodyMd: "Hello." } }) })).status);
    assert.equal(created, 200);
    await page.goto(origin + "/knowledge");
    await expect(page.getByText("Written on the phone", { exact: true }).first()).toBeVisible();
    const refused = await phone.evaluate(async () => [(await fetch("/api/workspace/export")).status, (await fetch("/api/workspace/reset", { method: "POST", body: "{}" })).status]);
    assert.deepEqual(refused, [403, 403]);

    await page.goto(origin + "/settings/phone");
    await card.getByRole("button", { name: "Remove iPhone" }).click();
    await expect(card.getByText("iPhone", { exact: true })).toHaveCount(0);
    await phone.goto(`https://${HOST}/inbox`);
    await expect(phone.getByRole("heading", { name: "Connect to Albarque" })).toBeVisible();
  } finally {
    await browser.close();
    await proxy.close();
  }
  assert.deepEqual(errors, []);
  console.log("Phone access passed");
}, { phoneAccess: {} });

/** @param {number} target */
async function tailscaleServe(target) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "albarque-tls-"));
  let tls;
  try {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", `/CN=${HOST}`, "-keyout", path.join(dir, "key.pem"), "-out", path.join(dir, "cert.pem")], { stdio: "ignore" });
    tls = { key: await readFile(path.join(dir, "key.pem")), cert: await readFile(path.join(dir, "cert.pem")) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const server = https.createServer(tls, (req, res) => {
    const out = http.request({ host: "127.0.0.1", port: target, method: req.method, path: req.url,
      headers: { ...req.headers, "x-forwarded-for": "100.64.0.2", "x-forwarded-host": HOST, "x-forwarded-proto": "https", "tailscale-user-login": "me@example.com" } }, (answer) => {
      res.writeHead(answer.statusCode, answer.headers);
      answer.pipe(res);
      answer.on("error", () => res.destroy());
    });
    out.on("error", () => res.destroy());
    res.on("close", () => out.destroy());
    req.pipe(out);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); })
  };
}
