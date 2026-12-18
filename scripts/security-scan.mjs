#!/usr/bin/env node
// Runs the repository's security scanners the same way locally and in CI.
//
//   node scripts/security-scan.mjs <semgrep|gitleaks|trivy|all> [options]
//
// Options:
//   --mode full|pr   full scans everything (default). pr reports only what a
//                    pull request adds: new Semgrep findings since the merge
//                    base, and secrets in the pull request's commits.
//   --base <ref>     Base commit or branch for --mode pr (default origin/main).
//   --sarif <dir>    Also write SARIF files to this folder (for code scanning).
//   --enforce        Exit non-zero on blocking findings (see docs/security-scanning.md).
//
// Environment:
//   SECURITY_SCAN_CA_BUNDLE  Extra CA bundle for networks that intercept TLS.
//   TRIVY_CACHE_DIR          Where Trivy keeps its vulnerability database.
//   SECURITY_SCAN_SEMGREP_CONFIGS  Comma-separated Semgrep configs to use
//                            instead of the defaults, for example ".semgrep/"
//                            to run only this repository's rules offline.
//
// Each scanner runs from a container image pinned by digest, so results do
// not depend on what is installed locally. Docker (or a compatible runtime
// exposing the docker CLI) is required. Secret values are always redacted:
// reports name only the rule, file, line and commit.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, rmSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Update these together with docs/security-scanning.md#updating-the-scanners.
// Dependabot does not track container digests referenced from scripts.
export const IMAGES = {
  semgrep: "semgrep/semgrep:1.189.0@sha256:2408c330d17e5454690bb878ecbe48161ca20dca131c763128f0dc4b01e27d40",
  gitleaks: "zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f",
  trivy: "aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36",
};

// Community rule packs from the public Semgrep registry (no account needed),
// plus this repository's own rules in .semgrep/.
export const SEMGREP_CONFIGS = [
  "p/javascript", "p/typescript", "p/react", "p/nextjs", "p/nodejs",
  "p/jwt", "p/owasp-top-ten", "p/xss", "p/sql-injection", "p/command-injection",
  ".semgrep/",
];

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const MOUNT = "/src";

function parseArgs(argv) {
  const args = { tool: argv[0], mode: "full", base: "origin/main", sarif: undefined, enforce: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode") args.mode = argv[++i];
    else if (a === "--base") args.base = argv[++i];
    else if (a === "--sarif") args.sarif = argv[++i];
    else if (a === "--enforce") args.enforce = true;
    else fail(`Unknown option: ${a}`);
  }
  if (!["semgrep", "gitleaks", "trivy", "all"].includes(args.tool)) fail("Choose semgrep, gitleaks, trivy or all.");
  if (!["full", "pr"].includes(args.mode)) fail("--mode must be full or pr.");
  return args;
}

function fail(message) {
  console.error(`security-scan: ${message}`);
  process.exit(2);
}

function run(cmd, cmdArgs, options = {}) {
  const result = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: "inherit", ...options });
  if (result.error) fail(`${cmd} could not start: ${result.error.message}`);
  return result.status ?? 1;
}

