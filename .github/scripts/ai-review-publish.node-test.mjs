import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { publishVerdict as publish, renderVerdict, verifyVerdict as verify } from './ai-review-publish.mjs';

const coverage = { coverage: 'complete', reviewed_files: ['one.js', 'two.js'] };
const env = {
  REPO: 'Example/repo', PR_NUMBER: '349', HEAD_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '2', GITHUB_RUN_ATTEMPT: '1', GH_TOKEN: 'fixture',
  CLAUDE_VERDICT: JSON.stringify({ verdict: 'no_findings', summary: 'No issues found.', ...coverage }),
};
const base = 'b'.repeat(40);
const manifest = () => JSON.stringify({ head: env.HEAD_SHA, base, files: coverage.reviewed_files });
const publishVerdict = (inputs, api) => publish(inputs.CLAUDE_VERDICT, inputs, api, manifest);
const pull = { state: 'open', draft: false, base: { sha: base }, head: { sha: env.HEAD_SHA, repo: { full_name: env.REPO } } };

for (const raw of ['', 'invalid', '{}', '{"verdict":"success","summary":"Okay"}', '{"verdict":"findings","summary":"   "}']) {
  test('fails without posting an invalid verdict: ' + raw, async () => {
    await assert.rejects(publishVerdict({ ...env, CLAUDE_VERDICT: raw }, () => {
      assert.fail('Unexpected GitHub request');
    }), /verdict/);
  });
}

test('fails if Claude reports it could not review the change', async () => {
  await assert.rejects(publishVerdict({
    ...env, CLAUDE_VERDICT: '{"verdict":"unable_to_review","summary":"The change could not be read."}',
  }, () => assert.fail('Unexpected GitHub request')), /could not complete the review/);
});

for (const [label, coverageFields] of [
  ['partial coverage', { ...coverage, coverage: 'partial' }],
  ['missing coverage', {}],
  ['omitted path', { ...coverage, reviewed_files: ['one.js'] }],
  ['duplicate path', { ...coverage, reviewed_files: ['one.js', 'one.js'] }],
  ['unrecognized path', { ...coverage, reviewed_files: ['one.js', 'other.js'] }],
]) {
  test('fails before posting with ' + label, async () => {
    await assert.rejects(publishVerdict({
      ...env, CLAUDE_VERDICT: JSON.stringify({ verdict: 'no_findings', summary: 'No issues.', ...coverageFields }),
    }, () => assert.fail('Unexpected GitHub request')), /complete coverage/);
  });
}

test('fails before posting if the PR base changed', async () => {
  await assert.rejects(publishVerdict(env, async (url, { method }) => {
    assert.equal(method, 'GET');
    assert.match(url, /\/pulls\/349$/);
    return Response.json({ ...pull, base: { sha: 'c'.repeat(40) } });
  }), /reviewed commit/);
});

test('fails before posting if the PR head changed', async () => {
  await assert.rejects(publishVerdict(env, async (url, { method }) => {
    assert.match(url, /\/pulls\/349$/);
    assert.equal(method, 'GET');
    return Response.json({ ...pull, head: { ...pull.head, sha: 'b'.repeat(40) } });
  }), /reviewed commit/);
});

test('publishes the full verdict as plain text to the intended PR', async () => {
  const summary = '<img src="bad">\n@someone\n```';
  const result = await publishVerdict({
    ...env, CLAUDE_VERDICT: JSON.stringify({ verdict: 'findings', summary, ...coverage, reviewed_files: [...coverage.reviewed_files].reverse() }),
  }, async (url, { method, body: payload }) => {
    if (url.endsWith('/pulls/349')) return Response.json(pull);
    assert.match(url, /\/issues\/349\/comments$/);
    assert.equal(method, 'POST');
    const { body } = JSON.parse(payload);
    assert.ok(body.includes('**Actionable findings**'));
    assert.ok(body.includes('Coverage: 2 of 2 changed files reviewed.'));
    assert.ok(body.includes('    <img src="bad">\n    @someone\n    ```'));
    return Response.json({ id: 123, user: { login: 'claude[bot]' } }, { status: 201 });
  });
  assert.equal(result, 123);
});

