import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { connect } from '../connect.js';
import { modernMail, serve, type Served } from '../testing/servers.js';
import { Home } from './home.js';
import { openPages } from './pages.js';
import { run } from './run.js';

const toolsServer = fileURLToPath(new URL('../../dist/python/server.js', import.meta.url));
let folder: string;
let mail: Served;
let stop: AbortController;
let running: Promise<void>;
let log: string[];
let first: string;
let base: string;
let cookie: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'netro-gateway-'));
  mail = await serve(modernMail([]));
  stop = new AbortController();
  log = [];
  running = run(['start', '--port', '0', '--pages-port', '0'], {
    folder,
    toolsServer,
    signal: stop.signal,
    terminal: { say: (text) => log.push(text), secret: async () => '' },
  });
  await expect.poll(() => log.join('\n'), { timeout: 10_000 }).toContain('with the password');
  first = /with the password (\S+)/.exec(log.join('\n'))![1]!;
  base = /pages, on this computer: (\S+)/.exec(log.join('\n'))![1]!;
  cookie = '';
  await enter('sign-in', first);
  await enter('password', 'my own password');
});
afterEach(async () => {
  stop.abort();
  await running;
  await mail.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
});

/** Signs in, and keeps what the browser would. */
const enter = async (path: string, password: string) => {
  const answer = await fetch(`${base}/api/auth/${path}`, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: JSON.stringify({ password }),
  });
  const set = answer.headers.get('set-cookie');
  if (set !== null) cookie = set.split(';')[0]!;
  return answer.status;
};
const ask = async (method: string, path: string, body?: unknown, headers = {}) => {
  const answer = await fetch(base + path, {
    method,
    headers: { Cookie: cookie, ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: answer.status, value: (await answer.json().catch(() => ({}))) as any };
};
const agent = (url: string, key: string) =>
  connect(
    { id: 'gateway', name: 'Gateway', description: 'Gateway.', server: { url } },
    { credentials: async () => ({ Authorization: `Bearer ${key}` }) },
  );

test('only the person with the password gets in', async () => {
  expect((await ask('GET', '/api/gateways')).status).toBe(200);
  expect((await ask('GET', '/api/gateways', undefined, { Cookie: '' })).status).toBe(401);
  expect((await ask('GET', '/api/gateways', undefined, { Cookie: `${cookie}x` })).status).toBe(401);
  const from = { Origin: 'https://evil.example.com' };
  expect((await ask('PUT', '/api/gateways', { name: 'x', tools: [] }, from)).status).toBe(403);
  expect((await ask('POST', '/api/auth/sign-in', { password: 'x' }, from)).status).toBe(403);
  // A page of another website that has pointed its name at this computer.
  const { request } = await import('node:http');
  const status = await new Promise((resolve) =>
    request(`${base}/api/gateways`, { headers: { Host: 'evil.example.com', Cookie: cookie } })
      .on('response', (response) => resolve(response.resume().statusCode))
      .end(),
  );
  expect(status).toBe(403);
});

test('the first password is only good for choosing another', async () => {
  // It was changed before this test.
  expect((await ask('GET', '/api/auth')).value).toEqual({ signedIn: true, mustChange: false });
  expect(await enter('password', 'yet another one')).toBe(403);
  expect((await ask('POST', '/api/auth/sign-out')).status).toBe(200);
  expect((await ask('GET', '/api/gateways')).status).toBe(401);
  cookie = '';
  expect((await ask('GET', '/api/auth')).value).toEqual({ signedIn: false, mustChange: false });
  expect(await enter('sign-in', first)).toBe(401);
  expect(await enter('sign-in', 'my own password')).toBe(200);
  expect((await ask('GET', '/api/gateways')).status).toBe(200);
  cookie = '';
  for (let i = 0; i < 5; i++) expect(await enter('sign-in', 'guess')).toBe(401);
  await enter('sign-in', 'guess');
  expect(await enter('sign-in', 'my own password')).toBe(429);
});

test('before a password is chosen, nothing else works', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'netro-gateway-'));
  const home = await Home.open({ folder, onProblem: () => {} });
  const pages = await openPages({
    home,
    agentsUrl: '',
    port: 0,
    problemOf: () => undefined,
    onProblem: () => {},
  });
  base = pages.url;
  cookie = '';
  expect((await ask('GET', '/api/auth')).value).toMatchObject({
    signedIn: false,
    hint: expect.any(String),
  });
  expect(await enter('password', 'my own password')).toBe(403);
  expect(await enter('sign-in', home.owner.first)).toBe(200);
  expect((await ask('GET', '/api/auth')).value).toEqual({ signedIn: true, mustChange: true });
  expect((await ask('GET', '/api/gateways')).status).toBe(401);
  await pages.close();
  await rm(folder, { recursive: true, force: true, maxRetries: 5 });
});

