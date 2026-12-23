# Continuous integration

Pull requests run checks selected from the diff. Full regression runs nightly and before releases. The npm scripts below let you reproduce failures locally. Security scanning is described in [security scanning](security-scanning.md).

## Run the checks locally

Use Node.js 22.22.2 or later and run `npm ci` first. Tests that open the local database need `ALBARQUE_DATABASE=local`, as CI sets it.

| Command | What it checks |
| --- | --- |
| `npm run check` | Fast checks before a commit: format, lint, types, feature registry, architecture, migrations and unit tests |
| `npm run check:format` | Line endings, final newline, trailing spaces and indentation from [.editorconfig](../.editorconfig). `npm run fix:format` fixes them |
| `npm run lint` | ESLint, with no warnings allowed |
| `npm run check:types` | TypeScript, without writing files |
| `npm run check:test` | Unit tests |
| `npm run check:integration` | Integration tests (`*.integration.test.ts`), including database migrations |
| `npm run check:coverage` | Unit and integration tests with the coverage floor |
| `npm run check:migrations` | Migration file names and numbering. Add `-- --base origin/main` to also check changes against `main` |
| `npm run check:architecture` | Module boundaries and import cycles |
| `npm run check:licenses` | Every dependency's license against the allow list |
| `npm run check:unused` | Unused files, exports and dependencies (report only) |
| `npm run check:security` | Gitleaks, Semgrep and Trivy. Needs Docker |
| `npm run check:build` | The production desktop build and its bundle size |
| `npm run check:smoke` | Smoke test of the compiled app. Run after `check:build` |
| `npm run check:a11y` | Accessibility and keyboard checks of the compiled app |
| `npm run check:phone` | Pairs a phone-sized browser with the compiled app through a stand-in for `tailscale serve`. Needs `openssl` |
| `npm run check:e2e` | The smoke test, the phone check, then the accessibility checks |
| `npm run check:performance` | Start time, route load times and memory (report only) |
| `npm run check:all` | Local quality, tests, security, build and E2E checks |
| `npm run check:release` | `check:all`, then the unpacked package, checksums and SBOMs |

