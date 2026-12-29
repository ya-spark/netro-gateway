import { afterEach, beforeEach, expect, test } from 'vitest';
import { connect } from './connect.js';
import type { Service } from './services.js';
import { keepInMemory, SignIns } from './sign-ins.js';
import { modernMail, serve, type Served } from './testing/servers.js';

const redirect = 'http://127.0.0.1:3000/callback';

/** A server and its sign-in service, which can both change their minds. */
let server: Served;
let other: Served;
let registers: boolean;
let issuer: () => string;
let asked: { at: string; body: Record<string, unknown> }[];
let service: Service;
let signIns: SignIns;

beforeEach(async () => {
  registers = true;
  asked = [];
  const mail = modernMail([]);
  const signInService = (own: () => string) => async (request: Request) => {
    const { pathname: at } = new URL(request.url);
    const text = await request.clone().text();
    const json = request.headers.get('content-type')?.includes('json');
    if (request.method === 'POST' && at !== '/mcp') {
      const body = json ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
      asked.push({ at: own() + at, body });
    }
    if (at.startsWith('/.well-known/oauth-protected-resource')) {
      return Response.json({
        resource: service.server && 'url' in service.server ? service.server.url : '',
        authorization_servers: [issuer()],
        scopes_supported: ['mail'],
      });
    }
    if (at.startsWith('/.well-known/')) {
      return Response.json({
        issuer: own(),
        authorization_endpoint: `${own()}/authorize`,
        token_endpoint: `${own()}/token`,
        revocation_endpoint: `${own()}/revoke`,
        ...(registers && { registration_endpoint: `${own()}/register` }),
        response_types_supported: ['code'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_post'],
        scopes_supported: ['mail', 'offline_access'],
      });
    }
    if (at === '/register') {
      return Response.json({ ...JSON.parse(text), client_id: `app-${asked.length}` });
    }
    if (at === '/token') {
      return Response.json({
        access_token: `access-${asked.length}`,
        token_type: 'Bearer',
        refresh_token: 'refresh',
        expires_in: 30,
      });
    }
    if (at === '/mcp') {
      return request.headers.get('authorization')?.startsWith('Bearer access-')
        ? mail(request)
        : new Response('', { status: 401 });
    }
    return new Response('', { status: at === '/revoke' ? 200 : 404 });
  };
  const base = (one: () => Served) => () => new URL(one().url).origin;
  server = await serve(signInService(base(() => server)));
  other = await serve(signInService(base(() => other)));
  issuer = base(() => server);
  service = {
    id: 'mine',
    name: 'Mine',
    description: 'Added by its address.',
    server: { url: server.url },
    signIn: { ask: true },
  };
  signIns = new SignIns({ keep: keepInMemory(), services: () => [service], name: 'NetroBot' });
});
afterEach(async () => {
  await server.close();
  await other.close();
});

test('a server can be signed in to with only its address', async () => {
  const { url, state } = await signIns.start('mine', redirect);
  expect(asked[0]!.body).toMatchObject({
    client_name: 'NetroBot',
    redirect_uris: [redirect],
    application_type: 'native',
  });
  const query = Object.fromEntries(new URL(url).searchParams);
  expect(query).toMatchObject({
    client_id: 'app-1',
    state,
    redirect_uri: redirect,
    resource: server.url,
    scope: 'mail offline_access',
    code_challenge_method: 'S256',
  });

  const { accountId } = await signIns.finish(state, 'the-code');
  expect(asked[1]!.body).toMatchObject({ code: 'the-code', resource: server.url });
  const connection = await connect(service, {
    credentials: (renew) => signIns.credentials('mine', accountId, renew),
  });
  // It lasted less than a minute, so it was renewed on the way.
  expect(await connection.call('who', {})).toMatch(/^Bearer access-/);
  await connection.close();
  expect(asked.some(({ body }) => body.refresh_token === 'refresh')).toBe(true);

  asked.length = 0;
  await signIns.forget('mine', accountId);
  expect(asked).toMatchObject([{ body: { token: 'refresh', client_id: 'app-1' } }]);
  // The app is used again for the next account.
  await signIns.start('mine', redirect);
  expect(asked).toHaveLength(1);
});

test('a service can ask for less than the server names', async () => {
  service = { ...service, signIn: { ask: true, scopes: ['read'] } };
  const { url } = await signIns.start('mine', redirect);
  expect(new URL(url).searchParams.get('scope')).toBe('read offline_access');
});

test('a server that starts to name another sign-in service gets none of the old keys', async () => {
  const { state } = await signIns.start('mine', redirect);
  const { accountId } = await signIns.finish(state, 'code');
  issuer = () => new URL(other.url).origin;
  asked.length = 0;
  await signIns.credentials('mine', accountId, true);
  expect(asked.map(({ at }) => at)).toEqual([`${new URL(server.url).origin}/token`]);

  asked.length = 0;
  const { url } = await signIns.start('mine', redirect);
  expect(asked.map(({ at }) => at)).toEqual([`${issuer()}/register`]);
  expect(url.startsWith(`${issuer()}/authorize`)).toBe(true);
});

test('an answer from another sign-in service is refused', async () => {
  const { state } = await signIns.start('mine', redirect);
  asked.length = 0;
  await expect(signIns.finish(state, 'code', 'https://evil.example.com')).rejects.toThrow();
  expect(asked).toEqual([]);
});

test('where an app has to be made by hand, the person is told how', async () => {
  registers = false;
  await expect(signIns.start('mine', redirect)).rejects.toThrow(
    `Make an app at ${issuer()} first, with the address ${redirect}`,
  );
  await signIns.setApp('mine', ' my-app ', 'my-secret');
  const { url, state } = await signIns.start('mine', redirect);
  expect(new URL(url).searchParams.get('client_id')).toBe('my-app');
  await signIns.finish(state, 'code');
  expect(asked.at(-1)!.body).toMatchObject({ client_id: 'my-app' });
});

test('a server cannot lead us to an address that is not secure', async () => {
  issuer = () => 'http://192.168.1.1';
  await expect(signIns.start('mine', redirect)).rejects.toThrow('unsafe address');
  issuer = () => 'file:///etc/passwd';
  await expect(signIns.start('mine', redirect)).rejects.toThrow();
  expect(asked).toEqual([]);
});