function git(...gitArgs) {
  const result = spawnSync("git", gitArgs, { cwd: ROOT, encoding: "utf8" });
  if (result.status !== 0) fail(`git ${gitArgs.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

function requireDocker() {
  const result = spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { encoding: "utf8" });
  if (result.status !== 0) {
    fail("Docker is required to run the scanners. Install Docker Desktop or Docker Engine and start it, then try again.");
  }
}

// Runs an image with the checkout mounted (read-only unless a scanner needs
// to write Git metadata) at /src and a writable
// output folder at /out. The container runs as the current user where the
// platform has one, so files it writes stay owned by you.
function docker(image, imageArgs, { out, network = true, readOnly = true, extraMounts = [], env = {} }) {
  const user = typeof process.getuid === "function" ? ["--user", `${process.getuid()}:${process.getgid()}`] : [];
  // Networks that intercept TLS (for example a corporate proxy) can point
  // SECURITY_SCAN_CA_BUNDLE at their CA bundle; it is mounted for the scanners.
  const caBundle = process.env.SECURITY_SCAN_CA_BUNDLE;
  const caArgs = caBundle ? ["-v", `${path.resolve(caBundle)}:/etc/ssl/certs/extra-ca.pem:ro`] : [];
  const caEnv = caBundle ? { SSL_CERT_FILE: "/etc/ssl/certs/extra-ca.pem", REQUESTS_CA_BUNDLE: "/etc/ssl/certs/extra-ca.pem" } : {};
  const envArgs = Object.entries({
    HOME: "/tmp",
    // The mounted checkout may be owned by another uid (Docker Desktop).
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "safe.directory", GIT_CONFIG_VALUE_0: MOUNT,
    ...caEnv,
    ...env,
  }).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  return run("docker", [
    "run", "--rm", ...user, ...(network ? [] : ["--network", "none"]),
    "-v", `${ROOT}:${MOUNT}${readOnly ? ":ro" : ""}`, "-v", `${out}:/out`, ...extraMounts.flatMap((m) => ["-v", m]), ...caArgs,
    "-w", MOUNT, ...envArgs, image, ...imageArgs,
  ]);
}

// GitHub workflow commands treat some characters specially; escape anything
// taken from the repository (file names, messages) before printing it.
const escapeData = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escapeProperty = (s) => escapeData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
const inCi = process.env.GITHUB_ACTIONS === "true";
function annotate(level, file, line, title, message) {
  if (!inCi) return;
  console.log(`::${level} file=${escapeProperty(file)},line=${Number(line) || 1},title=${escapeProperty(title)}::${escapeData(message)}`);
}
// Markdown table cells: keep repository text from breaking the table or
// injecting markup into the job summary.
const cell = (s) => String(s).replace(/[|`<>\r\n]/g, (c) => (c === "|" ? "\\|" : c === "`" ? "'" : " ")).slice(0, 160);
function summary(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  else console.log(markdown);
}
function table(headers, rows, limit = 50) {
  if (!rows.length) return "";
  const lines = [`| ${headers.join(" | ")} |`, `| ${headers.map(() => "---").join(" | ")} |`];
  for (const row of rows.slice(0, limit)) lines.push(`| ${row.map(cell).join(" | ")} |`);
  if (rows.length > limit) lines.push(`\n_${rows.length - limit} more not shown._`);
  return lines.join("\n");
}

function mergeBase(base) {
  return git("merge-base", base, "HEAD");
}

function semgrep(args, out) {
  const configs = (process.env.SECURITY_SCAN_SEMGREP_CONFIGS?.split(",") ?? SEMGREP_CONFIGS).flatMap((c) => ["--config", c.trim()]);
  const sarif = args.sarif ? ["--sarif-output", "/out/semgrep.sarif"] : [];
  const baseline = args.mode === "pr" ? ["--baseline-commit", mergeBase(args.base)] : [];
  const status = docker(IMAGES.semgrep, [
    "semgrep", "scan", "--metrics", "off", "--disable-version-check", "--timeout", "60",
    ...configs, ...baseline, "--json-output", "/out/semgrep.json", ...sarif, "--quiet", ".",
    // --baseline-commit checks out the base in a Git worktree, which writes to .git.
  ], { out, readOnly: args.mode !== "pr", env: { SEMGREP_SEND_METRICS: "off", SEMGREP_ENABLE_VERSION_CHECK: "0" } });
  if (status !== 0 && status !== 1) fail(`Semgrep exited with ${status}.`);
  const report = JSON.parse(readFileSync(path.join(out, "semgrep.json"), "utf8"));
  const results = report.results ?? [];
  const blocking = results.filter((r) => r.extra?.severity === "ERROR");
  for (const r of results) {
    const rule = r.check_id.split(".").pop();
    annotate(r.extra?.severity === "ERROR" ? "error" : "warning", r.path, r.start?.line, `Semgrep: ${rule}`, r.extra?.message ?? rule);
  }
  const scope = args.mode === "pr" ? "new in this pull request" : "in the repository";
  summary(`### Semgrep\n\n${results.length} finding(s) ${scope}, ${blocking.length} at ERROR severity. ${(report.errors ?? []).length} file(s) could not be fully parsed.\n`);
  summary(table(["Severity", "Rule", "File", "Line"], results.map((r) => [r.extra?.severity, r.check_id.split(".").pop(), r.path, r.start?.line])));
  if (copySarif(args, out, "semgrep.sarif")) summary("SARIF written for code scanning.");
  return args.enforce && blocking.length ? 1 : 0;
}

