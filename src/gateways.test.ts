import { afterEach, beforeEach, expect, test } from 'vitest';
import { type Gateway, Gateways } from './gateways.js';
import type { Service } from './services.js';
import { keepInMemory, SignIns } from './sign-ins.js';
import { modernMail, serve, type Served } from './testing/servers.js';

let server: Served;
let broken: boolean;
let services: Service[];
let signIns: SignIns;
let gateways: Gateways;
let problems: string[];
let home: Gateway;
let work: Gateway;

beforeEach(async () => {
  broken = false;
  problems = [];
  const mail = modernMail([]);
  server = await serve(async (request) => {
    // Only the home account stops working.
    const isHome = request.headers.get('authorization') === 'Bearer home';
    return broken && isHome ? new Response('', { status: 500 }) : mail(request);
  });
  const service = (id: string, url = server.url): Service => ({
    id,
    name: id,
    description: id,
    server: { url },
    signIn: { key: { name: 'Authorization', prefix: 'Bearer ' } },
  });
  services = [service('mail'), service('notes'), service('gone', 'http://127.0.0.1:1/mcp')];
  signIns = new SignIns({ keep: keepInMemory(), services: () => services });
  gateways = new Gateways({
    services: () => services,
    signIns,
    questions: true,
    onProblem: (id) => problems.push(id),
  });
  const account = (name: string) => signIns.addKey('mail', name);
  home = {
    id: '1',
    name: 'Home',
    services: [{ serviceId: 'mail', accountId: await account('home') }],
  };
  work = {
    id: '2',
    name: 'My work!',
    services: [{ serviceId: 'mail', accountId: await account('work') }],
  };
});
afterEach(async () => {
  await gateways.close();
  await server.close();
});

const names = async (...given: Gateway[]) => (await gateways.tools(given)).map(({ name }) => name);
const who = async (given: Gateway[], name: string) =>
  gateways.call(await gateways.find(given, name), {});

test('each gateway reaches only its own account', async () => {
  expect(await names(home)).toContain('who');
  expect(await who([home], 'who')).toBe('Bearer home');
  expect(await who([work], 'who')).toBe('Bearer work');
  expect(await names()).toEqual([]);
  await expect(gateways.find([], 'who')).rejects.toMatchObject({ code: 'not_found' });
});

test('tools with the same name both say which gateway they are from', async () => {
  const both = [home, work];
  expect(await names(...both)).toEqual(expect.arrayContaining(['home_who', 'my_work_who']));
  expect(await names(...both)).not.toContain('who');
  expect(await who(both, 'home_who')).toBe('Bearer home');
  expect(await who(both, 'my_work_who')).toBe('Bearer work');

  const twice = { ...home, services: [...home.services, { serviceId: 'notes' }] };
  expect(await names(twice)).toEqual(expect.arrayContaining(['home_mail_who', 'home_notes_who']));
  const accounts = { ...home, services: [...home.services, ...work.services] };
  const numbered = await names(accounts);
  expect(numbered).toEqual(expect.arrayContaining(['home_mail_who_1', 'home_mail_who_2']));
  expect(new Set(numbered).size).toBe(numbered.length);
  // The same account in two gateways is one tool.
  expect(await names(home, { ...work, services: home.services })).toContain('who');
});

test('a name never moves to another account when the first one stops working', async () => {
  const both = [home, work];
  await gateways.tools(both);
  await gateways.close();
  broken = true;
  const left = await names(...both);
  expect(problems).toEqual(['mail']);
  expect(left).toContain('my_work_who');
  expect(left).not.toContain('home_who');
  expect(left).not.toContain('who');
});

test('one service that does not work leaves the others', async () => {
  const mixed = { ...home, services: [{ serviceId: 'gone' }, ...home.services] };
  expect(await names(mixed)).toContain('who');
  expect(problems).toEqual(['gone']);
  // It works again after its connection is closed, such as when its address was changed.
  services[2] = { ...services[2]!, server: { url: server.url } };
  await gateways.close('gone');
  problems = [];
  expect(await names(mixed)).toContain('home_gone_who');
  expect(problems).toEqual([]);
});

test('an account that was disconnected, or is new, counts from the next call', async () => {
  const tool = await gateways.find([home], 'who');
  await gateways.call(tool, {});
  const { serviceId, accountId } = home.services[0]!;
  await signIns.forget(serviceId, accountId!);
  await expect(gateways.call(tool, {})).rejects.toMatchObject({ code: 'not_found' });
  home.services = [{ serviceId: 'mail', accountId: await signIns.addKey('mail', 'new') }];
  expect(await who([home], 'who')).toBe('Bearer new');
});

test('a connection that is not used is closed, and opened again when needed', async () => {
  const short = new Gateways({ services: () => services, signIns, idle: 50 });
  const tool = await short.find([home], 'who');
  await new Promise((resolve) => setTimeout(resolve, 200));
  const before = server.seen.length;
  expect(await short.call(tool, {})).toBe('Bearer home');
  // More than the call itself.
  expect(server.seen.length - before).toBeGreaterThan(1);
  await short.close();
});

test('one call that takes too long does not end the others', async () => {
  const quick = new Gateways({ services: () => services, signIns, timeout: 400 });
  const tools = await quick.tools([home]);
  const tool = (name: string) => tools.find((one) => one.name === name)!;
  const slow = quick.call(tool('hang'), {});
  await expect(slow).rejects.toMatchObject({ code: 'unavailable' });
  expect(await quick.call(tool('who'), {})).toBe('Bearer home');
  await quick.close();
});
