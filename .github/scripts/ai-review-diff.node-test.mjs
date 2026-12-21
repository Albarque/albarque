import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { prepareDiff } from './ai-review-diff.mjs';

test('prepares the full merge-base patch and manifest without including base-only changes', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'ai-review-test-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', temp, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'main');
  git('config', 'user.name', 'Review fixture');
  git('config', 'user.email', 'review@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(temp, 'original.txt'), 'original\n');
  git('add', '.');
  git('commit', '-m', 'original');
  const mergeBase = git('rev-parse', 'HEAD');
  git('switch', '-c', 'feature');
  writeFileSync(join(temp, 'original.txt'), 'revised\n');
  writeFileSync(join(temp, 'file with spaces.txt'), 'new file\n');
  git('add', '.');
  git('commit', '-m', 'feature');
  const head = git('rev-parse', 'HEAD');
  git('switch', 'main');
  writeFileSync(join(temp, 'base-only.txt'), 'changes on main\n');
  git('add', '.');
  git('commit', '-m', 'base change');
  const base = git('rev-parse', 'HEAD');
  assert.throws(() => prepareDiff({ repo: temp, base, head, temp }), /checkout does not match/);
  git('switch', 'feature');

  const { manifest, diff } = prepareDiff({ repo: temp, base, head, temp });
  assert.deepEqual(JSON.parse(readFileSync(manifest, 'utf8')), {
    base, head, mergeBase, files: ['file with spaces.txt', 'original.txt'],
  });
  const patch = readFileSync(diff, 'utf8');
  assert.match(patch, /-original\n\+revised/);
  assert.match(patch, /\+new file\n/);
  assert.doesNotMatch(patch, /base-only/);
});
