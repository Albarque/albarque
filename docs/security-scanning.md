# Security scanning

Albarque uses free tools only. They run in GitHub Actions ([security.yml](../.github/workflows/security.yml), [codeql.yml](../.github/workflows/codeql.yml), [scorecard.yml](../.github/workflows/scorecard.yml)) and, apart from CodeQL, dependency review and Scorecard, locally with `npm run check:security`. Local runs need Docker. CI and local runs use the same script, [security-scan.mjs](../scripts/security-scan.mjs), and the same scanner images pinned by digest.

Report vulnerabilities privately as described in the [security policy](../SECURITY.md), not in issues or pull requests.

## Tools

| Tool | What it finds | When it fails |
| --- | --- | --- |
| [Gitleaks](https://github.com/gitleaks/gitleaks) | Credentials committed to Git | Always, on any finding |
| [Semgrep](https://semgrep.dev) | Unsafe code patterns, with community rules and the Albarque rules in [.semgrep/](../.semgrep/albarque.yaml) | Once enforcement is on, on error-level findings |
| [Trivy](https://trivy.dev) | Known vulnerabilities in npm dependencies, and misconfiguration | Once enforcement is on, on high or critical findings with a fix |
| [Dependency review](https://github.com/actions/dependency-review-action) | Dependencies a pull request adds or changes | A high or critical vulnerability, or a license not on the allow list |
| [CodeQL](https://codeql.github.com) | Data-flow security issues in TypeScript and in the workflows | Results appear in code scanning |
| [actionlint](https://github.com/rhysd/actionlint) and [zizmor](https://docs.zizmor.sh) | Mistakes and security problems in the workflows | Any finding |
| [OpenSSF Scorecard](https://scorecard.dev) | Repository supply-chain practices | Results appear in code scanning |
| [Dependabot](../.github/dependabot.yml) | Outdated and vulnerable dependencies and actions | Opens pull requests |

Gitleaks scans new commits on pull requests and on pushes to `main`. On pull requests, Semgrep reports findings introduced by applicable changes. Trivy runs on dependency, infrastructure and workflow inputs. Dependency review runs on dependency inputs and its own policy file. Workflow lint runs when workflow or scanner inputs change. Nightly and release validation run full scans and upload their results to code scanning. Scorecard keeps its own schedule.

## Turning on enforcement

Semgrep and Trivy start in report-only mode, so existing findings can be reviewed before they block anyone. To make them block, set the repository variable `SECURITY_SCANS_ENFORCE` to `true` in Settings > Secrets and variables > Actions > Variables. Release validation enforces both scanners regardless of the repository variable. Locally, add `--enforce`, for example `node scripts/security-scan.mjs trivy --enforce`.

Gitleaks, dependency review, workflow lint and the license check block from the start, because their baselines are clean.

## When Gitleaks finds a secret

The job fails and lists the rule, file, line and commit, never the value. Treat the secret as exposed even if the commit is removed, because the repository is public:

1. Revoke or rotate the credential with its provider first.
2. Remove it from the code and load it from the environment instead.
3. Check the provider's logs for use you don't recognize.

Add a finding to [.gitleaksignore](../.gitleaksignore) only when it is not a secret, with a comment saying why. The one entry today is a localStorage key name that the generic rule mistakes for an API key.

## Semgrep rules

The Albarque rules in [.semgrep/albarque.yaml](../.semgrep/albarque.yaml) cover API routes without `withRouteAuth`, Electron `shell.openExternal` and insecure web preferences, SQL built from template strings, unsanitized `dangerouslySetInnerHTML`, secrets in `NEXT_PUBLIC_` variables, and server modules imported by client components. Test them with `semgrep --test --config .semgrep/albarque.yaml .semgrep/albarque.tsx`.

A `// nosemgrep: <rule-id>` comment must say why the code is safe. Don't suppress a finding to make a check pass; fix it or discuss it in the pull request.

## Licenses

Albarque is licensed AGPL-3.0-only, so every dependency must be compatible. The allow list is in [dependency-review-config.yml](../.github/dependency-review-config.yml). Dependency review checks new dependencies on pull requests, and `npm run check:licenses` checks every package in `package-lock.json`. A package with another license fails both until someone reviews it. Add a license to the list only after checking it is compatible with AGPL-3.0-only. For a single package, add a documented exception in [check-licenses.mjs](../scripts/check-licenses.mjs) instead.

## CodeQL

CodeQL uses advanced setup with the `security-extended` queries. Keep the CodeQL default setup turned off in Settings > Code security, because GitHub does not run both.

## Scorecard

Scorecard results go to code scanning only. `publish_results` is off, so nothing is sent to the public Scorecard API and no badge is available. Turning it on needs `id-token: write` and is a separate decision.

## Supply chain

- Every action is pinned to a full commit SHA, with the version in a comment. Dependabot updates both.
- Scanner images are pinned by digest in [security-scan.mjs](../scripts/security-scan.mjs) and [security.yml](../.github/workflows/security.yml), and zizmor is installed with hash checking from [workflow-lint-requirements.txt](../.github/workflow-lint-requirements.txt). Dependabot doesn't update these, so check for new versions when you update other tooling.
- Workflows start with read-only permissions, and a job asks only for what it needs. Checkouts don't keep credentials, except in the Claude Code workflow (see below).
- Release validation writes SHA-256 checksums and CycloneDX and SPDX SBOMs, and can record build provenance. See [releases](maintenance/releases.md).

## Reviewed exceptions

- [claude.yml](../.github/workflows/claude.yml) runs on comments and keeps checkout credentials, as it did before this scanning was added. The action answers only people with write access, and the job's token can only read. zizmor's `dangerous-triggers` and `artipacked` findings are marked as reviewed in that file.
- zizmor's `self-repository` suggestion is turned off in [.github/zizmor.yml](../.github/zizmor.yml), because the `./` form of calling this repository's own workflows is supported and checked by actionlint.

## Settings to check

These are repository settings, not files, so a maintainer changes them by hand:

- Dependabot alerts and Dependabot security updates: on.
- Secret scanning and push protection: on. They are free for public repositories.
- Private vulnerability reporting: on, if you want reports through GitHub as well as email.
- CodeQL default setup: off, because advanced setup is used.
- Branch protection or a ruleset for `main` with the checks recommended in [CI](ci.md#recommended-required-checks).
- `SECURITY_SCANS_ENFORCE`: set to `true` once existing Semgrep and Trivy findings are handled.
