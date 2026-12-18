#!/usr/bin/env node
// Checks module boundaries and import cycles in src/ and desktop/.
//
//   node scripts/check-architecture.mjs [--update-baseline]
//
// Boundaries (see docs/ci.md#architecture):
//   - src/lib must not import from src/components or src/app (shared code
//     stays free of UI and routes).
//   - src/components must not import from src/app.
//   - A "use client" file must not import src/lib/server (server code and
//     secrets stay out of the browser bundle).
//   - desktop/ (the Electron shell) must not import src/components or src/app.
// Cycles are groups of files that import each other, directly or not.
//
// Existing problems are recorded in scripts/architecture-baseline.json. A new
// boundary break or a new or larger cycle fails; a smaller one is reported so
// the baseline can be lowered. Type-only imports are ignored.
import { existsSync } from "node:fs";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BASELINE = path.join(ROOT, "scripts/architecture-baseline.json");
const EXTENSIONS = [".ts", ".tsx", ".mts", ".mjs", ".cjs", ".js", ".jsx"];
const SKIP = /(^|\/)(node_modules|\.next|generated)(\/|$)|\.test\.[cm]?[jt]sx?$|\.d\.m?ts$/;

async function* sourceFiles(dir) {
  for (const entry of await readdir(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, entry.name);
    if (SKIP.test(rel)) continue;
    if (entry.isDirectory()) yield* sourceFiles(rel);
    else if (EXTENSIONS.includes(path.extname(entry.name))) yield rel;
  }
}

function resolve(from, specifier) {
  let base;
  if (specifier.startsWith("@/")) base = path.posix.join("src", specifier.slice(2));
  else if (specifier.startsWith(".")) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
  else return null;
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => base + "/index" + e)];
  // An import written as ./x.js may point at x.ts.
  if (/\.[cm]?js$/.test(base)) candidates.push(...[".ts", ".tsx", ".mts"].map((e) => base.replace(/\.[cm]?js$/, e)));
  return candidates.find((c) => existsSync(path.join(ROOT, c)) && EXTENSIONS.includes(path.extname(c))) ?? null;
}

const IMPORT = /(?:^|[\s;])(?:import|export)\s+(type\s+)?(?:[^'"`;]*?\s+from\s+)?["']([^"']+)["']|(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;

// True when the file's first statement is the "use client" directive. Skips
// leading whitespace and comments with a plain scan, because a regular
// expression for this can backtrack badly on unusual comment runs.
function startsWithUseClient(text) {
  let i = 0;
  for (;;) {
    while (i < text.length && /\s/.test(text[i])) i++;
    if (text.startsWith("//", i)) {
      const end = text.indexOf("\n", i);
      if (end === -1) return false;
      i = end + 1;
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) return false;
      i = end + 2;
    } else {
      return text.startsWith('"use client"', i) || text.startsWith("'use client'", i);
    }
  }
}

async function graph() {
  const edges = new Map();
  const clientFiles = new Set();
  for (const dir of ["src", "desktop"]) {
    for await (const file of sourceFiles(dir)) {
      const text = await readFile(path.join(ROOT, file), "utf8");
      if (startsWithUseClient(text)) clientFiles.add(file);
      const targets = new Set();
      for (const m of text.matchAll(IMPORT)) {
        if (m[1]) continue; // import type / export type
        // import("x").Name used as a type, not import("x").then(...)
        if (m[3] && /^\.\w+\b(?!\s*\()/.test(text.slice(m.index + m[0].length))) continue;
        const target = resolve(file, m[2] ?? m[3]);
        if (target && target !== file) targets.add(target);
      }
      edges.set(file, targets);
    }
  }
  return { edges, clientFiles };
}

function boundaryBreaks({ edges, clientFiles }) {
  const breaks = [];
  for (const [from, targets] of edges) {
    for (const to of targets) {
      let rule = null;
      if (from.startsWith("src/lib/") && (to.startsWith("src/components/") || to.startsWith("src/app/"))) rule = "lib-imports-ui";
      else if (from.startsWith("src/components/") && to.startsWith("src/app/")) rule = "component-imports-route";
      else if (clientFiles.has(from) && to.startsWith("src/lib/server/")) rule = "client-imports-server";
      else if (from.startsWith("desktop/") && (to.startsWith("src/components/") || to.startsWith("src/app/"))) rule = "desktop-imports-ui";
      if (rule) breaks.push(`${rule}: ${from} -> ${to}`);
    }
  }
  return breaks.sort();
}

/** Strongly connected groups of two or more files (Tarjan). */
function cycles({ edges }) {
  let index = 0;
  const stack = [], onStack = new Set(), idx = new Map(), low = new Map(), groups = [];
  const visit = (v) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); onStack.add(v);
    for (const w of edges.get(v) ?? []) {
      if (!edges.has(w)) continue;
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const group = [];
      let w;
      do { w = stack.pop(); onStack.delete(w); group.push(w); } while (w !== v);
      if (group.length > 1) groups.push(group.sort());
    }
  };
  for (const v of edges.keys()) if (!idx.has(v)) visit(v);
  return groups.sort((a, b) => a[0].localeCompare(b[0]));
}

const g = await graph();
const breaks = boundaryBreaks(g);
const groups = cycles(g);
console.log(`Checked ${g.edges.size} files: ${breaks.length} boundary break(s), ${groups.length} import cycle(s).`);

if (process.argv.includes("--update-baseline")) {
  await writeFile(BASELINE, JSON.stringify({
    description: "Known boundary breaks and import cycles. Lower these as code is untangled; see docs/ci.md#architecture.",
    boundaries: breaks, cycles: groups,
  }, null, 2) + "\n");
  console.log(`Wrote ${path.relative(ROOT, BASELINE)}`);
} else {
  const baseline = existsSync(BASELINE) ? JSON.parse(await readFile(BASELINE, "utf8")) : { boundaries: [], cycles: [] };
  const known = new Set(baseline.boundaries);
  const problems = breaks.filter((b) => !known.has(b)).map((b) => `New boundary break ${b}`);
  // A cycle is known when every file in it was already in one known cycle.
  for (const group of groups) {
    const fits = baseline.cycles.some((k) => group.every((f) => k.includes(f)));
    if (!fits) problems.push(`New or larger import cycle: ${group.join(" -> ")}`);
  }
  const fixedBreaks = baseline.boundaries.filter((b) => !breaks.includes(b));
  const fixedCycles = baseline.cycles.filter((k) => !groups.some((group) => group.length === k.length && group.every((f) => k.includes(f))));
  if (fixedBreaks.length || fixedCycles.length) console.log(`${fixedBreaks.length + fixedCycles.length} known problem(s) are gone or smaller; lower the baseline with npm run check:architecture -- --update-baseline`);
  for (const p of problems) console.log(`::error title=Architecture::${p}`);
  if (problems.length) process.exitCode = 1;
}
