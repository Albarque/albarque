import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const classifier = fileURLToPath(new URL("./classify-ci.mjs", import.meta.url));

test("CI scope follows the tested Git tree and falls back when the base is missing", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "albarque-ci-scope-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const write = (path) => {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, "fixture\n");
  };
  const commit = () => {
    git("add", "--all");
    git("commit", "-m", "fixture");
    return git("rev-parse", "HEAD");
  };
  const scope = (base) => {
    const env = { ...process.env, CI_BASE_SHA: base };
    delete env.GITHUB_OUTPUT;
    const result = execFileSync(process.execPath, [classifier], { cwd, env, encoding: "utf8" });
    return Object.fromEntries(result.trim().split("\n").map((line) => line.split("=")));
  };

  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("config", "commit.gpgsign", "false");
  write("src/components/Card.tsx");
  let base = commit();

  write("docs/user guide.md");
  let head = commit();
  assert.equal(scope(base).semgrep, "false");
  assert.equal(scope(base).product, "false");
  base = head;

  write(".github/workflows/ci.yml");
  head = commit();
  assert.deepEqual(
    [scope(base).workflows, scope(base).trivy, scope(base).product],
    ["true", "true", "false"],
  );
  base = head;

  write("src/app/api/route.ts");
  head = commit();
  assert.deepEqual(
    [scope(base).product, scope(base).integration, scope(base).allUnit, scope(base).desktop],
    ["true", "true", "false", "false"],
  );
  base = head;

  for (const path of [
    "src/i18n/request.ts",
    "src/i18n/routing.ts",
    "src/middleware.ts",
    "src/lib/host-routing.ts",
    "src/lib/preferences.ts",
  ]) {
    write(path);
    head = commit();
    assert.equal(scope(base).desktop, "true", path);
    base = head;
  }

  write("package-lock.json");
  head = commit();
  assert.deepEqual(
    [scope(base).dependencies, scope(base).trivy, scope(base).allUnit, scope(base).desktop],
    ["true", "true", "true", "true"],
  );
  base = head;

  rmSync(join(cwd, "src/components/Card.tsx"));
  commit();
  assert.equal(scope(base).allUnit, "true");
  assert.equal(scope(base).desktop, "true");

  const missing = scope("0".repeat(40));
  assert.equal(missing.base, "");
  assert.equal(missing.allUnit, "true");
  assert.equal(missing.dependencies, "true");
  assert.equal(missing.desktop, "true");
});
