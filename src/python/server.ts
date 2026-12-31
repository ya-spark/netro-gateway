// The MCP server with the tools that a person wrote in Python. A gateway starts it.
import { Server } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { GatewayFailure } from '../failure.js';
import type { Json } from '../services.js';
import { PythonTools } from './tools.js';

const tools = new PythonTools(process.argv[2]!);
const server = new Server({ name: 'my-tools', version: '0.1.0' }, { capabilities: { tools: {} } });
server.setRequestHandler('tools/list', async () => ({
  tools: (await tools.list()).flatMap(({ name, live }) =>
    live
      ? [{ name, description: live.description, inputSchema: live.input as { type: 'object' } }]
      : [],
  ),
}));
server.setRequestHandler('tools/call', async ({ params }, { mcpReq: { signal } }) => {
  try {
    const value = await tools.call(params.name, (params.arguments ?? {}) as Json, signal);
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return { content: [{ type: 'text', text }] };
  } catch (error) {
    const text = error instanceof GatewayFailure ? error.message : 'It did not work.';
    return { content: [{ type: 'text', text }], isError: true };
  }
});
await server.connect(new StdioServerTransport());
