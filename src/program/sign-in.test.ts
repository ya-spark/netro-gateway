import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { modernMail, serve, type Served } from '../testing/servers.js';
import { run } from './run.js';

test('signing in through a page needs only the address of the server', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'netro-gateway-'));
  const mail = modernMail([]);
  const server: Served = await serve(async (request) => {
    const { origin, pathname: at } = new URL(request.url);
    if (at === '/mcp') {
      return request.headers.get('authorization') === 'Bearer access'
        ? mail(request)
        : new Response('', { status: 401 });
    }
    if (at.startsWith('/.well-known/oauth-protected-resource')) {
      return Response.json({ resource: `${origin}/mcp`, authorization_servers: [origin] });
    }
    if (at.startsWith('/.well-known/')) {
      return Response.json({
        issuer: origin,
        authorization_endpoint: `${origin}/authorize`,
        token_endpoint: `${origin}/token`,
        registration_endpoint: `${origin}/register`,
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    }
    if (at === '/register') {
      return Response.json(
        { ...((await request.json()) as object), client_id: 'app' },
        { status: 201 },
      );
    }
    if (at === '/token') return Response.json({ access_token: 'access', token_type: 'Bearer' });
    return new Response('', { status: 404 });
  });
  const said: string[] = [];
  const answers: number[] = [];
  /** What the browser does. */
  const visit = async (text: string) => {
    const query = new URL(/http\S+/.exec(text)![0]).searchParams;
    const back = new URL(query.get('redirect_uri')!);
    back.search = new URLSearchParams({ state: 'made-up', code: 'x' }).toString();
    answers.push((await fetch(back)).status);
    back.search = new URLSearchParams({ state: query.get('state')!, code: 'x' }).toString();
    answers.push((await fetch(back)).status);
  };
  try {
    await run(['connect', '--url', server.url, '--name', 'Mail'], {
      folder,
      signal: AbortSignal.timeout(10_000),
      terminal: {
        secret: async () => '',
        say(text) {
          said.push(text);
          if (text.startsWith('Open this page')) void visit(text);
        },
      },
    });
    expect(answers[0]).toBe(404);
    expect(said.at(-1)).toBe('Mail is connected in "Main", with 5 tools.');
  } finally {
    await server.close();
    await rm(folder, { recursive: true, force: true });
  }
});
