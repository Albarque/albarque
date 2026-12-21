// Decides which AI reviewers (Claude, Codex) a pull request should get.
// Shared by every repository: identical file, per-repository rules live in
// .github/ai-review.json. See docs/ai-review.md.
//
// The pure `decide` function does the routing and is unit-tested. `main` does the
// GitHub I/O. It reads labels, files and comments through the REST API and never
// executes anything from the pull request.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const LABELS = {
  authorCodex: 'author:codex',
  authorClaude: 'author:claude',
  reviewCodex: 'review:codex',
  reviewClaude: 'review:claude',
  reviewBoth: 'review:both',
  reviewSkip: 'review:skip',
  riskHigh: 'risk:high',
};
const RELEVANT = new Set(Object.values(LABELS));
const STATUS_MARKER = '<!-- ai-review-status -->';
const DONE_RE = /<!-- ai-review-done:(claude|codex):([0-9a-f]{40}) -->/g;

export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') { i++; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
export const matchesAny = (path, globs) => globs.some((g) => globToRegExp(g).test(path));

// Manual workflow runs either follow the labels or request Claude explicitly.
export function parseCommand(value) {
  const who = String(value || '').trim().toLowerCase();
  if (who !== 'auto' && who !== 'claude') return null;
  return { reviewers: who === 'auto' ? [] : ['claude'] };
}

export function readMarkers(body) {
  return [...(body || '').matchAll(DONE_RE)].map((m) => `${m[1]}:${m[2]}`);
}

/**
 * @param {object} i
 * @param {string[]} i.labels         current label names
 * @param {string[]} i.files          changed file paths
 * @param {{trivial:string[],highRisk:string[]}} i.config
 * @param {string[]} i.done           "reviewer:sha" pairs already requested
 * @param {string}   i.headSha
 * @param {{reviewers:string[]}|null} i.command  manual run request, if any
 */
export function decide({ labels, files, config, done = [], headSha, command = null }) {
  const L = new Set(labels);
  const conflicts = [];
  const warnings = [];
  const reasons = [];
  const result = (reviewers, extra = {}) => ({ reviewers, conflicts, warnings, reasons, ...extra });

  const authors = [LABELS.authorCodex, LABELS.authorClaude].filter((l) => L.has(l));
  const asked = [LABELS.reviewClaude, LABELS.reviewCodex, LABELS.reviewBoth].filter((l) => L.has(l));
  if (authors.length === 2) conflicts.push('`author:codex` and `author:claude` are both set; a PR has one author.');
  if (L.has(LABELS.reviewSkip) && asked.length) conflicts.push(`\`review:skip\` conflicts with \`${asked.join('`, `')}\`.`);
  if (L.has(LABELS.reviewSkip) && L.has(LABELS.riskHigh)) conflicts.push('`review:skip` conflicts with `risk:high`.');

  const manual = command && command.reviewers.length ? command.reviewers : null;
  if (conflicts.length && !manual) {
    reasons.push('Label conflict: no review was started. Fix the labels; the next label change re-runs routing.');
    return result([], { status: 'conflict' });
  }

  const pathRisk = files.filter((f) => matchesAny(f, config.highRisk));
  const risk = L.has(LABELS.riskHigh) || pathRisk.length > 0;
  const trivial = files.every((f) => matchesAny(f, config.trivial));

  let want = [];
  let status = 'run';
  if (manual) {
    want = manual;
    reasons.push(`Requested by a manual run: ${manual.join(' and ')}.${conflicts.length ? ' Label conflicts were ignored for this request.' : ''}`);
  } else if (L.has(LABELS.reviewSkip)) {
    status = 'skip';
    reasons.push('`review:skip` is set.');
  } else if (asked.length) {
    want = L.has(LABELS.reviewBoth) ? ['claude', 'codex'] : [
      ...(L.has(LABELS.reviewClaude) ? ['claude'] : []),
      ...(L.has(LABELS.reviewCodex) ? ['codex'] : []),
    ];
    reasons.push(`Explicit label: ${asked.map((l) => `\`${l}\``).join(', ')}.`);
    if (risk && want.length < 2) warnings.push('High-risk change, but the explicit label requests only one reviewer. Add `review:both` if you want both.');
  } else if (risk) {
    want = ['claude', 'codex'];
    reasons.push(L.has(LABELS.riskHigh) ? '`risk:high` is set: both reviewers.' : `High-risk paths changed (${pathRisk.slice(0, 3).map((f) => `\`${f}\``).join(', ')}${pathRisk.length > 3 ? ', ...' : ''}): both reviewers.`);
  } else if (trivial && !command) {
    status = 'skip';
    reasons.push('Documentation-only or otherwise trivial change: AI review skipped. Add a `review:*` label to override.');
  } else if (authors.length === 1) {
    want = [authors[0] === LABELS.authorCodex ? 'claude' : 'codex'];
    reasons.push(`\`${authors[0]}\`: reviewed by ${want[0] === 'claude' ? 'Claude' : 'Codex'}.`);
  } else if (command) {
    // A manual `auto` run with no reviewer: use the author label, else ask.
    status = 'skip';
    reasons.push('No `author:*` or `review:*` label, so there is nothing to route. Add one, or start a manual run (see `docs/ai-review.md`).');
  } else {
    status = 'unlabeled';
    reasons.push('No `author:*` or `review:*` label, so no reviewer was chosen. Add `author:codex` or `author:claude` (or a `review:*` label).');
  }

  if (L.has(LABELS.authorClaude) && want.includes('claude') && !manual) warnings.push('Claude is reviewing a `author:claude` PR (explicit label).');
  if (L.has(LABELS.authorCodex) && want.includes('codex') && !manual) warnings.push('Codex is reviewing an `author:codex` PR (explicit label).');

  const fresh = [];
  const dupes = [];
  for (const r of want) {
    if (!command && done.includes(`${r}:${headSha}`)) dupes.push(r);
    else fresh.push(r);
  }
  if (dupes.length) reasons.push(`Already requested for this commit: ${dupes.join(', ')}. Start a manual run to repeat.`);
  if (!fresh.length && want.length) status = 'duplicate';
  return result(fresh, { status, risk, trivial });
}

