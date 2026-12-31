import { request } from 'node:http';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { connect, type Connection } from './connect.js';
import { type Gateway, Gateways, type GatewayTool } from './gateways.js';
import { listen, type Listening, type ListenOptions } from './listen.js';
import { AppKeys } from './offer.js';
import type { Service } from './services.js';
import { keepInMemory, SignIns } from './sign-ins.js';
import { modernMail, serve, type Served } from './testing/servers.js';

let mail: Served;
let gateways: Gateways;
let options: ListenOptions;
let work: Gateway;
let sent: string[];
let tools: GatewayTool[];
let closing: (() => Promise<void>)[];

beforeEach(async () => {
  sent = [];
  closing = [];
  mail = await serve(modernMail(sent));
  const keep = keepInMemory();
  const service: Service = {
    id: 'mail',
    name: 'Mail',
    description: 'Mail.',
    server: { url: mail.url },
    signIn: { key: { name: 'Authorization' } },
    tools: { who: { effect: 'read' }, send: { effect: 'send' } },
  };
  const services = () => [service];
  const signIns = new SignIns({ keep, services });
  const accountId = await signIns.addKey('mail', 'sam');
  gateways = new Gateways({ services, signIns, questions: true });
  work = { id: 'work', name: 'Work', services: [{ serviceId: 'mail', accountId }] };
  tools = await gateways.tools([work]);
  options = { gateways, keys: new AppKeys(keep), gateway: async () => work, port: 0 };
});
afterEach(async () => {
  for (const close of closing.reverse()) await close();
  await gateways.close();
  await mail.close();
});

const start = async (more: Partial<ListenOptions> = {}): Promise<Listening> => {
  const listening = await listen({ ...options, ...more });
  closing.push(() => listening.close());
  return listening;
};
const join = async (url: string, key: string): Promise<Connection> => {
  const connection = await connect(
    { id: 'netro', name: 'Netro', description: 'Netro.', server: { url } },
    { credentials: async () => ({ Authorization: `Bearer ${key}` }) },
  );
  closing.push(() => connection.close());
  return connection;
};
const chosen = (...names: string[]) => tools.filter(({ tool }) => names.includes(tool));
const names = async (connection: Connection) =>
  (await connection.tools()).map(({ name }) => name).sort();

test('each agent gets only the tools chosen for it', async () => {
  const { url } = await start();
  const one = await options.keys.add('One', 'work', chosen('who', 'erase_all'));
  const two = await options.keys.add('Two', 'work', []);
  const three = await options.keys.add('Three', 'work');
  expect((await options.keys.list()).find(({ id }) => id === one.app.id)).toEqual(one.app);

  const first = await join(url, one.key);
  expect(await names(first)).toEqual(['erase_all', 'who']);
  expect(await first.call('who', {})).toBe('sam');
  expect(await first.call('erase_all', {})).toBe('erased');
  await expect(first.call('send', { to: 'kim' })).rejects.toThrow('no tool called');
  expect(await names(await join(url, two.key))).toEqual([]);
  expect(await names(await join(url, three.key))).toEqual(['who']);
});

test('a chosen tool stays with the account it was chosen for', async () => {
  const { url } = await start();
  const { key } = await options.keys.add('One', 'work', chosen('who'));
  work = { ...work, services: [{ serviceId: 'mail' }] };
  expect(await names(await join(url, key))).toEqual([]);
});

test('the product can still refuse a chosen tool, and cannot add one', async () => {
  const { url } = await start({ allow: async (_app, { tool }) => tool !== 'who' });
  const { key } = await options.keys.add('One', 'work', chosen('who', 'send'));
  expect(await names(await join(url, key))).toEqual(['send']);
});

test('the person is asked by the product, and without that nothing is sent', async () => {
  const { app, key } = await options.keys.add('One', 'work', chosen('send'));
  const silent = await join((await start()).url, key);
  await silent.call('send', { to: 'kim' }).catch(() => {});
  expect(sent).toEqual([]);

  const asked: string[] = [];
  const { url } = await start({
    ask: async (who, { message }) => {
      asked.push(`${who.id} ${message}`);
      return {};
    },
  });
  expect(await (await join(url, key)).call('send', { to: 'kim' })).toContain('Sent to kim');
  expect(asked).toEqual([`${app.id} Send this email?`]);
  expect(sent).toEqual(['kim']);
});

test('a question ends when the agent hangs up', async () => {
  const { key } = await options.keys.add('One', 'work', chosen('send'));
  const asking = Promise.withResolvers<AbortSignal>();
  const { url } = await start({
    ask: (_app, _question, signal) => {
      asking.resolve(signal);
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve({})));
    },
  });
  const agent = await join(url, key);
  const stop = new AbortController();
  const call = agent.call('send', { to: 'kim' }, { signal: stop.signal }).catch(() => 'stopped');
  const signal = await asking.promise;
  stop.abort();
  expect(await call).toBe('stopped');
  await expect.poll(() => signal.aborted).toBe(true);
  // Even a yes that comes now does nothing.
  await gateways.close();
  expect(sent).toEqual([]);
});

test('other computers can connect only when the product says how', async () => {
  const host = '0.0.0.0';
  await expect(listen({ ...options, host })).rejects.toThrow('"hosts"');
  await expect(listen({ ...options, host, hosts: ['127.0.0.1'] })).rejects.toThrow('certificate');
  const { url } = await start({ host, hosts: ['127.0.0.1'], plain: true });
  const { key } = await options.keys.add('One', 'work', chosen('who'));
  expect(await (await join(url, key)).call('who', {})).toBe('sam');
  const elsewhere = await start({ host, hosts: ['gateway.example.com'], plain: true });
  const { port } = new URL(elsewhere.url);
  const answer = await fetch(`http://127.0.0.1:${port}/mcp`, {
    headers: { Authorization: `Bearer ${key}` },
  });
  expect(answer.status).toBe(403);
});

test('without a key nothing is read, and there is only one address', async () => {
  const { url } = await start();
  expect((await fetch(new URL('/', url))).status).toBe(404);
  expect((await fetch(url)).status).toBe(401);
  // The body never comes, and the answer does not wait for it.
  const status = await new Promise((resolve, reject) => {
    const sending = request(url, { method: 'POST', headers: { 'Content-Length': 1e9 } });
    sending.on('response', (response) => {
      resolve(response.statusCode);
      sending.destroy();
    });
    sending.on('error', reject);
    sending.flushHeaders();
  });
  expect(status).toBe(401);
});

test('a port that is taken is said in plain words', async () => {
  const port = Number(new URL((await start()).url).port);
  await expect(listen({ ...options, port })).rejects.toThrow('something else uses it');
});
