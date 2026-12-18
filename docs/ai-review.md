# AI review

Pull requests get one cross-review from the other coding agent, chosen by labels. The policy, labels and commands are identical in every Albarque and Schophia repository (app, engine, websites); only the high-risk paths and runner differ, listed under [this repository](#this-repository).

## Labels

| Label | Meaning |
| --- | --- |
| `author:codex` / `author:claude` | Which agent wrote the PR. Set it when opening the PR. |
| `review:claude` / `review:codex` | Ask for exactly that reviewer. |
| `review:both` | Ask for both reviewers. |
| `review:skip` | No AI review. |
| `risk:high` | Treat as high risk: both reviewers. |

## Routing

First match wins.

1. **Conflict** (`author:codex` with `author:claude`; `review:skip` with a `review:*` reviewer label or `risk:high`): nothing runs and the status comment names the conflict. Fix the labels. Removing a label does not retrigger routing: re-add the label or start a manual run.
2. `review:skip`: no review.
3. Explicit `review:claude`, `review:codex` or `review:both`: those reviewers. If the PR is high risk and only one was asked for, the status comment says so but still obeys the label.
4. `risk:high`, or a changed path matching `highRisk` in `.github/ai-review.json`: both reviewers.
5. Every changed file matches `trivial` (documentation and similar): skipped.
6. `author:codex`: Claude reviews. `author:claude`: Codex reviews.
7. No label at all: nothing runs. A status comment asks for one (not for bot PRs such as Dependabot).

## When it runs

The workflow `.github/workflows/ai-review.yml` runs routing when a non-draft, same-repository PR is **opened**, **reopened**, marked **ready for review**, or when an `author:*`, `review:*` or `risk:high` label is **added**. Any other label is ignored by the gate before a runner starts.

- **Drafts are never reviewed.** Mark the PR ready, or add a label after that, to start routing.
- **Pushes do not start reviews.** A push (or converting to draft) only cancels an in-progress Claude review of the older commit.
- **No duplicate reviews of a commit.** The status comment records each `reviewer:commit` it requested. Adding `risk:high` later only starts the reviewer that has not yet run.
- **Forks are never reviewed**, and the review workflow never runs fork code.
- Routing runs one at a time per PR, so several labels applied together produce one decision.

## Follow-up reviews and manual override

Anyone with write access can start a manual run for a non-draft, same-repository PR, from the Actions tab (**AI review**, **Run workflow**) or with the CLI:

```sh
gh workflow run ai-review.yml -f pr_number=123 -f reviewers=claude
```

| `reviewers` | Effect |
| --- | --- |
| `auto` | Route again from the labels (ignores the documentation-only skip). |
| `claude`, `codex`, `both` | Run exactly those reviewers on the current commit, whatever the labels say. |

A manual run is an explicit request, so it is not de-duplicated. It is a `workflow_dispatch` run, not a comment command, so people without write access cannot start it and the workflow never reacts to comment text.

Other overrides:

- **Stop one PR:** add `review:skip`.
- **Stop everything in this repository:** set the repository variable `AI_REVIEW_ENABLED` to `false` (Settings, Secrets and variables, Actions, Variables). Delete it or set another value to resume.
- **Review a fork PR or a draft:** not supported by design. Review it locally, or request a review yourself (`@codex review` in a comment, or `@claude` through `claude.yml` where it exists) after you have read the change.
- **Reviewer stuck or failed:** start a manual run with `reviewers=claude` (or `codex`).

## How each reviewer is started

Neither native integration can be triggered by a label, so the workflow bridges them without paid API use.

| Reviewer | Native label trigger? | What the workflow does | Authentication |
| --- | --- | --- | --- |
| Claude | No. The Claude GitHub app and `claude-code-action` react to comments, PR events and (Team/Enterprise) managed Code Review settings, not labels. | A `claude` job runs `anthropics/claude-code-action` (pinned) with a fixed review prompt on the repository's runner. | Repository secret `CLAUDE_CODE_OAUTH_TOKEN` (from `claude setup-token`, a Claude subscription, not an API key), the Claude GitHub app installed on the repository, and `id-token: write` for the action. |
| Codex | No. The Codex GitHub integration reviews on `@codex review` comments or on its own "Automatic reviews" setting. | The routing step posts the comment `@codex review` on the PR. | The Codex GitHub integration installed for the repository on the owner's ChatGPT plan. The workflow holds no OpenAI credential. |

Sources: [Codex code review in GitHub](https://developers.openai.com/codex/integrations/github), [Claude Code GitHub Actions](https://code.claude.com/docs/en/github-actions).

**One-time setup, owner only:**

1. Confirm the `CLAUDE_CODE_OAUTH_TOKEN` secret and the Claude GitHub app exist for this repository.
2. In Codex settings, install the integration for this repository and **turn off "Automatic reviews"** for it. Otherwise Codex also reviews PRs that routing meant to skip, and spends allowance on its own authors' PRs. Also leave any managed Claude Code Review on manual.
3. Create the labels (done by a maintainer; see the label list above).
4. Open a first PR with `author:claude` after this change is on the default branch and check that Codex reacts to the comment.

**Unverified:** Codex documents `@codex review` for comments written by people. The comment here is written by `github-actions[bot]`. If Codex ignores bot comments, Codex reviews never start from labels. Comment `@codex review` yourself, or post the comment by hand, until the integration is confirmed. The alternative that does work without a person, `openai/codex-action`, needs an OpenAI API key (paid per use), so it is deliberately not used. Do not add it without approval.

## Cost

- **Paid API use: none.** No `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` is used.
- **Claude:** each review spends Claude subscription allowance, capped at 40 turns and 25 minutes. A typical PR gets one review, or two for high-risk PRs together with Codex. Skipped documentation PRs and drafts cost nothing.
- **Codex:** each review spends ChatGPT plan Codex allowance.
- **GitHub Actions:** routing is a few seconds of Node. Private repositories use the runner this repository's CI already uses (see below), so no GitHub minutes. The public repository uses GitHub-hosted runners, which are free for public repositories. A push costs one cancel job of a few seconds.

## Safety

- Permissions are minimal per job: routing has `contents: read` and `pull-requests: write` (status comment and the Codex request); Claude has the same plus `id-token: write` and `actions: read`; the cancel job has none.
- Reviewers report. The Claude job may only read files, run `gh pr view|diff|comment` and post inline comments. It cannot approve, request changes, merge, push or edit. The Codex review is a standard comment review.
- PR content is untrusted. The routing script and rules are read from the base branch, never from the PR. Claude runs in the base checkout (its `.claude/` settings and hooks come from there); the PR's files sit in `pr-head/`, are only read and never executed. The prompt tells Claude to treat all PR text as data. The status comment contains no PR text and no mention of `claude` or `codex` that could start another bot.
- The OAuth token is only given to same-repository PRs: fork PRs are skipped before any runner starts, and the workflow never uses `pull_request_target`.
- The workflow has no comment trigger, so comment text cannot start a run. Manual runs need write access. Only the status comment written by `github-actions[bot]` is trusted for de-duplication.

## Limitations

- A first change to the workflow files cannot be tested by its own PR: the Claude action refuses a workflow that differs from the default branch, and routing reads the script from the base branch (until it is merged, the routing job ends with a notice and does nothing). Test on the next PR after merging.
- De-duplication records a request, not a completed review. If a review fails, repeat it with a manual run.
- The label gate cannot see a label that was removed and re-added to force a rerun. Use a manual run.
- Path-based high-risk detection is a list of globs, so new sensitive directories need an entry in `.github/ai-review.json`.
- Only one decision comment is kept (edited in place); earlier reasons are replaced.

## Testing the router

```sh
node --test .github/scripts/ai-review-route.node-test.mjs
```

A dry run needs a token and prints the decision without posting:

```sh
AI_REVIEW_DRY_RUN=1 GH_TOKEN=... REPO=owner/name PR_NUMBER=1 EVENT_NAME=pull_request EVENT_ACTION=opened node .github/scripts/ai-review-route.mjs
```

## This repository

**Public repository (the only one).** Visibility: public. Runner: GitHub-hosted `ubuntu-latest` only (free for public repositories). It never uses the personal self-hosted runners, which would run code from pull requests on the owner's machine. Fork PRs are never reviewed automatically.

**High-risk paths** (`.github/ai-review.json`): workflows and dependency manifests, `next.config.mjs`, middleware, API routes, anything named for auth, OAuth, credentials, secrets or crypto, database migrations (`db/`), the Electron desktop shell (`desktop/`: main process, preload, keys, updates, data deletion), local packages, release scripts, `SECURITY.md` and the threat model.

**Trivial paths:** Markdown, `docs/` and third-party notices, unless a high-risk path also changed.

**Deviation from the private repositories:** the runner (above). Because the repository is public, review the status comment and the Claude comments for anything that should not be public before relying on them.