export function decideClaude(input) {
  const decision = decide(input);
  return {
    ...decision,
    reviewers: decision.reviewers.filter((reviewer) => reviewer === 'claude'),
    directCodexRequest: decision.reviewers.includes('codex'),
  };
}

export function renderStatus({ headSha, decision, previous = [] }) {
  const names = { claude: 'Claude', codex: 'Codex' };
  const lines = [
    STATUS_MARKER,
    `**AI review routing** for \`${headSha.slice(0, 7)}\``,
    '',
    decision.reviewers.length
      ? `Requested: ${decision.reviewers.map((r) => names[r]).join(' and ')}.`
      : 'Requested: none.',
    '',
    ...(decision.directCodexRequest ? ['- The author or a maintainer can request the Codex review directly.'] : []),
    ...decision.reasons.map((r) => `- ${r}`),
    ...decision.conflicts.map((r) => `- **Conflict:** ${r}`),
    ...decision.warnings.map((r) => `- Note: ${r}`),
    '',
    'Labels and commands are described in `docs/ai-review.md`. Pushes do not start a new review; ask for one with a manual run.',
  ];
  const markers = [...new Set([...previous, ...decision.reviewers.map((r) => `${r}:${headSha}`)])].slice(-20);
  return [...lines, ...markers.map((m) => `<!-- ai-review-done:${m} -->`)].join('\n');
}

// ---------------------------------------------------------------------------

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}
async function pages(path) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const rows = await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    out.push(...rows);
    if (rows.length < 100) break;
  }
  return out;
}
function output(k, v) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
  else console.log(`${k}=${v}`);
}

export async function main(env = process.env) {
  const repo = env.REPO;
  const pr = Number(env.PR_NUMBER);
  const config = JSON.parse(readFileSync(env.AI_REVIEW_CONFIG || '.github/ai-review.json', 'utf8'));
  const none = (why) => { console.log(`No action: ${why}`); output('claude', 'false'); output('pr_number', pr); };

  if (!env.GH_TOKEN) throw new Error('GH_TOKEN is required');
  const pull = await api(`/repos/${repo}/pulls/${pr}`);
  if (pull.state !== 'open') return none('pull request is not open');
  if (pull.draft) return none('draft pull request');
  if (pull.head.repo?.full_name !== repo) return none('fork pull request (never reviewed automatically)');

  let command = null;
  if (env.EVENT_NAME === 'workflow_dispatch') {
    // Only people with write access can start a manual run.
    command = parseCommand(env.REVIEWERS || 'auto');
    if (!command) return none(`unknown reviewer choice "${env.REVIEWERS}"`);
  } else if (env.EVENT_ACTION === 'labeled' && !RELEVANT.has(env.LABEL_NAME)) {
    return none(`label "${env.LABEL_NAME}" does not affect review routing`);
  }

  const headSha = pull.head.sha;
  const [files, comments] = await Promise.all([
    pages(`/repos/${repo}/pulls/${pr}/files`),
    pages(`/repos/${repo}/issues/${pr}/comments`),
  ]);
  const sticky = comments.find((c) => c.user?.login === 'github-actions[bot]' && c.body?.startsWith(STATUS_MARKER));
  const done = readMarkers(sticky?.body).filter((marker) => marker.startsWith('claude:'));
  const decision = decideClaude({
    labels: pull.labels.map((l) => l.name),
    files: files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)),
    config,
    done,
    headSha,
    command,
  });
  console.log(JSON.stringify(decision, null, 2));

  const quiet = decision.status === 'unlabeled' && (pull.user.type === 'Bot' || env.EVENT_ACTION === 'opened' && /\[bot\]$/.test(pull.user.login));
  if (env.AI_REVIEW_DRY_RUN !== '1') {
    if (!quiet && decision.status !== 'duplicate') {
      const body = renderStatus({ headSha, decision, previous: done });
      if (sticky) await api(`/repos/${repo}/issues/comments/${sticky.id}`, { method: 'PATCH', body: { body } });
      else await api(`/repos/${repo}/issues/${pr}/comments`, { method: 'POST', body: { body } });
    }
  }
  output('claude', String(decision.reviewers.includes('claude')));
  output('head_sha', headSha);
  output('base_sha', pull.base.sha);
  output('pr_number', pr);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
