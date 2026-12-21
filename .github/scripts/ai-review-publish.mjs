import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const conclusions = {
  no_findings: 'No actionable findings',
  findings: 'Actionable findings',
};

export function renderVerdict(raw, sha, runUrl, files) {
  let result;
  try {
    result = JSON.parse(raw || '');
  } catch {
    throw new Error('Claude did not return a valid structured verdict.');
  }
  if (result?.verdict === 'unable_to_review') {
    throw new Error('Claude could not complete the review.');
  }
  const summary = typeof result?.summary === 'string' ? result.summary.trim() : '';
  if (!Object.hasOwn(conclusions, result?.verdict) || !summary || summary.length > 12000) {
    throw new Error('Claude returned an incomplete or invalid verdict.');
  }
  const reviewed = result.reviewed_files;
  if (result.coverage !== 'complete' || !Array.isArray(reviewed) || reviewed.length !== files.length
      || new Set(reviewed).size !== files.length || files.some((file) => !reviewed.includes(file))) {
    throw new Error('Claude did not verify complete coverage of the PR diff.');
  }
  // Treat model text as plain text. Indenting every line prevents Markdown, mentions
  // and HTML supplied by the model from becoming active content.
  const plainText = summary.split(/\r\n|\r|\n/).map((line) => '    ' + line).join('\n');
  return [
    'AI review (Claude) of ' + sha,
    '',
    '**' + conclusions[result.verdict] + '**',
    'Coverage: ' + files.length + ' of ' + files.length + ' changed files reviewed.',
    '',
    plainText,
    '',
    '[Workflow run](' + runUrl + ')',
  ].join('\n');
}

async function reviewContext(env, raw, request, readManifest) {
  const { REPO, PR_NUMBER, HEAD_SHA, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT, GH_TOKEN, REVIEW_MANIFEST } = env;
  if (!/^[\w.-]+\/[\w.-]+$/.test(REPO || '') || !/^[1-9]\d*$/.test(PR_NUMBER || '')
      || !/^[a-f0-9]{40}$/.test(HEAD_SHA || '') || !/^[1-9]\d*$/.test(GITHUB_RUN_ID || '')
      || !/^[1-9]\d*$/.test(GITHUB_RUN_ATTEMPT || '') || !GH_TOKEN) {
    throw new Error('Missing or invalid Claude verdict context.');
  }
  const manifest = JSON.parse(readManifest(REVIEW_MANIFEST, 'utf8'));
  const files = manifest?.files;
  if (manifest?.head !== HEAD_SHA || !/^[a-f0-9]{40}$/.test(manifest?.base || '')
      || !Array.isArray(files) || !files.length || new Set(files).size !== files.length
      || files.some((file) => typeof file !== 'string' || !file)) {
    throw new Error('The review manifest is missing or does not match the requested commit.');
  }
  const runUrl = 'https://github.com/' + REPO + '/actions/runs/' + GITHUB_RUN_ID + '/attempts/' + GITHUB_RUN_ATTEMPT;
  const body = renderVerdict(raw, HEAD_SHA, runUrl, files);
  const repoUrl = 'https://api.github.com/repos/' + REPO;
  async function api(path, method = 'GET', payload) {
    const response = await request(repoUrl + path, {
      method,
      headers: {
        authorization: 'Bearer ' + GH_TOKEN,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2022-11-28',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(method + ' ' + path + ' failed with HTTP ' + response.status);
    return response.json();
  }
  const pull = await api('/pulls/' + PR_NUMBER);
  if (pull.state !== 'open' || pull.draft || pull.head?.repo?.full_name !== REPO
      || pull.head?.sha !== HEAD_SHA || pull.base?.sha !== manifest.base) {
    throw new Error('The PR is no longer eligible at the reviewed commit.');
  }
  return { api, body, issuePath: '/issues/' + PR_NUMBER, repoUrl };
}

export async function publishVerdict(raw, env = process.env, request = fetch, readManifest = readFileSync) {
  const { api, body, issuePath } = await reviewContext(env, raw, request, readManifest);
  const posted = await api(issuePath + '/comments', 'POST', { body });
  if (!Number.isSafeInteger(posted.id) || posted.id <= 0 || posted.user?.login !== 'claude[bot]') {
    throw new Error('GitHub did not return a verdict comment from claude[bot].');
  }
  return posted.id;
}

export async function verifyVerdict(env = process.env, request = fetch, readManifest = readFileSync) {
  const raw = env.CLAUDE_VERDICT;
  // Validate the coverage and verdict even when no valid comment ID was returned.
  const { api, body, issuePath, repoUrl } = await reviewContext(env, raw, request, readManifest);
  const id = JSON.parse(raw).comment_id;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new Error('Claude did not return a valid verdict comment ID.');
  }
  const verified = await api('/issues/comments/' + id);
  if (verified.id !== id || verified.body !== body || verified.user?.login !== 'claude[bot]'
      || verified.issue_url !== repoUrl + issuePath) {
    throw new Error('GitHub did not return the expected verdict from claude[bot] on this PR and run attempt.');
  }
  return id;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  verifyVerdict().then((id) => console.log('Verified claude[bot] verdict comment #' + id)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
