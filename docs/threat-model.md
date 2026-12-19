# Albarque Open threat model

This document covers the standalone Albarque Open source build and the shared desktop controls it implements. The [official Albarque desktop app](https://github.com/Albarque/albarque/releases/latest) adds bundled Alba features and uses a separate release and update process. Report security issues for either edition through the [public security policy](../SECURITY.md).

The desktop shell, embedded server and local workspace run under one operating system account. The profile may contain mail, calendar entries, personal notes, files and provider credentials. Keep it private and separate from other installations. A process with the same user's privileges can access local resources.

## Boundaries and controls

- The shell runs the embedded server on loopback with a per-launch secret. The desktop session adds the secret only for the app origin. Preserve request checks and the limited browser callbacks for account setup in [app-server.mjs](../desktop/app-server.mjs) and [main.mjs](../desktop/main.mjs).
- The renderer runs with sandboxing and context isolation and without Node integration. The [preload bridge](../desktop/preload.cjs) exposes specific desktop operations. Privileged handlers check the app origin, and navigation checks keep external pages out of the app window. The app session limits permission requests to notifications, sanitized clipboard writes and audio-only microphone requests from the app. See [main.mjs](../desktop/main.mjs).
- Provider account connections and mail delivery cross the machine boundary. Configure registrations locally. Sending a message discloses its contents to recipients and mail providers. Treat remote messages, documents and embedded content as untrusted.
- The authenticated Google Calendar detail response includes provider invitation identifiers from the current owner’s connected calendar. Today uses them with the event start time to distinguish invitations. A duplicate match controls proposal visibility and does not authorize a calendar write.
- The local database contains user data. The writer reservation protects against concurrent opens during migration. Electron's OS-backed protection wraps the profile credential key where available. The app warns before continuing with weak storage and offers a temporary session. Backups and exports can also contain private data. A separate default profile reduces accidental reuse across installations. See [main.mjs](../desktop/main.mjs) and [keys.mjs](../desktop/keys.mjs).
- Manual project linking reads selected sources in the owner's scope and submits their versions when saving. Reject missing or changed sources. Extension previews recheck the active installation, lock, permission revision and entry visibility.
- The source build excludes assistant inference and automatic discovery. The background drain handles mail sync and queued sends. Stored compatibility fields and UI labels do not enable a model. Reassess external data flows, consent and revocation before introducing any background reader.
- AI pull request review ([policy](ai-review.md)) routes a review to Claude or Codex by label. This repository is public and uses only GitHub-hosted runners, so pull request code never reaches the owner's computer. The routing script and rules load from the base branch, never from the pull request. The Claude job holds `CLAUDE_CODE_OAUTH_TOKEN`, so it runs only for same-repository, non-draft pull requests; forks, drafts and `pull_request_target` are never used. It checks out the base branch for its settings and hooks, reads the pull request's files from a separate folder without running them, and may only read, post comments and run `gh pr view`, `gh pr diff` and `gh pr comment`. Codex is requested by an `@codex review` comment and holds no credential here. Pull request text can still try to steer a reviewer (prompt injection); a reviewer cannot approve, merge or push, so the result is a misleading comment, not a changed branch. Follow-up reviews are manual `workflow_dispatch` runs, which need write access; the workflow has no comment trigger, so comment text cannot start it. Residual risk: a collaborator with write access can still change workflows. Whether Codex reacts to a comment written by `github-actions[bot]` is unverified, and review comments are advisory, not a merge gate.

## Build and supply chain

- Pull requests, including those from forks, run CI without repository secrets and with read-only tokens. No workflow uses `pull_request_target` or runs pull request code with write access. Only a job that never checks out code may write to code scanning. See [CI](ci.md).
- Actions are pinned to commit SHAs and scanner images to digests. Gitleaks, Semgrep, Trivy, CodeQL, dependency review and workflow linting run on pull requests and on `main`. Dependency review blocks new dependencies with high or critical vulnerabilities or licenses incompatible with AGPL-3.0-only. See [security scanning](security-scanning.md).
- The Claude Code workflow runs on comments from people with write access and keeps read-only checkout credentials. It is the one workflow that reads a repository secret.
- Release validation runs only when the owner starts it, publishes nothing and uses no build cache. It produces checksums and SBOMs, and records build provenance only when the owner asks. The source preview still has no signed distribution channel.
- Migrations are append-only. CI rejects changes to applied migrations and unmarked destructive steps, and tests upgrades from each release checkpoint.

## Residual risk

A compromised host, malicious dependency or lost backup can expose the workspace. The source preview has no signed distribution channel. Review dependencies and use synthetic accounts and a fresh profile for evaluation. Browser tests exercise a subset of local workflows and do not verify remote providers or a packaged desktop installation.

The unpacked manual build has its own application identity. Its builder disables publishing and excludes local OAuth registrations and generated provider configuration. CI checks that the packaged application does not include an update feed. Only use trusted checkouts and dependencies when packaging the app.

## Local follow-up storage

The optional desktop assistant uses alba_information_policy, alba_follow_ups and alba_activity. These tables are owner-scoped, have row-level security enabled and grant no direct access to signed-in or anonymous clients. No permission or schedule is seeded. Follow-ups contain timing, state and opaque identifiers. Policy can contain user-supplied checklist items. Treat database backups as private. Restoring an older backup can restore older permissions, so review access before resuming background work.
