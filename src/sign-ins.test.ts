import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Service } from './services.js';
import { type Keep, keepInMemory, SignIns } from './sign-ins.js';
import { serve, type Served } from './testing/servers.js';

const redirect = 'http://127.0.0.1:3000/api/oauth/callback';
const file = JSON.stringify({ installed: { client_id: 'app', client_secret: 'app-secret' } });

let provider: Served;
let asked: Record<string, string>[];
let next: () => Response;
let keep: Keep;
let services: Service[];
let signIns: SignIns;

beforeEach(async () => {
  asked = [];
  let n = 0;
  next = () =>
    Response.json({ access_token: `access-${++n}`, refresh_token: `refresh-${n}`, expires_in: 30 });
  provider = await serve(async (request) => {
    asked.push({
      at: new URL(request.url).pathname,
      ...(Object.fromEntries(new URLSearchParams(await request.text())) as object),
    });
    return next();
  });
  const at = (path: string) => new URL(path, provider.url).href;
  const service = (id: string): Service => ({
    id,
    name: id,
    description: id,
    server: { url: 'https://example.com/mcp' },
    signIn: {
      oauth: {
        authorizeUrl: 'https://accounts.example.com/auth',
        tokenUrl: at('/token'),
        revokeUrl: at('/revoke'),
        scopes: ['a', 'b'],
        client: 'shared',
      },
    },
  });
  services = [
    service('mail'),
    service('calendar'),
    { ...service('code'), signIn: { key: { name: 'Authorization', prefix: 'Bearer ' } } },
  ];
  keep = keepInMemory();
  signIns = new SignIns({ keep, services: () => services });
});
afterEach(async () => {
  vi.useRealTimers();
  await provider.close();
});

async function account(serviceId: string): Promise<string> {
  const { state } = await signIns.start(serviceId, redirect);
  return (await signIns.finish(state, 'code')).accountId;
}

test('a pasted key becomes a header, and one with a line break is refused', async () => {
  const id = await signIns.addKey('code', ' key-1\n');
  expect(await signIns.credentials('code', id)).toEqual({ Authorization: 'Bearer key-1' });
  await expect(signIns.addKey('code', 'a\nX-Other: b')).rejects.toMatchObject({ code: 'invalid' });
  await expect(signIns.addKey('mail', 'key')).rejects.toMatchObject({ code: 'invalid' });
  await signIns.forget('code', id);
  await expect(signIns.credentials('code', id)).rejects.toMatchObject({ code: 'not_found' });
  expect(asked).toEqual([]);
});

test('signing in goes through the page of the service, with one key file for several', async () => {
  await expect(signIns.start('mail', redirect)).rejects.toThrow('Add the key file first.');
  await signIns.setClient('mail', file);
  expect(await signIns.hasClient('calendar')).toBe(true);

  const { url, state } = await signIns.start('calendar', redirect);
  expect(Object.fromEntries(new URL(url).searchParams)).toMatchObject({
    client_id: 'app',
    redirect_uri: redirect,
    scope: 'a b',
    state,
    code_challenge_method: 'S256',
  });
  expect(url).not.toContain('app-secret');
  const { serviceId, accountId } = await signIns.finish(state, 'the-code');
  expect(serviceId).toBe('calendar');
  expect(asked[0]).toMatchObject({ at: '/token', code: 'the-code', client_secret: 'app-secret' });
  expect(await signIns.accounts('calendar')).toEqual([accountId]);
  expect(await signIns.accounts('mail')).toEqual([]);
});

test('an answer counts only for a sign-in started here, once, and for ten minutes', async () => {
  await signIns.setClient('mail', file);
  await expect(signIns.finish('made-up', 'code')).rejects.toMatchObject({ code: 'not_allowed' });
  const { state } = await signIns.start('mail', redirect);
  await signIns.finish(state, 'code');
  await expect(signIns.finish(state, 'code')).rejects.toMatchObject({ code: 'not_allowed' });

  const late = await signIns.start('mail', redirect);
  vi.useFakeTimers({ now: Date.now() + 11 * 60 * 1000, toFake: ['Date'] });
  await expect(signIns.finish(late.state, 'code')).rejects.toThrow('ran out');
});

test('a sign-in that ran out is renewed once, also for two calls at the same moment', async () => {
  await signIns.setClient('mail', file);
  const id = await account('mail');
  asked.length = 0;
  // It lasts less than a minute, so it counts as over.
  const both = await Promise.all([1, 2].map(() => signIns.credentials('mail', id)));
  expect(both).toEqual([1, 2].map(() => ({ Authorization: 'Bearer access-2' })));
  expect(asked).toHaveLength(1);
  expect(asked[0]).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-1' });

  // Some services give no new key to renew with, and the old one stays.
  next = () => Response.json({ access_token: 'long', expires_in: 3600 });
  await signIns.credentials('mail', id, true);
  await signIns.credentials('mail', id);
  expect(asked).toHaveLength(2);
  await signIns.credentials('mail', id, true);
  expect(asked[2]).toMatchObject({ refresh_token: 'refresh-2' });
});

test('no error repeats a key', async () => {
  await signIns.setClient('mail', file);
  const id = await account('mail');
  next = () => new Response('bad refresh-1 app-secret', { status: 400 });
  const refused = await signIns.credentials('mail', id).catch((error: Error) => error);
  expect(refused).toMatchObject({
    code: 'not_allowed',
    message: 'mail is no longer signed in. Connect it again.',
  });
  next = () => new Response('refresh-1', { status: 503 });
  await expect(signIns.credentials('mail', id)).rejects.toMatchObject({ code: 'unavailable' });
});

test('only the last account of a key file is cancelled with the service', async () => {
  await signIns.setClient('mail', file);
  const [mail, calendar] = [await account('mail'), await account('calendar')];
  asked.length = 0;
  await signIns.forget('mail', mail);
  expect(asked).toEqual([]);
  await signIns.forget('calendar', calendar);
  expect(asked).toEqual([{ at: '/revoke', token: 'refresh-2' }]);
  expect(await signIns.accounts('calendar')).toEqual([]);
});

test('a key file for a website is refused, unless it is for this address', async () => {
  const web = JSON.stringify({
    web: { client_id: 'app', client_secret: 's', redirect_uris: [redirect] },
  });
  await expect(signIns.setClient('mail', web, '/other')).rejects.toThrow('Desktop app');
  await expect(signIns.setClient('mail', web)).rejects.toThrow('Desktop app');
  await signIns.setClient('mail', web, '/api/oauth/callback');
  for (const wrong of ['', 'null', '[]', '{"installed":{}}']) {
    await expect(signIns.setClient('mail', wrong)).rejects.toThrow('not the key file');
  }
});

test('what NetroBot saved before can still be used', async () => {
  await keep.set('mail', 'client', JSON.stringify({ id: 'old-app', secret: 'old' }));
  await keep.set('mail', 'signin:1', '{"oauth":{"refresh":"r","access":"a","expires":1}}');
  await keep.set('code', 'signin:2', '{"TAVILY_API_KEY":"k"}');
  expect(await signIns.credentials('mail', '1')).toEqual({ Authorization: 'Bearer access-1' });
  expect(asked[0]).toMatchObject({ client_id: 'old-app', refresh_token: 'r' });
  // The others can use it too, until they get one of their own.
  expect(await signIns.hasClient('calendar')).toBe(true);
  expect(await signIns.credentials('code', '2')).toEqual({ TAVILY_API_KEY: 'k' });
});