for (const [label, post] of [
  ['permission denied', new Response('', { status: 403 })],
  ['wrong author', Response.json({ id: 123, user: { login: 'github-actions[bot]' } })],
]) {
  test('publication fails with ' + label, async () => {
    await assert.rejects(publishVerdict(env, async (url) => url.endsWith('/pulls/349')
      ? Response.json(pull) : post), /403|claude\[bot\]/);
  });
}

const output = JSON.parse(env.CLAUDE_VERDICT);
const verifyEnv = { ...env, CLAUDE_VERDICT: JSON.stringify({ ...output, comment_id: 123 }) };
const verified = {
  id: 123,
  user: { login: 'claude[bot]' },
  issue_url: 'https://api.github.com/repos/Example/repo/issues/349',
  body: renderVerdict(env.CLAUDE_VERDICT, env.HEAD_SHA, 'https://github.com/Example/repo/actions/runs/2/attempts/1', coverage.reviewed_files),
};
const verifyRequest = (comment, current = pull) => async (url, { method }) => {
  assert.equal(method, 'GET');
  if (url.endsWith('/pulls/349')) return Response.json(current);
  assert.match(url, /\/issues\/comments\/123$/);
  return comment;
};

test('independently verifies the exact Claude App comment using only reads', async () => {
  assert.equal(await verify(verifyEnv, verifyRequest(Response.json(verified)), manifest), 123);
});

for (const [label, comment] of [
  ['a deleted or missing comment', new Response('', { status: 404 })],
  ['a different author', Response.json({ ...verified, user: { login: 'github-actions[bot]' } })],
  ['another PR', Response.json({ ...verified, issue_url: verified.issue_url.replace('/349', '/350') })],
  ['edited text', Response.json({ ...verified, body: verified.body + '\nEdited' })],
  ['an earlier run attempt', Response.json({ ...verified, body: verified.body.replace('/attempts/1', '/attempts/2') })],
]) {
  test('verification fails with ' + label, async () => {
    await assert.rejects(verify(verifyEnv, verifyRequest(comment), manifest), /404|expected verdict/);
  });
}

test('verification fails with missing comment ID', async () => {
  await assert.rejects(verify(env, verifyRequest(Response.json(verified)), manifest), /comment ID/);
});

test('verification fails for a partial structured result even with a posted comment', async () => {
  await assert.rejects(verify({
    ...verifyEnv, CLAUDE_VERDICT: JSON.stringify({ ...output, comment_id: 123, coverage: 'partial' }),
  }, () => assert.fail('Unexpected GitHub request'), manifest), /complete coverage/);
});

test('verification fails for a stale PR even with a posted comment', async () => {
  await assert.rejects(verify(verifyEnv, verifyRequest(Response.json(verified), {
    ...pull, draft: true,
  }), manifest), /reviewed commit/);
});

test('verifier entry point exits nonzero when it cannot verify a comment', () => {
  const script = fileURLToPath(new URL('./ai-review-publish.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], {
    env: { ...process.env, GH_TOKEN: '' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing or invalid Claude verdict context/);
});

test('the Claude MCP tool advertises only verdict publication', () => {
  const script = fileURLToPath(new URL('./ai-review-verdict-tool.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [script], {
    input: [
      { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'other' } },
    ].map((message) => JSON.stringify(message)).join('\n') + '\n',
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const [init, tools, unknown] = result.stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(init.result.protocolVersion, '2025-06-18');
  assert.deepEqual(tools.result.tools.map((tool) => tool.name), ['publish_verdict']);
  assert.equal(unknown.error.code, -32602);
});

test('the pinned action can merge the verdict server with its existing inline MCP servers', () => {
  const workflow = readFileSync(new URL('../workflows/ai-review.yml', import.meta.url), 'utf8');
  const config = JSON.parse(workflow.match(/--mcp-config '([^']+)'/)?.[1] || 'null');
  const server = config?.mcpServers?.review_verdict;
  assert.equal(server?.command, 'node');
  assert.deepEqual(server.args, ['${GITHUB_WORKSPACE}/.github/scripts/ai-review-verdict-tool.mjs']);
  assert.equal(server.env.GH_TOKEN, '${GH_TOKEN}');
});