function gitleaks(args, out) {
  const logOpts = args.mode === "pr" ? [`--log-opts=${mergeBase(args.base)}..HEAD`] : [];
  const status = docker(IMAGES.gitleaks, [
    "git", "--redact", "--no-banner", "--exit-code", "0", ...logOpts,
    "--report-format", "json", "--report-path", "/out/gitleaks.json", MOUNT,
  ], { out, network: false });
  if (status !== 0) fail(`Gitleaks exited with ${status}.`);
  const leaks = JSON.parse(readFileSync(path.join(out, "gitleaks.json"), "utf8") || "[]");
  for (const leak of leaks) {
    annotate("error", leak.File, leak.StartLine, `Possible secret: ${leak.RuleID}`,
      `Gitleaks matched rule ${leak.RuleID} in commit ${String(leak.Commit).slice(0, 12)}. The value is redacted. If it is a real credential, revoke or rotate it first, then remove it.`);
  }
  const scope = args.mode === "pr" ? "in this pull request's commits" : "in the full Git history";
  summary(`### Gitleaks\n\n${leaks.length} possible secret(s) ${scope}. Values are never shown.\n`);
  summary(table(["Rule", "File", "Line", "Commit"], leaks.map((l) => [l.RuleID, l.File, l.StartLine, String(l.Commit).slice(0, 12)])));
  if (leaks.length) {
    summary("\nIf a finding is a real credential, revoke or rotate it first: removing it from Git does not make it safe. If it is a false positive, follow docs/security-scanning.md#gitleaks.");
  }
  // Secrets always block, in every mode: the baseline is empty.
  return leaks.length ? 1 : 0;
}

function trivy(args, out) {
  const cache = process.env.TRIVY_CACHE_DIR || path.join(os.homedir(), ".cache", "albarque-trivy");
  mkdirSync(cache, { recursive: true });
  const common = [
    "fs", "--cache-dir", "/cache", "--skip-version-check", "--quiet",
    "--scanners", "vuln,misconfig", "--include-dev-deps", "--severity", "HIGH,CRITICAL",
  ];
  const opts = { out, extraMounts: [`${cache}:/cache`] };
  let status = docker(IMAGES.trivy, [...common, "--format", "json", "--output", "/out/trivy.json", "."], opts);
  if (status !== 0) fail(`Trivy exited with ${status}.`);
  if (args.sarif) {
    status = docker(IMAGES.trivy, [...common, "--skip-db-update", "--skip-check-update", "--format", "sarif", "--output", "/out/trivy.sarif", "."], opts);
    if (status !== 0) fail(`Trivy exited with ${status}.`);
  }
  const report = JSON.parse(readFileSync(path.join(out, "trivy.json"), "utf8"));
  const vulns = [];
  const misconfigs = [];
  for (const target of report.Results ?? []) {
    for (const v of target.Vulnerabilities ?? []) vulns.push({ target: target.Target, ...v });
    for (const m of target.Misconfigurations ?? []) misconfigs.push({ target: target.Target, ...m });
  }
  const fixable = vulns.filter((v) => v.FixedVersion);
  summary(`### Trivy\n\n${vulns.length} high or critical vulnerabilit(ies), ${fixable.length} with a fixed version available. ${misconfigs.length} high or critical misconfiguration(s).\n`);
  summary(table(["Severity", "Package", "Installed", "Fixed in", "ID", "Target"],
    vulns.map((v) => [v.Severity, v.PkgName, v.InstalledVersion, v.FixedVersion || "no fix yet", v.VulnerabilityID, v.target])));
  summary(table(["Severity", "Check", "Title", "Target"], misconfigs.map((m) => [m.Severity, m.ID, m.Title, m.target])));
  copySarif(args, out, "trivy.sarif");
  return args.enforce && (fixable.length || misconfigs.length) ? 1 : 0;
}

// Copies a SARIF file from the scratch folder to --sarif, if requested.
function copySarif(args, out, name) {
  if (!args.sarif) return false;
  mkdirSync(args.sarif, { recursive: true });
  const data = readFileSync(path.join(out, name));
  // Write via a fresh file so a symlink planted at the destination is replaced, not followed.
  const dest = path.join(args.sarif, name);
  rmSync(dest, { force: true });
  appendFileSync(dest, data, { flag: "wx" });
  return true;
}

const args = parseArgs(process.argv.slice(2));
requireDocker();
const out = mkdtempSync(path.join(os.tmpdir(), "albarque-security-"));
let exitCode = 0;
try {
  const tools = args.tool === "all" ? ["gitleaks", "semgrep", "trivy"] : [args.tool];
  for (const tool of tools) {
    const code = { semgrep, gitleaks, trivy }[tool](args, out);
    if (code) console.error(`security-scan: ${tool} reported blocking findings.`);
    exitCode ||= code;
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
process.exit(exitCode);
