// The MCP server with the tools that a person wrote in Python. A gateway starts it.
import { Server } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { GatewayFailure } from '../failure.js';
import type { Json } from '../services.js';
import { PythonTools } from './tools.js';

const tools = new PythonTools(process.argv[2]!);
/** Without a name, it offers every tool. */
const only = process.argv[3];
const server = new Server(
  { name: 'custom-tool', version: '0.1.0' },
  { capabilities: { tools: {} } },
);
server.setRequestHandler('tools/list', async () => ({
  tools: (await tools.list()).flatMap(({ name, live }) =>
    live && (only === undefined || name === only)
      ? [{ name, description: live.description, inputSchema: live.input as { type: 'object' } }]
      : [],
  ),
}));
server.setRequestHandler('tools/call', async ({ params }, { mcpReq: { signal } }) => {
  try {
    if (only !== undefined && params.name !== only) {
      throw new GatewayFailure('not_found', `There is no tool called "${params.name}".`);
    }
    const value = await tools.call(params.name, (params.arguments ?? {}) as Json, signal);
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return { content: [{ type: 'text', text }] };
  } catch (error) {
    const text = error instanceof GatewayFailure ? error.message : 'It did not work.';
    return { content: [{ type: 'text', text }], isError: true };
  }
});
await server.connect(new StdioServerTransport());
