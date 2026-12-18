#!/usr/bin/env node
// Static checks for db/migrations. The integration test
// src/lib/server/local-db/migrations.integration.test.ts runs them.
//
//   node scripts/check-migrations.mjs [--base <git ref>]
//
// Always checked:
//   - file names follow NNNN_name.sql with no duplicate or missing numbers;
//   - every release checkpoint in db/release-schema-checkpoints.json exists.
// With --base (CI passes the pull request's base commit):
//   - migrations that already exist on the base are not edited, renamed or
//     deleted, because installed databases have already applied them;
//   - new migrations that drop or rewrite data carry a reviewed
//     "-- destructive-ok: <reason>" comment.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIR = "db/migrations";
const baseIndex = process.argv.indexOf("--base");
const base = baseIndex > 0 ? process.argv[baseIndex + 1] : undefined;
const errors = [];

const files = readdirSync(path.join(ROOT, DIR)).filter((f) => f.endsWith(".sql")).sort();
files.forEach((file, index) => {
  const match = /^(\d{4})_[a-z0-9_]+\.sql$/.exec(file);
  if (!match) errors.push(`${file}: name must look like 0067_short_description.sql (lowercase, underscores).`);
  else if (Number(match[1]) !== index) errors.push(`${file}: expected number ${String(index).padStart(4, "0")}; numbers must be unique and have no gaps.`);
});

const checkpoints = JSON.parse(readFileSync(path.join(ROOT, "db/release-schema-checkpoints.json"), "utf8"));
for (const [version, last] of Object.entries(checkpoints.releases)) {
  if (!files.includes(last)) errors.push(`db/release-schema-checkpoints.json: release ${version} names ${last}, which is not in ${DIR}.`);
}

// Statements that remove or rewrite existing data or schema.
const DESTRUCTIVE = [
  /\bdrop\s+(table|column|schema|type|view|materialized\s+view|function|trigger|index|extension)\b/i,
  /\btruncate\b/i,
  /\bdelete\s+from\b/i,
  /\balter\s+table\b[^;]*\balter\s+column\b[^;]*\btype\b/i,
  /\brename\s+(to|column)\b/i,
];
const stripComments = (sql) => sql.replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");

if (base) {
  const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });
  const changes = git("diff", "--name-status", "--no-renames", `${base}...HEAD`, "--", DIR).trim().split("\n").filter(Boolean);
  for (const line of changes) {
    const [status, file] = line.split("\t");
    const name = path.basename(file);
    if (status === "A") {
      const sql = readFileSync(path.join(ROOT, file), "utf8");
      const hits = DESTRUCTIVE.filter((re) => re.test(stripComments(sql)));
      if (hits.length && !/--\s*destructive-ok:\s*\S/.test(sql)) {
        errors.push(`${name}: drops or rewrites existing data or schema. If that is intended, explain why and how data is preserved in a "-- destructive-ok: <reason>" comment, and add a migration test.`);
      }
    } else {
      errors.push(`${name}: existing migrations must not be ${status === "D" ? "deleted" : "changed"}. Add a new migration instead; installed databases have already applied this one.`);
    }
  }
}

if (errors.length) {
  console.error(`Migrations: ${errors.length} problem(s):`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log(`Migrations: ${files.length} files checked${base ? ` against ${base}` : ""}.`);
