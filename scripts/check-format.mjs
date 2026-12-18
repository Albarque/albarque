#!/usr/bin/env node
// Checks tracked text files against .editorconfig: LF line endings, a final
// newline, no trailing whitespace and space indentation, using the rules each
// file's .editorconfig sections give it. It reports and never rewrites code.
// Use --fix to apply the whitespace fixes it can make safely.
//
//   npm run check:format          # report
//   npm run check:format -- --fix # fix line endings, final newlines, trailing spaces
//
// This repository has no code formatter (such as Prettier) yet. Adopting one
// would rewrite most files, so it is a maintainer decision; see docs/ci.md.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const fix = process.argv.includes("--fix");

// Minimal .editorconfig reader: sections in order, later sections win.
function readEditorConfig() {
  const sections = [];
  let current;
  for (const raw of readFileSync(path.join(ROOT, ".editorconfig"), "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith(";")) continue;
    const header = /^\[(.*)\]$/.exec(line);
    if (header) {
      current = { glob: header[1], props: {} };
      sections.push(current);
    } else if (current) {
      const [key, ...value] = line.split("=");
      current.props[key.trim().toLowerCase()] = value.join("=").trim().toLowerCase();
    }
  }
  return sections;
}

// Translates an EditorConfig glob into a regular expression. A glob without
// a slash matches the file name in any folder.
export function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") { re += ".*"; i++; } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else if (c === "{") {
      const end = glob.indexOf("}", i);
      re += `(?:${glob.slice(i + 1, end).split(",").map((part) => part.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")).join("|")})`;
      i = end;
    } else re += c.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  const anchored = glob.includes("/") ? `^${re.replace(/^\\?\//, "")}$` : `(?:^|/)${re}$`;
  return new RegExp(anchored);
}

const sections = readEditorConfig().map((s) => ({ ...s, re: globToRegExp(s.glob) }));
function propsFor(file) {
  const props = {};
  for (const s of sections) if (s.re.test(file)) Object.assign(props, s.props);
  return props;
}

// Files Git treats as binary (see .gitattributes) or that tools generate.
const SKIP = [/^package-lock\.json$/, /\.(png|jpe?g|gif|ico|icns|webp|pdf|woff2?|ttf|eot|mp4|webm|zip|gz)$/i];
const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
  .split("\0").filter(Boolean).filter((f) => !SKIP.some((re) => re.test(f)));

const problems = [];
let fixed = 0;
for (const file of files) {
  let buffer;
  try {
    buffer = readFileSync(path.join(ROOT, file));
  } catch {
    continue; // Deleted in the working tree.
  }
  if (buffer.includes(0)) continue; // Binary content.
  const props = propsFor(file);
  let text = buffer.toString("utf8");
  const original = text;
  const issues = [];
  if (props.end_of_line === "lf" && text.includes("\r")) {
    issues.push("uses CRLF line endings");
    if (fix) text = text.replace(/\r\n?/g, "\n");
  }
  if (props.insert_final_newline === "true" && text.length && !text.endsWith("\n")) {
    issues.push("has no final newline");
    if (fix) text += "\n";
  }
  const lines = text.split("\n");
  if (props.trim_trailing_whitespace === "true") {
    const bad = lines.flatMap((l, i) => (/[ \t]+$/.test(l) ? [i + 1] : []));
    if (bad.length) {
      issues.push(`has trailing whitespace on line ${bad.slice(0, 5).join(", ")}${bad.length > 5 ? ` and ${bad.length - 5} more` : ""}`);
      if (fix) text = text.split("\n").map((l) => l.replace(/[ \t]+$/, "")).join("\n");
    }
  }
  if (props.indent_style === "space") {
    const tabbed = lines.flatMap((l, i) => (/^\t/.test(l) ? [i + 1] : []));
    if (tabbed.length) issues.push(`indents with tabs on line ${tabbed.slice(0, 5).join(", ")}`);
  }
  if (issues.length) problems.push(`${file}: ${issues.join("; ")}`);
  if (fix && text !== original) {
    writeFileSync(path.join(ROOT, file), text);
    fixed++;
  }
}

if (problems.length) {
  console.error(`Formatting: ${problems.length} file(s) do not follow .editorconfig:`);
  for (const p of problems) console.error(`  ${p}`);
  if (fix) console.error(`Fixed whitespace in ${fixed} file(s). Tab indentation needs a manual fix.`);
  else console.error("Run `npm run check:format -- --fix` to fix line endings, final newlines and trailing spaces.");
  process.exit(fix && problems.every((p) => !p.includes("indents with tabs")) ? 0 : 1);
}
console.log(`Formatting: ${files.length} tracked files follow .editorconfig.`);
