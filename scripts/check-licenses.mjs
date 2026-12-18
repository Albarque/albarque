#!/usr/bin/env node
// Checks the license of every package in package-lock.json against the
// allow list in .github/dependency-review-config.yml, which the pull
// request dependency review uses too. Albarque is AGPL-3.0-only, so every
// dependency must be compatible with that.
//
//   node scripts/check-licenses.mjs [--json]
//
// SPDX expressions are read simply: "A OR B" passes when either is allowed,
// "A AND B" only when both are. Packages that are part of this repository
// (workspace links) are skipped. Anything else needs a reviewed exception
// below, with the reason, rather than a change to the allow list.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Reviewed exceptions: package path in the lockfile -> reason. Keep this short. */
const EXCEPTIONS = {};

async function allowList() {
  const text = await readFile(path.join(ROOT, ".github/dependency-review-config.yml"), "utf8");
  const allowed = new Set();
  let inList = false;
  for (const line of text.split("\n")) {
    if (/^allow-licenses:\s*$/.test(line)) { inList = true; continue; }
    if (inList && /^\s+-\s+/.test(line)) allowed.add(line.replace(/^\s+-\s+/, "").replace(/\s+#.*$/, "").trim());
    else if (inList && line.trim() && !line.trim().startsWith("#")) inList = false;
  }
  if (!allowed.size) throw new Error("No allow-licenses list found in .github/dependency-review-config.yml");
  return allowed;
}

/** True when an SPDX expression is satisfied by the allow list. */
export function licenseAllowed(expression, allowed) {
  const clean = expression.replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
  return clean.split(/ OR /i).some((choice) => choice.split(/ AND /i).every((id) => {
    const license = id.trim().replace(/\+$/, "-or-later");
    return allowed.has(license) || allowed.has(id.trim());
  }));
}

async function main() {
  const allowed = await allowList();
  const lock = JSON.parse(await readFile(path.join(ROOT, "package-lock.json"), "utf8"));
  const problems = [];
  const counts = {};
  for (const [location, entry] of Object.entries(lock.packages ?? {})) {
    if (!location || entry.link || !location.includes("node_modules/")) continue;
    const license = typeof entry.license === "string" ? entry.license : null;
    counts[license ?? "(unknown)"] = (counts[license ?? "(unknown)"] ?? 0) + 1;
    if (EXCEPTIONS[location]) continue;
    if (!license) problems.push({ location, license: "(unknown)", dev: Boolean(entry.dev) });
    else if (!licenseAllowed(license, allowed)) problems.push({ location, license, dev: Boolean(entry.dev) });
  }
  if (process.argv.includes("--json")) {
    console.log(JSON.stringify({ counts, problems }, null, 2));
  } else {
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(`Checked ${total} packages against ${allowed.size} allowed licenses.`);
    for (const p of problems) {
      console.log(`::error title=License not allowed::${p.location} is ${p.license}${p.dev ? " (development only)" : ""}. Review it against AGPL-3.0-only; see docs/security-scanning.md#licenses.`);
    }
  }
  if (problems.length) {
    console.error(`${problems.length} package(s) need a license review.`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
