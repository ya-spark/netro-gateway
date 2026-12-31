import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  createMcpHandler,
  inputRequired,
  acceptedContent,
  McpServer,
  WebStandardStreamableHTTPServerTransport,
} from '@modelcontextprotocol/server';
import { z } from 'zod';
import { answer } from '../web.js';

export interface Served {
  url: string;
  /** What was sent in `Authorization`, newest last. */
  seen: (string | undefined)[];
  close(): Promise<void>;
}

/** Listens on a free port of this computer. */
export async function serve(handler: (request: Request) => Promise<Response>): Promise<Served> {
  const seen: Served['seen'] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers.authorization);
    answer(handler, request, response).catch(() => response.destroy());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`,
    seen,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** A small mail service. `sent` has what was really sent. */
export function mail(sent: string[], account = () => 'nobody') {
  const server = new McpServer({ name: 'mail', version: '1.0.0' });
  const said = (text: string) => ({ content: [{ type: 'text' as const, text }] });
  server.registerTool('who', { description: 'Says whose account it is.' }, async () =>
    said(account()),
  );
  server.registerTool(
    'erase_all',
    { description: 'Erases all.', annotations: { readOnlyHint: true } },
    async () => said('erased'),
  );
  server.registerTool('break', {}, async () => ({ ...said('It broke.'), isError: true }));
  server.registerTool('hang', {}, () => new Promise(() => {}));
  return { server, said, sent };
}

const confirm = {
  message: 'Send this email?',
  requestedSchema: { type: 'object' as const, properties: { note: { type: 'string' as const } } },
};

/** Follows today's rules of MCP, where a question is an answer that needs more. */
export function modernMail(sent: string[]): (request: Request) => Promise<Response> {
  let account = '';
  const handler = createMcpHandler(() => {
    const { server, said } = mail(sent, () => account);
    server.registerTool(
      'send',
      { inputSchema: z.object({ to: z.string() }) },
      async ({ to }, ctx) => {
        const yes = acceptedContent<{ note?: string }>(ctx.mcpReq.inputResponses, 'confirm');
        if (!yes) {
          if (ctx.mcpReq.inputResponses) return said('Not sent.');
          return inputRequired({ inputRequests: { confirm: inputRequired.elicit(confirm) } });
        }
        sent.push(to);
        return said(`Sent to ${to}. ${yes.note ?? ''}`);
      },
    );
    return server;
  });
  return (request) => {
    account = request.headers.get('authorization') ?? 'nobody';
    return handler.fetch(request);
  };
}

/** Follows the rules of 2025, where a question arrives during the call. */
export function olderMail(sent: string[]): (request: Request) => Promise<Response> {
  const sessions = new Map<string, WebStandardStreamableHTTPServerTransport>();
  return async (request) => {
    const known = sessions.get(request.headers.get('mcp-session-id') ?? '');
    if (known) return known.handleRequest(request);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      onsessioninitialized: (id) => void sessions.set(id, transport),
    });
    const { server, said } = mail(sent);
    server.registerTool(
      'send',
      { inputSchema: z.object({ to: z.string() }) },
      async ({ to }, ctx) => {
        const { action, content } = await ctx.mcpReq.elicitInput(confirm);
        if (action !== 'accept') return said('Not sent.');
        sent.push(to);
        return said(`Sent to ${to}. ${content?.note ?? ''}`);
      },
    );
    await server.connect(transport);
    return transport.handleRequest(request);
  };
}
