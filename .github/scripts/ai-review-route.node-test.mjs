import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, globToRegExp, matchesAny, parseCommand, readMarkers, renderStatus } from './ai-review-route.mjs';

const config = { trivial: ['**/*.md', 'docs/**', 'LICENSE'], highRisk: ['.github/**', 'wrangler.jsonc', 'src/auth/**'] };
const sha = 'a'.repeat(40);
const run = (o) => decide({ labels: [], files: ['src/app.js'], config, headSha: sha, ...o });

test('glob matching', () => {
  assert.ok(globToRegExp('**/*.md').test('README.md'));
  assert.ok(globToRegExp('**/*.md').test('a/b/c.md'));
  assert.ok(!globToRegExp('*.md').test('a/b.md'));
  assert.ok(matchesAny('docs/x/y.png', config.trivial));
  assert.ok(!matchesAny('srcdocs/x', ['docs/**']));
  assert.ok(matchesAny('.github/workflows/a.yml', config.highRisk));
});

test('author routing is cross-review', () => {
  assert.deepEqual(run({ labels: ['author:codex'] }).reviewers, ['claude']);
  assert.deepEqual(run({ labels: ['author:claude'] }).reviewers, ['codex']);
});

test('no author label: nothing chosen', () => {
  const d = run({});
  assert.deepEqual(d.reviewers, []);
  assert.equal(d.status, 'unlabeled');
});

test('high risk gets both, by label or by path', () => {
  assert.deepEqual(run({ labels: ['author:codex', 'risk:high'] }).reviewers, ['claude', 'codex']);
  assert.deepEqual(run({ labels: ['author:codex'], files: ['wrangler.jsonc'] }).reviewers, ['claude', 'codex']);
});

test('docs-only skips, unless explicitly labelled', () => {
  const d = run({ labels: ['author:codex'], files: ['README.md', 'docs/a.png'] });
  assert.deepEqual(d.reviewers, []);
  assert.equal(d.status, 'skip');
  assert.deepEqual(run({ labels: ['author:codex', 'review:claude'], files: ['README.md'] }).reviewers, ['claude']);
});

test('explicit labels control selection', () => {
  assert.deepEqual(run({ labels: ['author:codex', 'review:codex'] }).reviewers, ['codex']);
  assert.deepEqual(run({ labels: ['review:both'] }).reviewers, ['claude', 'codex']);
  assert.deepEqual(run({ labels: ['review:claude', 'review:codex'] }).reviewers, ['claude', 'codex']);
  const d = run({ labels: ['review:claude', 'risk:high'] });
  assert.deepEqual(d.reviewers, ['claude']);
  assert.equal(d.warnings.length, 1);
});

test('review:skip wins over author routing', () => {
  assert.deepEqual(run({ labels: ['author:codex', 'review:skip'] }).reviewers, []);
});

test('conflicts are reported and block automatic review', () => {
  for (const labels of [['author:codex', 'author:claude'], ['review:skip', 'review:both'], ['review:skip', 'risk:high']]) {
    const d = run({ labels });
    assert.equal(d.status, 'conflict');
    assert.deepEqual(d.reviewers, []);
    assert.ok(d.conflicts.length >= 1);
  }
});

test('same commit is not reviewed twice, a new commit is', () => {
  const labels = ['author:codex'];
  const d = run({ labels, done: [`claude:${sha}`] });
  assert.deepEqual(d.reviewers, []);
  assert.equal(d.status, 'duplicate');
  assert.deepEqual(run({ labels, done: [`claude:${'b'.repeat(40)}`] }).reviewers, ['claude']);
});

test('a later risk label only adds the missing reviewer', () => {
  const d = run({ labels: ['author:codex', 'risk:high'], done: [`claude:${sha}`] });
  assert.deepEqual(d.reviewers, ['codex']);
});

test('comment command repeats a review and overrides labels', () => {
  assert.deepEqual(parseCommand('/ai-review codex\nthanks').reviewers, ['codex']);
  assert.deepEqual(parseCommand('/ai-review both').reviewers, ['claude', 'codex']);
  assert.deepEqual(parseCommand('/ai-review').reviewers, []);
  assert.equal(parseCommand('please /ai-review claude'), null);
  assert.equal(parseCommand('/ai-reviewer'), null);
  const d = run({ labels: ['review:skip'], done: [`claude:${sha}`], command: parseCommand('/ai-review claude') });
  assert.deepEqual(d.reviewers, ['claude']);
  const auto = run({ labels: ['author:codex'], files: ['README.md'], done: [`claude:${sha}`], command: parseCommand('/ai-review') });
  assert.deepEqual(auto.reviewers, ['claude']);
});

test('markers round trip and never contain a mention', () => {
  const body = renderStatus({ headSha: sha, decision: run({ labels: ['author:codex'] }), previous: [`codex:${'c'.repeat(40)}`] });
  assert.deepEqual(readMarkers(body), [`codex:${'c'.repeat(40)}`, `claude:${sha}`]);
  assert.ok(!/@claude|@codex/i.test(body));
});
