#!/usr/bin/env node
// Reports the size of the production build's browser JavaScript and CSS
// after `npm run desktop:build` (or `next build`), and compares it with
// scripts/bundle-size-baseline.json. Growth above the budget in that file
// is reported as a warning, or fails with --enforce.
//
//   node scripts/report-bundle-size.mjs [--enforce] [--update-baseline]
import { appendFile, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const STATIC = path.join(ROOT, ".next/static");
const BASELINE = path.join(ROOT, "scripts/bundle-size-baseline.json");
const args = new Set(process.argv.slice(2));

async function* files(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else yield full;
  }
}

try { await stat(STATIC); } catch {
  console.error("No .next/static folder. Run npm run desktop:build first.");
  process.exit(1);
}
const totals = { js_bytes: 0, js_gzip_bytes: 0, css_bytes: 0, css_gzip_bytes: 0, largest_js_bytes: 0, js_files: 0 };
let largest = "";
for await (const file of files(STATIC)) {
  const kind = file.endsWith(".js") ? "js" : file.endsWith(".css") ? "css" : null;
  if (!kind) continue;
  const data = await readFile(file);
  totals[`${kind}_bytes`] += data.length;
  totals[`${kind}_gzip_bytes`] += gzipSync(data, { level: 9 }).length;
  if (kind === "js") {
    totals.js_files++;
    if (data.length > totals.largest_js_bytes) { totals.largest_js_bytes = data.length; largest = path.relative(STATIC, file); }
  }
}

let baseline = null;
try { baseline = JSON.parse(await readFile(BASELINE, "utf8")); } catch { /* no baseline yet */ }
const budget = baseline?.budget ?? 0.05;
const kb = n => `${(n / 1024).toFixed(1)} KiB`;
let over = [];
const rows = Object.entries(totals).map(([name, value]) => {
  const before = baseline?.sizes?.[name];
  const change = before ? (value - before) / before : 0;
  if (before && name.endsWith("bytes") && change > budget) over.push(`${name} grew ${Math.round(change * 100)}% (${kb(before)} -> ${kb(value)})`);
  const show = name.endsWith("bytes") ? kb : String;
  return `| ${name} | ${before == null ? "-" : show(before)} | ${show(value)} | ${before ? `${change >= 0 ? "+" : ""}${(change * 100).toFixed(1)}%` : "-"} |`;
});
const summary = ["### Bundle size", "", `Largest file: \`${largest}\``, "", "| Measure | Baseline | Now | Change |", "| --- | --- | --- | --- |", ...rows, ""].join("\n");
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary + "\n");

if (args.has("--update-baseline")) {
  await writeFile(BASELINE, JSON.stringify({ description: "Browser bundle size after desktop:build. See docs/ci.md#performance.", budget, sizes: totals }, null, 2) + "\n");
  console.log(`Wrote ${path.relative(ROOT, BASELINE)}`);
} else if (over.length) {
  for (const line of over) console.log(`::warning title=Bundle size::${line}, above the ${Math.round(budget * 100)}% budget`);
  if (args.has("--enforce")) process.exitCode = 1;
}
