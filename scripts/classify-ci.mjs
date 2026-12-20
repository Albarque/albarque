import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

// Compare the tested merge commit with its exact base. On main, compare with
// the preceding tip. If the base is missing, run all relevant checks.
const base = process.env.CI_BASE_SHA ?? "";
const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
let changes;
if (/^[a-f0-9]{40}$/.test(base)) {
  try {
    git("merge-base", "--is-ancestor", base, "HEAD");
    changes = git("diff", "--name-status", "--no-renames", "-z", base, "HEAD").split("\0");
    changes.pop();
  } catch {
    // A missing or unrelated base must never classify the run as docs-only.
  }
}
const paths = changes?.filter((_, index) => index % 2 === 1) ?? [];
const any = (pattern) => paths.some((path) => pattern.test(path));

const dependencies = !changes || any(/(^|\/)(package(?:-lock)?\.json|npm-shrinkwrap\.json|\.npmrc)$|^\.github\/dependency-review-config\.yml$/);
const shared = dependencies || any(/^(packages\/|vitest|tsconfig|next\.config|eslint\.config|\.editorconfig$)|^scripts\/(?!classify-ci\.mjs$|test-ci-scope\.mjs$|security-scan\.mjs$)/);
const docsOnly = Boolean(changes && paths.every((path) =>
  !path.startsWith(".github/") && (/^docs\//.test(path) || /\.md$|^LICENSE$/.test(path))
));
const product = !docsOnly && (shared || any(/^(?!\.github\/|\.semgrep\/|\.gitleaks|\.trivyignore|scripts\/(?:security-scan|classify-ci|test-ci-scope)\b)/));
const scope = {
  base: changes ? base : "",
  product: Boolean(product),
  registry: Boolean(product || any(/^docs\/feature-registry\//)),
  allUnit: Boolean(shared || changes?.some((status, index) => index % 2 === 0 && status === "D")),
  integration: shared || any(/^(src\/(app\/api\/|lib\/(server\/|product-transport\/))|db\/|desktop\/)|\.integration\.test\.[cm]?[jt]sx?$/),
  desktop: shared
    || any(/^(src\/(app\/(?!api\/)|components\/|i18n\/|styles\/|lib\/(client|hooks)\/)|desktop\/|db\/|messages\/|public\/|tests\/desktop\/)/)
    || any(/^src\/(middleware|proxy|lib\/(host-routing|maintenance|preferences))\.[cm]?[jt]s$/),
  semgrep: !docsOnly,
  trivy: dependencies || any(/(^|\/)(Dockerfile[^/]*|[^/]*\.tf|compose[^/]*\.ya?ml|\.trivyignore[^/]*)$|^(infra\/|\.github\/workflows\/)|^scripts\/security-scan\.mjs$/),
  dependencies,
  workflows: !changes || any(/^\.github\/|^\.semgrep\/|^\.gitleaks|^scripts\/(security-scan|classify-ci\b|test-ci-scope\b)/),
};
const lines = Object.entries(scope).map(([key, value]) => key + "=" + value).join("\n") + "\n";
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
console.log(lines.trimEnd());