The browser checks use Playwright Chromium. Run `npx playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a Chrome or Chromium binary, or `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome` to use an installed Chrome. Each run uses a new temporary profile, and the browser can only reach the local app.

## Workflows

| Workflow | Runs on | Jobs |
| --- | --- | --- |
| [CI](../.github/workflows/ci.yml) | Pull requests, `main`, nightly, release, by hand | Scoped quality, tests and Gitleaks on PRs and `main`. PRs also run other applicable security checks and compiled browser smoke and desktop-width accessibility checks when desktop or UI inputs change. Nightly, release and manual CI run full tests with coverage, build and package. |
| [Nightly regression](../.github/workflows/nightly.yml) | Daily at 04:53 Tokyo, by hand | Full CI, Security, CodeQL, browser E2E and Windows/Node 22 compatibility on the same commit |
| [Security](../.github/workflows/security.yml) | Called by CI, nightly and release, by hand | Gitleaks, Semgrep, Trivy, dependency review on relevant PRs, workflow lint |
| [CodeQL](../.github/workflows/codeql.yml) | Nightly and release, by hand | JavaScript and TypeScript, and GitHub Actions |
| [E2E](../.github/workflows/e2e.yml) | Nightly and release, by hand | Smoke, accessibility and keyboard checks |
| [Compatibility](../.github/workflows/compatibility.yml) | Nightly and release, by hand | Windows build, tests and smoke test. Node.js 22 on Linux |
| [Performance](../.github/workflows/performance.yml) | Weekly and release, by hand | Bundle size, start time, route load times and memory |
| [Scorecard](../.github/workflows/scorecard.yml) | `main`, weekly, by hand | OpenSSF Scorecard |
| [Release validation](../.github/workflows/release-validation.yml) | By hand, by the owner only | Full validation on the selected ref, with enforced Semgrep and Trivy, Windows and Linux packages, checksums, SBOMs and optional provenance |
| [Claude Code](../.github/workflows/claude.yml) | `@claude` mentions | Assistant replies |

Docs-only PRs run formatting and Gitleaks, plus registry validation for changes under `docs/feature-registry`. Code PRs run lint, types, and affected unit tests. Shared inputs, dependency changes and deletions fall back to the full unit suite without coverage. Migrations, desktop code, server and API changes run integration tests. Workflow changes run actionlint and zizmor. If Git cannot resolve the comparison base, CI selects all applicable checks.

Fork PRs use GitHub-hosted runners with read-only tokens. Security reports are uploaded to code scanning by a separate job in nightly and release validation. PR runs cancel superseded heads and cache npm downloads. Release packages use a clean dependency install without an Actions cache. Browser failure artifacts contain fixture data and expire after seven days.

For the pilot, compare **Fast PR checks** on the final PR head with the full nightly result on `main`. Track queue time and elapsed time to green separately. The target is 3–10 minutes for routine PRs. Use GitHub Actions failure notifications for Nightly regression and use the run link when tracking a recurring failure.

## Test coverage

`npm run check:coverage` fails when coverage falls below the floor in [vitest.config.ts](../vitest.config.ts). The floor sits just under the coverage measured when it was set, so new code cannot lower coverage unnoticed. It is not a target. When tests raise coverage, raise the floor to just under the new figure in the same pull request. Never lower it to make a change pass. Write tests that check behavior, not tests that only execute lines.

## Database migrations

`npm run check:migrations` checks that migrations in `db/migrations` are numbered without gaps. Against a base branch it also checks that existing migrations are unchanged, because installed databases have already run them. A new migration that drops, truncates, deletes or renames needs a `-- destructive-ok: <reason>` comment that explains what happens to existing data.

[migrations.integration.test.ts](../src/lib/server/local-db/migrations.integration.test.ts) applies every migration to a new database, checks that a second run changes nothing, and upgrades databases left at each release in [release-schema-checkpoints.json](../db/release-schema-checkpoints.json) and at a midpoint. Each upgraded schema must match a new install. Add a line to the checkpoints file for each release, as described in [releases](maintenance/releases.md).

## Architecture

`npm run check:architecture` reads the imports in `src/` and `desktop/`. These boundaries must hold:

- `src/lib` does not import from `src/components` or `src/app`.
- `src/components` does not import from `src/app`.
- A `"use client"` file does not import `src/lib/server`.
- `desktop/` does not import from `src/components` or `src/app`.

It also finds import cycles. Problems that existed when the check was added are recorded in [architecture-baseline.json](../scripts/architecture-baseline.json). It now holds one boundary break and three cycles. A new problem fails the check. When you remove one, run `npm run check:architecture -- --update-baseline` and commit the smaller baseline.

## End-to-end checks

The smoke test opens the compiled app's main routes with fixture data and fails on page errors or failing API calls. The PR accessibility pass covers desktop width and keyboard navigation. Nightly and release E2E cover both widths. The accessibility check runs [axe-core](https://github.com/dequelabs/axe-core) on the same routes at desktop and phone widths and checks that the keyboard moves focus through visible controls. Serious and critical axe results that existed when the check was added are recorded in [accessibility-baseline.json](../tests/desktop/accessibility-baseline.json). A new result, or more elements with a known one, fails the check. After fixing issues, run `npm run check:a11y -- --update-baseline` and commit the smaller baseline.

These checks do not connect real mail accounts or test the Electron window itself.

## Platforms

The desktop app is built for Windows and Linux; [manual-builder.cjs](../desktop/manual-builder.cjs) has no macOS target, so CI does not build for macOS. The main CI runs on Linux with Node.js 24. The compatibility workflow builds, tests and smoke tests on Windows, and tests and builds with Node.js 22.22.2, the oldest version the README supports. The test tools (jsdom and its dependencies) need at least that version.

## Performance

The performance workflow reports the browser bundle size, how long the app server takes to start, how long each main route takes to load and how much memory it uses. It compares them with [bundle-size-baseline.json](../scripts/bundle-size-baseline.json) and [performance-baseline.json](../tests/desktop/performance-baseline.json) and adds a warning when a figure is notably worse. It does not fail a pull request, because shared runners vary. The baselines were recorded outside GitHub Actions. After a deliberate change, record new ones with `node scripts/report-bundle-size.mjs --update-baseline` and `npm run check:performance -- --update-baseline`.

## Recommended required checks

During the pilot, keep the current branch settings. Review **Fast PR checks** on the final PR head. It fails if a selected job fails, is cancelled or is unexpectedly skipped. Validate docs-only, dependency, migration, workflow and fork PRs before proposing it as a required check. A workflow trigger filtered by path is unsuitable for a check that must report on every PR.
