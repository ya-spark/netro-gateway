import { afterEach, beforeEach, expect, test } from 'vitest';
import { connect } from './connect.js';
import { type Gateway, Gateways } from './gateways.js';
import { type App, AppKeys, offer, type OfferOptions } from './offer.js';
import type { Service } from './services.js';
import { keepInMemory, SignIns } from './sign-ins.js';
import { modernMail, serve, type Served } from './testing/servers.js';

let mail: Served;
let offered: Served;
let gateways: Gateways;
let options: OfferOptions;
let sent: string[];
let log: string[];
let app: App;
let key: string;

beforeEach(async () => {
  sent = [];
  log = [];
  mail = await serve(modernMail(sent));
  const keep = keepInMemory();
  const service: Service = {
    id: 'mail',
    name: 'Mail',
    description: 'Mail.',
    server: { url: mail.url },
    tools: { who: { effect: 'read' }, break: { effect: 'read' }, send: { effect: 'send' } },
  };
  const services = () => [service];
  gateways = new Gateways({ services, signIns: new SignIns({ keep, services }) });
  const work: Gateway = { id: 'work', name: 'Work', services: [{ serviceId: 'mail' }] };
  options = {
    gateways,
    keys: new AppKeys(keep),
    gateway: async (id) => (id === 'work' ? work : undefined),
    onCall: ({ name }, { tool }, _input, problem) => log.push([name, tool, problem].join(' ')),
  };
  ({ app, key } = await options.keys.add('Other app', 'work'));
  offered = await serve((request) => offer(options)(request));
});
afterEach(async () => {
  await gateways.close();
  await offered.close();
  await mail.close();
});

const use = (bearer: string) =>
  connect(
    { id: 'netro', name: 'Netro', description: 'Netro.', server: { url: offered.url } },
    { credentials: async () => ({ Authorization: `Bearer ${bearer}` }) },
  );
const post = (headers: Record<string, string>) =>
  fetch(offered.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
  });

test('an app can use what we know only reads, and nothing else is there', async () => {
  const connection = await use(key);
  expect((await connection.tools()).map(({ name }) => name).sort()).toEqual(['break', 'who']);
  expect(await connection.call('who', {})).toBe('nobody');
  await expect(connection.call('break', {})).rejects.toThrow('It broke.');
  expect(log).toEqual(['Other app who ', 'Other app break It broke.']);

  // It claims to only read, but nobody checked that.
  for (const name of ['erase_all', 'send']) {
    await expect(connection.call(name, { to: 'sam' })).rejects.toThrow('no tool called');
  }
  expect(sent).toEqual([]);
  await connection.close();
});

test('a tool that is left out is refused also when the app calls it straight away', async () => {
  const answer = await fetch(offered.url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'erase_all', arguments: {} },
    }),
  });
  expect(await answer.text()).toContain('There is no tool called');
  expect(log).toEqual(['Other app erase_all There is no tool called "erase_all".']);
});

test('the product can allow more, and decides on each call', async () => {
  options.allow = async (_app, { tool }, input) =>
    tool === 'erase_all' && JSON.stringify(input) !== '{"really":true}';
  const connection = await use(key);
  expect((await connection.tools()).map(({ name }) => name)).toEqual(['erase_all']);
  expect(await connection.call('erase_all', {})).toBe('erased');
  await expect(connection.call('erase_all', { really: true })).rejects.toThrow('no tool called');
  await connection.close();
});

test('a cancelled key stops working at once', async () => {
  const connection = await use(key);
  expect(await options.keys.list()).toEqual([app]);
  await options.keys.cancel(app.id);
  await expect(connection.call('who', {})).rejects.toMatchObject({ code: 'not_allowed' });
  await connection.close();
  expect(await options.keys.list()).toEqual([]);
});

test('a wrong key, a web page and another host name are refused', async () => {
  const other = await options.keys.add('No gateway', 'gone');
  for (const wrong of ['', 'x', `${key}x`, other.key]) {
    expect((await post({ Authorization: `Bearer ${wrong}` })).status).toBe(401);
  }
  const good = { Authorization: `Bearer ${key}` };
  expect((await post({ ...good, Origin: 'https://evil.example.com' })).status).toBe(403);
  const named = new Request('http://evil.example.com/mcp', {
    method: 'POST',
    headers: { ...good, Host: 'evil.example.com' },
  });
  expect((await offer(options)(named)).status).toBe(403);
});

test('only the fingerprint of a key is kept', async () => {
  const keep = keepInMemory();
  const made = await new AppKeys(keep).add('App', 'work');
  const saved = await keep.get('netro:apps', made.app.id);
  expect(saved).not.toContain(made.key.split('_').at(-1));
});