test('a server is added, connected and given to an agent on the pages', async () => {
  const [main] = (await ask('GET', '/api/gateways')).value;
  expect(main).toMatchObject({ name: 'Main', isDefault: true, tools: [] });
  const { value: added } = await ask('POST', '/api/servers', { name: 'My mail', url: mail.url });
  const tools = [{ pluginId: added.id, keys: { Authorization: 'sam' } }];
  expect((await ask('PUT', '/api/gateways', { ...main, tools })).status).toBe(200);
  const find = async () =>
    (await ask('GET', '/api/servers')).value.find(({ id }: { id: string }) => id === added.id);
  expect((await find()).tools).toHaveLength(5);

  const { value } = await ask('POST', '/api/agent-keys', { name: 'Helper', gatewayId: main.id });
  const { url, agents } = (await ask('GET', '/api/agent-keys')).value;
  const helper = await agent(url, value.key);
  expect(await helper.tools()).toEqual([]);
  // The person says what a tool does, and that counts at once.
  await ask('PUT', `/api/servers/${added.id}/effect`, { tool: 'who', effect: 'read' });
  expect((await helper.tools()).map(({ name }) => name)).toEqual(['who']);
  expect(await helper.call('who', {})).toBe('sam');

  const path = `/api/agent-keys/${agents[0].id}`;
  expect((await ask('PUT', path, { tools: ['nothing'] })).status).toBe(400);
  await ask('PUT', path, { tools: ['erase_all'] });
  expect((await helper.tools()).map(({ name }) => name)).toEqual(['erase_all']);

  await ask('DELETE', `/api/servers/${added.id}`);
  expect(await helper.tools()).toEqual([]);
  expect((await ask('GET', '/api/gateways')).value[0].tools).toEqual([]);
  await ask('DELETE', path);
  await expect(helper.tools()).rejects.toMatchObject({ code: 'not_allowed' });
  await helper.close();
});

test('a tool in Python goes from a test to an agent', async () => {
  const [main] = (await ask('GET', '/api/gateways')).value;
  const { value } = await ask('POST', '/api/agent-keys', { name: 'Helper', gatewayId: main.id });
  const { url } = (await ask('GET', '/api/agent-keys')).value;
  const helper = await agent(url, value.key);

  const code = 'def run(a: int, b: int):\n    """Adds two numbers."""\n    return a + b\n';
  const path = '/api/python-tools/add';
  expect((await ask('POST', `${path}/test`, { code, input: { a: 1, b: 2 } })).value.value).toBe(3);
  await ask('PUT', path, { code, effect: 'read', isNew: true });
  expect((await ask('PUT', path, { code, effect: 'read', isNew: true })).status).toBe(400);
  expect(await helper.tools()).toEqual([]);

  expect((await ask('POST', `${path}/deploy`)).status).toBe(200);
  expect(await helper.tools()).toMatchObject([{ name: 'add', description: 'Adds two numbers.' }]);
  expect(await helper.call('add', { a: 2, b: 3 })).toBe('5');
  expect((await ask('GET', '/api/python-tools')).value.tools[0]).toMatchObject({ isLive: true });

  await ask('POST', `${path}/withdraw`);
  expect(await helper.tools()).toEqual([]);
  await helper.close();
});

test('a sign-in that was not started here is refused', async () => {
  const answer = await fetch(`${base}/api/oauth/callback?state=x&code=y`, { redirect: 'manual' });
  expect(answer.headers.get('location')).toBe('/#/gateways/sign-in-failed');
});
