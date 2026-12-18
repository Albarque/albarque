# Continuous integration

Every pull request and every push to `main` runs the same checks in GitHub Actions. Every check also runs locally with an npm script, so you can reproduce a failure before pushing. Security scanning is described in [security scanning](security-scanning.md).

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
| `npm run check:e2e` | The smoke test, then the accessibility checks |
| `npm run check:performance` | Start time, route load times and memory (report only) |
| `npm run check:all` | Everything above that a pull request runs |
| `npm run check:release` | `check:all`, then the unpacked package, checksums and SBOMs |

The browser checks use Playwright Chromium. Run `npx playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to a Chrome or Chromium binary, or `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome` to use an installed Chrome. Each run uses a new temporary profile, and the browser can only reach the local app.

## Workflows

| Workflow | Runs on | Jobs |
| --- | --- | --- |
| [CI](../.github/workflows/ci.yml) | Pull requests, `main`, weekly, by hand | Lint, format, types and structure. Unit and integration tests. Desktop build and smoke test |
| [Security](../.github/workflows/security.yml) | Pull requests, `main`, daily, by hand | Gitleaks, Semgrep, Trivy, dependency review (pull requests), workflow lint |
| [CodeQL](../.github/workflows/codeql.yml) | Pull requests, `main`, weekly, by hand | CodeQL for JavaScript and TypeScript, and for the workflows |
| [E2E](../.github/workflows/e2e.yml) | Interface changes, `main`, weekly, by hand | Smoke test, accessibility and keyboard checks |
| [Compatibility](../.github/workflows/compatibility.yml) | Desktop, build and dependency changes, `main`, weekly, by hand | Windows build, tests and smoke test. Node.js 22 on Linux |
| [Performance](../.github/workflows/performance.yml) | Source changes, weekly, by hand | Bundle size, start time, route load times and memory (report only) |
| [Scorecard](../.github/workflows/scorecard.yml) | `main`, weekly, by hand | OpenSSF Scorecard |
| [Release validation](../.github/workflows/release-validation.yml) | By hand, by the owner only | All of the above, packages for Windows and Linux, checksums, SBOMs, optional provenance |
| [Claude Code](../.github/workflows/claude.yml) | `@claude` mentions | Assistant replies. Unchanged apart from pinned actions |

Pull requests from forks run every check except publishing results to code scanning. No workflow passes a repository secret to code from a pull request, and no workflow uses `pull_request_target`.

Workflows cancel an older run of the same pull request when you push again, have time limits, and cache npm downloads. Release validation uses no cache. Failure screenshots and traces of browser checks are kept as run artifacts for 7 days. They contain only fixture data.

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

It also finds import cycles. Problems that existed when the check was added are recorded in [architecture-baseline.json](../scripts/architecture-baseline.json): one boundary break and five cycles. A new problem fails the check. When you remove one, run `npm run check:architecture -- --update-baseline` and commit the smaller baseline.

## End-to-end checks

The smoke test opens the compiled app's main routes with fixture data and fails on page errors or failing API calls. The accessibility check runs [axe-core](https://github.com/dequelabs/axe-core) on the same routes at desktop and phone widths and checks that the keyboard moves focus through visible controls. Serious and critical axe results that existed when the check was added are recorded in [accessibility-baseline.json](../tests/desktop/accessibility-baseline.json). A new result, or more elements with a known one, fails the check. After fixing issues, run `npm run check:a11y -- --update-baseline` and commit the smaller baseline.

These checks do not connect real mail accounts or test the Electron window itself.

## Platforms

The desktop app is built for Windows and Linux; [manual-builder.cjs](../desktop/manual-builder.cjs) has no macOS target, so CI does not build for macOS. The main CI runs on Linux with Node.js 24. The compatibility workflow builds, tests and smoke tests on Windows, and tests and builds with Node.js 22.22.2, the oldest version the README supports. The test tools (jsdom and its dependencies) need at least that version.

## Performance

The performance workflow reports the browser bundle size, how long the app server takes to start, how long each main route takes to load and how much memory it uses. It compares them with [bundle-size-baseline.json](../scripts/bundle-size-baseline.json) and [performance-baseline.json](../tests/desktop/performance-baseline.json) and adds a warning when a figure is notably worse. It does not fail a pull request, because shared runners vary. The baselines were recorded outside GitHub Actions. After a deliberate change, record new ones with `node scripts/report-bundle-size.mjs --update-baseline` and `npm run check:performance -- --update-baseline`.

## Recommended required checks

Make these required in branch protection for `main` once they have passed on a few pull requests. Each runs on every pull request, so a required check never waits forever:

- `CI / Lint, format, types and structure`
- `CI / Unit and integration tests`
- `CI / Desktop build and smoke test`
- `Security / Secrets (Gitleaks)`
- `Security / Code patterns (Semgrep)`
- `Security / Dependencies and configuration (Trivy)`
- `Security / Dependency review`
- `Security / Workflow lint (actionlint and zizmor)`
- `CodeQL / Analyze (javascript-typescript)`
- `CodeQL / Analyze (actions)`

E2E, Compatibility and Performance run only when relevant files change, so they should not be required. Look at their results on pull requests that trigger them.
