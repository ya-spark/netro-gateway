import { afterEach, expect, test } from 'vitest';
import { connect } from './connect.js';
import { n8n, otherGateways } from './known/index.js';
import { type OtherGateway, serviceAt } from './others.js';
import { readService, targets } from './services.js';
import { modernMail, serve } from './testing/servers.js';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close();
});

const other: OtherGateway = {
  id: 'other',
  name: 'Other',
  description: 'Another gateway.',
  example: 'http://localhost:1234',
  ways: [{ path: '/all', tools: { who: { effect: 'read' } }, scopes: ['see'] }, { path: '/one/' }],
};
const urlAt = (address: string) => serviceAt(other, address, 'mine').server.url;

test.each(otherGateways)('$name is described correctly', (one) => {
  const service = serviceAt(one, one.example, one.id);
  expect(readService(service)).toEqual(service);
  expect(otherGateways.filter(({ id }) => id === one.id)).toHaveLength(1);
});

test('a call says which workflow it runs', () => {
  const { execute_workflow: run } = n8n.ways[0].tools!;
  expect(targets(run, { workflowId: 'w1' })).toEqual({ workflow: ['w1'] });
  expect(targets(run, {})).toEqual({ workflow: ['unknown'] });
});

test('the address a person has at hand is enough', () => {
  expect(urlAt(' http://localhost:1234 ')).toBe('http://localhost:1234/all');
  expect(urlAt('https://a.example/sub/?x=1#y')).toBe('https://a.example/sub/all');
  expect(urlAt('https://a.example/all')).toBe('https://a.example/all');
  expect(urlAt('https://a.example/one/abc')).toBe('https://a.example/one/abc');
  expect(serviceAt(other, 'https://a.example/one/abc', 'mine')).not.toHaveProperty('tools');
  for (const bad of ['localhost:1234', 'file:///etc', 'https://me:secret@a.example']) {
    expect(() => urlAt(bad)).toThrow('Give a web address');
  }
});

test('only the tools that were checked are offered', async () => {
  const server = await serve(modernMail([]));
  open.push(server);
  const connection = await connect(serviceAt(other, new URL(server.url).origin, 'mine'));
  open.push(connection);
  expect(await connection.tools()).toMatchObject([{ name: 'who', facts: { effect: 'read' } }]);
  await expect(connection.call('erase_all', {})).rejects.toMatchObject({ code: 'not_found' });
});
