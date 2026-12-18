#!/usr/bin/env node
// Writes the supply-chain files for a desktop build that release
// validation checks: SHA-256 checksums of every file in the unpacked app,
// and software bills of materials (SBOMs) for the production dependencies in
// CycloneDX and SPDX formats. Nothing is signed, uploaded or published.
//
//   node scripts/release-artifacts.mjs [--out dist-desktop/release-files]
//
// Run after `npm run desktop:package`. See docs/maintenance/releases.md.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const outFlag = process.argv.indexOf("--out");
const OUT = path.resolve(ROOT, outFlag > 0 ? process.argv[outFlag + 1] : "dist-desktop/release-files");
const DIST = path.join(ROOT, "dist-desktop");

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.isFile()) yield full;
  }
}

function sha256(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file).on("error", reject).on("data", (d) => hash.update(d)).on("end", () => resolve(hash.digest("hex")));
  });
}

const builds = (await readdir(DIST, { withFileTypes: true })).filter((e) => e.isDirectory() && e.name.endsWith("-unpacked")).map((e) => e.name);
if (!builds.length) {
  console.error("No unpacked desktop build in dist-desktop. Run npm run desktop:package first.");
  process.exit(1);
}
await mkdir(OUT, { recursive: true });
const version = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8")).version;

for (const build of builds) {
  const lines = [];
  for await (const file of walk(path.join(DIST, build))) {
    lines.push(`${await sha256(file)}  ${path.relative(DIST, file).split(path.sep).join("/")}`);
  }
  lines.sort((a, b) => a.slice(66).localeCompare(b.slice(66)));
  const target = path.join(OUT, `${build}.sha256`);
  await writeFile(target, lines.join("\n") + "\n");
  console.log(`Wrote ${lines.length} checksums to ${path.relative(ROOT, target)}`);
}

// npm builds the SBOM from package-lock.json; --omit dev keeps it to what ships.
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
for (const [format, ext] of [["cyclonedx", "cdx.json"], ["spdx", "spdx.json"]]) {
  const sbom = execFileSync(npm, ["sbom", "--sbom-format", format, "--omit", "dev", "--package-lock-only"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" });
  JSON.parse(sbom); // fail loudly on a broken SBOM
  const target = path.join(OUT, `albarque-${version}.${ext}`);
  await writeFile(target, sbom);
  console.log(`Wrote ${format} SBOM to ${path.relative(ROOT, target)}`);
}
