// Performance report for the compiled local app: how long the app server
// takes to start, how long the first page takes to become usable, how long
// each main route takes to load, and the server's memory afterwards.
//
// This reports and never fails on its own: shared CI runners vary too much
// for a hard limit. Results are compared with
// tests/desktop/performance-baseline.json and differences above the
// tolerance are flagged as warnings. Run with --update-baseline on a quiet
// machine to record a new baseline (see docs/ci.md#performance).
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { appDir, ROUTES, withApp } from "./harness.mjs";

const baselinePath = path.join(appDir, "tests/desktop/performance-baseline.json");
const update = process.argv.includes("--update-baseline");
const runs = Number(process.env.ALBARQUE_PERF_RUNS || 3);

// Each run is its own process, because the app server can start only once
// per process and a cold start is what is measured.
if (process.argv.includes("--single")) {
  const metrics = {};
  await withApp("performance", async ({ page, origin, serverStartMs }) => {
    metrics.server_start_ms = serverStartMs;
    let started = performance.now();
    await page.goto(origin + "/inbox");
    await expect(page.getByRole("button", { name: "Open workspace" })).toBeVisible({ timeout: 30000 });
    metrics.first_page_ready_ms = performance.now() - started;
    await page.getByRole("button", { name: "Open workspace" }).click();
    for (const route of ROUTES) {
      started = performance.now();
      await page.goto(origin + "/" + route, { waitUntil: "load" });
      await expect(page.locator("main").first()).toBeVisible();
      metrics[`route_${route.replace(/\W+/g, "_")}_ms`] = performance.now() - started;
    }
    const heap = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? 0);
    if (heap) metrics.page_js_heap_mb = heap / 1048576;
    // The app server runs in this process, next to the Playwright client.
    metrics.app_process_rss_mb = process.memoryUsage().rss / 1048576;
  });
  if (!process.exitCode) console.log("PERF_RESULT " + JSON.stringify(metrics));
  process.exit();
}

const metrics = {};
for (let run = 0; run < runs; run++) {
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--single"], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const line = child.stdout.split("\n").find(l => l.startsWith("PERF_RESULT "));
  if (child.status !== 0 || !line) {
    console.error(child.stdout);
    console.error(`Performance run ${run + 1} failed.`);
    process.exit(1);
  }
  for (const [name, value] of Object.entries(JSON.parse(line.slice(12)))) (metrics[name] ??= []).push(Math.round(value));
}

const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const result = Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, median(v)]));
let baseline;
try { baseline = JSON.parse(await readFile(baselinePath, "utf8")); } catch { baseline = null; }
const tolerance = baseline?.tolerance ?? 0.25;

const rows = Object.entries(result).map(([name, value]) => {
  const before = baseline?.metrics?.[name];
  const change = before ? (value - before) / before : 0;
  const flag = before && change > tolerance ? "slower" : "";
  if (flag) console.log(`::warning title=Performance::${name} is ${value} against a baseline of ${before} (+${Math.round(change * 100)}%)`);
  return `| ${name} | ${before ?? "-"} | ${value} | ${before ? `${change >= 0 ? "+" : ""}${Math.round(change * 100)}%` : "-"} ${flag} |`;
});
const summary = [`### Performance (median of ${runs} runs, report only)`, "", "| Metric | Baseline | Now | Change |", "| --- | --- | --- | --- |", ...rows, ""].join("\n");
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");
await mkdir(path.join(appDir, "test-results"), { recursive: true });
await writeFile(path.join(appDir, "test-results/performance.json"), JSON.stringify(result, null, 2) + "\n");
if (update) {
  await writeFile(baselinePath, JSON.stringify({
    description: "Median timings (ms) and memory (MB) on the machine named here. Report only; see docs/ci.md#performance.",
    machine: process.env.ALBARQUE_PERF_MACHINE || "local", tolerance, metrics: result,
  }, null, 2) + "\n");
  console.log(`Wrote ${path.relative(appDir, baselinePath)}`);
}
