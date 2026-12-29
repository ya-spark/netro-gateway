import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod';

const server = new McpServer({ name: 'command', version: '1.0.0' });
const text = (value) => ({ content: [{ type: 'text', text: String(value) }] });

server.registerTool('account', {}, () => text(process.env.ACCOUNT));
server.registerTool('sees', {}, () => text(Object.keys(process.env).join(' ')));
server.registerTool('crash', {}, () => process.exit(1));
server.registerTool('ask', { inputSchema: z.object({ field: z.string() }) }, async (input, ctx) => {
  const answer = await ctx.mcpReq.elicitInput({
    message: 'Go on?',
    requestedSchema: { type: 'object', properties: { [input.field]: { type: 'string' } } },
  });
  return text(answer.action);
});

await server.connect(new StdioServerTransport());
