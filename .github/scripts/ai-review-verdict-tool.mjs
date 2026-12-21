import { createInterface } from 'node:readline';
import { publishVerdict } from './ai-review-publish.mjs';

const tool = {
  name: 'publish_verdict',
  description: 'Publish a complete verdict on the assigned PR as Claude and return its GitHub comment ID.',
  inputSchema: {
    type: 'object',
    properties: {
      verdict: { enum: ['no_findings', 'findings'] },
      summary: { type: 'string', minLength: 1, maxLength: 12000 },
      coverage: { const: 'complete' },
      reviewed_files: { type: 'array', items: { type: 'string' } },
    },
    required: ['verdict', 'summary', 'coverage', 'reviewed_files'],
    additionalProperties: false,
  },
};

let posted;
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' },
    }) + '\n');
    continue;
  }
  if (message?.id === undefined) continue;

  const response = { jsonrpc: '2.0', id: message.id };
  switch (message.method) {
    case 'initialize':
      response.result = {
        protocolVersion: message.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'claude-review-verdict', version: '1.0.0' },
      };
      break;
    case 'ping':
      response.result = {};
      break;
    case 'tools/list':
      response.result = { tools: [tool] };
      break;
    case 'tools/call': {
      if (message.params?.name !== tool.name) {
        response.error = { code: -32602, message: 'Unknown tool' };
        break;
      }
      try {
        const raw = JSON.stringify(message.params.arguments);
        if (posted && posted.raw !== raw) throw new Error('A verdict was already published for this run.');
        posted ??= { raw, id: await publishVerdict(raw) };
        response.result = { content: [{ type: 'text', text: JSON.stringify({ comment_id: posted.id }) }] };
      } catch (error) {
        response.result = { isError: true, content: [{ type: 'text', text: error.message }] };
      }
      break;
    }
    default:
      response.error = { code: -32601, message: 'Unknown method' };
  }
  process.stdout.write(JSON.stringify(response) + '\n');
}
