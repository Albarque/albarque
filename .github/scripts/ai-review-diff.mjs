import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const shaPattern = /^[0-9a-f]{40}$/;
const maxDiffBytes = 16 * 1024 * 1024;

export function prepareDiff({ repo, base, head, temp }) {
  if (!shaPattern.test(base || '') || !shaPattern.test(head || '')) {
    throw new Error('Invalid base or head commit for Claude review.');
  }
  const git = (...args) => execFileSync('git', ['--no-pager', '-C', repo, ...args], {
    maxBuffer: maxDiffBytes, stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (git('rev-parse', 'HEAD').toString().trim() !== head) {
    throw new Error('The PR checkout does not match the requested review head.');
  }
  const mergeBase = git('merge-base', base, head).toString().trim();
  if (!shaPattern.test(mergeBase)) throw new Error('Cannot determine the PR merge base.');

  const diffArgs = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames'];
  const files = git(...diffArgs, '--name-only', '-z', mergeBase, head, '--')
    .toString('utf8').split('\0').filter(Boolean);
  if (!files.length) throw new Error('The selected PR diff contains no changed files.');
  const patch = git(...diffArgs, '--full-index', mergeBase, head, '--');
  if (!patch.length) throw new Error('Git returned no patch for the changed files.');

  const directory = mkdtempSync(join(temp, 'claude-pr-diff-'));
  const manifest = join(directory, 'manifest.json');
  const diff = join(directory, 'pull-request.diff');
  writeFileSync(manifest, JSON.stringify({ base, head, mergeBase, files }, null, 2) + '\n');
  writeFileSync(diff, patch);
  return { manifest, diff };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { BASE_SHA, HEAD_SHA, RUNNER_TEMP, GITHUB_OUTPUT } = process.env;
  try {
    const { manifest, diff } = prepareDiff({ repo: 'pr-head', base: BASE_SHA, head: HEAD_SHA, temp: RUNNER_TEMP });
    appendFileSync(GITHUB_OUTPUT, 'manifest=' + manifest + '\ndiff=' + diff + '\n');
  } catch (error) {
    // Git stderr may contain paths or contents supplied by the PR.
    console.error(error.code === 'ENOBUFS' ? 'The PR diff exceeds the review size limit.' :
      error.stderr !== undefined ? 'Git could not prepare the full PR diff.' : error.message);
    process.exitCode = 1;
  }
}
