// Isolated smoke test of the compiled local app. Never open a real profile.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { expect } from "@playwright/test";
import { startServer, stopServer } from "../../desktop/app-server.mjs";
import { chooseAppPort, LAUNCH_HEADER } from "../../desktop/shell.mjs";

const appDir = fileURLToPath(new URL("../../", import.meta.url));
const dataDir = await mkdtemp(path.join(os.tmpdir(), "albarque-web-test-"));
const secret = randomBytes(32).toString("base64url");
const port = await chooseAppPort(dataDir);
const origin = "http://localhost:" + port;
const originalFetch = globalThis.fetch;
process.env.NEXT_PUBLIC_APP_BUILD_ID = "manual-test";
process.env.ALBARQUE_BACKGROUND = "off";
process.env.NEXT_TELEMETRY_DISABLED = "1";
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === origin) return originalFetch(input, init);
  return new Response(null, { status: 503 });
};
let browser;
try {
  await startServer({ port, secret, encryptionKey: randomBytes(32).toString("base64"),
    dev: false, appDir, dataDir, temporarySession: true });
  browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: "en-US", serviceWorkers: "block" });
  await page.route("**/*", route => {
    if (new URL(route.request().url()).origin !== origin) return route.abort();
    return route.continue({ headers: { ...route.request().headers(), [LAUNCH_HEADER]: secret } });
  });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const failures = new Set();
  page.on("response", response => {
    const url = new URL(response.url());
    if (response.status() >= 400 && url.pathname.startsWith("/api/")) failures.add(response.status()+" "+url.pathname);
  });
  await page.goto(origin + "/inbox");
  const open = page.getByRole("button", {name: "Open workspace"});
  await expect(open).toBeVisible({timeout: 30000});
  await open.click();
  await expect(open).toBeHidden({timeout: 20000});
  await page.evaluate(async () => {
    for (const mutation of [
      { kind: "create_note", title: "Seminar checklist", folderPath: "Notes", noteType: "user", bodyMd: "Carry spare pens." },
      { kind: "create_plan", plan: { title: "Seminar series", kind: "project", status: "active", goalIds: [], summary: "Plan next sessions" } },
      { kind: "create_contact", contact: { label: "Jules Stone", kind: "collaborator", entityType: "person", status: "active" } },
    ]) {
      const response = await fetch("/api/workspace/mutations", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", mutation }) });
      if (!response.ok) throw new Error("Fixture creation failed: " + mutation.kind);
    }
  });
  for(const route of ["inbox","calendar","knowledge","relationships","projects","extensions","today","settings/help"]){
    await page.goto(origin + "/" + route);
    await page.waitForTimeout(1500);
    assert.ok(new URL(page.url()).pathname.endsWith("/"+route));
    await expect(page.locator("main").first()).toBeVisible();
    if (route === "knowledge" || route === "relationships") {
      const name = route === "knowledge" ? "Seminar checklist" : "Jules Stone";
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^Suggestions/ })).toHaveCount(0);
    }
    if (route === "knowledge") await expect(page.getByRole("button", { name: "AI", exact: true })).toHaveCount(0);
    if (route === "projects") {
      await page.getByText("Seminar series", { exact: true }).first().click();
      await expect(page.getByText("Seminar series", { exact: true }).last()).toBeVisible();
    }
    if (["knowledge", "calendar", "relationships", "projects"].includes(route)) {
      await expect(page.getByRole("button", { name: /^Chat with / })).toHaveCount(0);
    }
    if (route === "projects") {
      const result = await page.evaluate(async () => {
        const res = await fetch("/api/projects/email-matches", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: "sample", seeds: [], offset: 0, locale: "en" })
        });
        return { status: res.status, body: await res.json() };
      });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body.matches, []);
    }
    console.log("Opened", route);
  }
  await page.locator("a.om-brand-mark").first().click();
  await expect(page).toHaveURL(/\/today$/);
  assert.deepEqual([...failures], []);
  assert.deepEqual(errors, []);
} catch (error) {
  // Next installs process-level error listeners. Explicitly fail the command.
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await stopServer();
  globalThis.fetch = originalFetch;
  await rm(dataDir, { recursive: true, force: true });
}
