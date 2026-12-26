// Shared setup for the browser checks of the compiled local app (smoke,
// accessibility, performance). Each run gets a new temporary profile and a
// browser that can reach only the local app, so a real profile is never
// opened and nothing leaves the machine.
//
// When a check fails, a screenshot and a Playwright trace are saved under
// test-results/<name>/ (or ALBARQUE_TEST_RESULTS). They hold only the
// fixture data the check created.
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { startServer, stopServer } from "../../desktop/app-server.mjs";
import { chooseAppPort, LAUNCH_HEADER } from "../../desktop/shell.mjs";

export const appDir = fileURLToPath(new URL("../../", import.meta.url));

/** Routes every browser check visits. */
export const ROUTES = ["inbox", "calendar", "knowledge", "relationships", "projects", "extensions", "today", "settings/help"];

// The navigation shell can show main while the route still displays a loading placeholder.
export async function waitForRoute(page, route, expect) {
  const main = page.locator("main").first();
  await expect(main).toBeVisible();
  await expect(main.getByRole("heading", { level: 1 })).toBeVisible();
  if (route === "projects") {
    // A fresh profile has an empty-state heading, the smoke profile has project rows.
    const list = main.getByRole("region", { name: "Projects", exact: true });
    await expect(list.locator("h2, button strong").first()).toBeVisible();
  } else if (route === "extensions") {
    await expect(main.getByRole("heading", { name: "Official", exact: true })).toBeVisible();
  } else if (route === "today") {
    await expect(main.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  } else if (route === "settings/help") {
    await expect(main.getByRole("heading", { name: "Help", exact: true })).toBeVisible();
  }
}

/** Chrome from PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, an installed channel, or Playwright's own. */
export function launchOptions() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) return { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH };
  if (process.env.PLAYWRIGHT_CHROMIUM_CHANNEL) return { channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL };
  return {};
}

/**
 * Start the app in a temporary profile, open a page that can reach only the
 * app, and run `check(context)`. Sets a failing exit code instead of throwing,
 * because Next installs its own process-level error listeners.
 */
export async function withApp(name, check, { viewport = { width: 1280, height: 800 }, phoneAccess = undefined } = {}) {
  const originalFetch = globalThis.fetch;
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "albarque-web-test-"));
  const resultsDir = path.join(process.env.ALBARQUE_TEST_RESULTS || path.join(appDir, "test-results"), name);
  const secret = randomBytes(32).toString("base64url");
  const port = await chooseAppPort(dataDir);
  const origin = "http://localhost:" + port;
  process.env.NEXT_PUBLIC_APP_BUILD_ID = "manual-test";
  process.env.ALBARQUE_BACKGROUND = "off";
  process.env.NEXT_TELEMETRY_DISABLED = "1";
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin === origin) return originalFetch(input, init);
    return new Response(null, { status: 503 });
  };
  let browser;
  let context;
  let page;
  try {
    const started = performance.now();
    await startServer({ port, secret, encryptionKey: randomBytes(32).toString("base64"),
      dev: false, appDir, dataDir, temporarySession: true, phoneAccess });
    const serverStartMs = performance.now() - started;
    browser = await chromium.launch({ headless: true, ...launchOptions() });
    context = await browser.newContext({ viewport, locale: "en-US", serviceWorkers: "block" });
    await context.tracing.start({ screenshots: true, snapshots: true });
    page = await context.newPage();
    await page.route("**/*", route => {
      if (new URL(route.request().url()).origin !== origin) return route.abort();
      return route.continue({ headers: { ...route.request().headers(), [LAUNCH_HEADER]: secret } });
    });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const failures = new Set();
    page.on("response", response => {
      const url = new URL(response.url());
      if (response.status() >= 400 && url.pathname.startsWith("/api/")) failures.add(response.status() + " " + url.pathname);
    });
    await check({ page, origin, errors, failures, serverStartMs, resultsDir });
    await context.tracing.stop();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
    await saveDiagnostics(resultsDir, page, context);
  } finally {
    await browser?.close();
    await stopServer();
    globalThis.fetch = originalFetch;
    await rm(dataDir, { recursive: true, force: true });
  }
}

async function saveDiagnostics(resultsDir, page, context) {
  try {
    await mkdir(resultsDir, { recursive: true });
    if (page && !page.isClosed()) await page.screenshot({ path: path.join(resultsDir, "failure.png"), fullPage: true });
    if (context) await context.tracing.stop({ path: path.join(resultsDir, "trace.zip") });
    console.error(`Saved a screenshot and trace in ${path.relative(appDir, resultsDir) || resultsDir}`);
  } catch (error) {
    console.error("Could not save failure diagnostics:", error instanceof Error ? error.message : error);
  }
}

/** Open the empty workspace that a new profile starts with. */
export async function openWorkspace(page, origin, expect) {
  await page.goto(origin + "/inbox");
  const open = page.getByRole("button", { name: "Open workspace" });
  await expect(open).toBeVisible({ timeout: 30000 });
  await open.click();
  await expect(open).toBeHidden({ timeout: 20000 });
}
