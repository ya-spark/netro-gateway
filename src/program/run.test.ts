import { chmod, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { connect } from '../connect.js';
import { modernMail, serve, type Served } from '../testing/servers.js';
import { keepInFolder } from './folder.js';
import { run } from './run.js';
import { safe, type Terminal } from './terminal.js';

let folder: string;
let mail: Served;
let sent: string[];
let said: string[];
let questions: string[];
let terminal: Terminal;
let stop: AbortController;
let running: Promise<void>[];

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'netro-gateway-'));
  sent = [];
  said = [];
  questions = [];
  running = [];
  stop = new AbortController();
  mail = await serve(modernMail(sent));
  terminal = { say: (text) => said.push(text), secret: async () => 'my-mail-key' };
});
afterEach(async () => {
  vi.unstubAllEnvs();
  stop.abort();
  await Promise.allSettled(running);
  await mail.close();
  await rm(folder, { recursive: true, force: true });
});

const type = async (...args: string[]) => {
  said = [];
  await run(args, { folder, terminal, signal: stop.signal });
  return said.join('\n');
};
const connectMail = (...more: string[]) =>
  type('connect', '--url', mail.url, '--name', 'My mail', '--sign-in', 'key', ...more);
const addAgent = async (...args: string[]) =>
  /netro_\S+/.exec(await type('add-agent', ...args))![0];
/** Runs it as another window would, and gives its address. */
const start = async () => {
  const log: string[] = [];
  running.push(
    run(['start', '--port', '0', '--pages-port', '0'], {
      folder,
      terminal: { ...terminal, say: (text) => log.push(text) },
      signal: stop.signal,
    }),
  );
  await expect.poll(() => log.join('\n')).toContain('Your pages');
  return { url: /http\S+\/mcp/.exec(log.join('\n'))![0], log };
};
const enter = (url: string, key: string) =>
  connect(
    { id: 'gateway', name: 'Gateway', description: 'Gateway.', server: { url } },
    { credentials: async () => ({ Authorization: `Bearer ${key}` }) },
  );

test('an agent connects with a key and uses the tools chosen for it', async () => {
  expect(await connectMail()).toContain('My mail is connected in "Main", with 5 tools.');
  expect(await type('tools')).toContain('send (My mail, not checked)');
  const key = await addAgent('Helper', '--tools', 'who,send');
  expect(await type('agents')).toBe('Helper ("Main"): my-mail: who, my-mail: send');

  terminal.confirm = async (question) => questions.push(question) > 0;
  const { url, log } = await start();
  const agent = await enter(url, key);
  expect((await agent.tools()).map(({ name }) => name).sort()).toEqual(['send', 'who']);
  expect(await agent.call('who', {})).toBe('Bearer my-mail-key');
  await agent.call('send', { to: 'kim' });
  expect(sent).toEqual(['kim']);
  expect(questions[0]).toContain('Helper wants to use My mail: send');
  expect(questions[0]).toContain('"to": "kim"');
  expect(log.at(-1)).toContain('Helper used my-mail: send');

  // From another window, while it runs.
  await type('remove-agent', 'helper');
  await expect(agent.call('who', {})).rejects.toMatchObject({ code: 'not_allowed' });
  await agent.close();
});

test('nothing is sent when nobody can be asked', async () => {
  await connectMail();
  const { url } = await start();
  const agent = await enter(url, await addAgent('Helper', '--tools', 'send'));
  await agent.call('send', { to: 'kim' }).catch(() => {});
  expect(sent).toEqual([]);
  await agent.close();
});

test('a running program follows what is connected and disconnected', async () => {
  await connectMail();
  const key = await addAgent('Helper', '--tools', 'who');
  const { url } = await start();
  const agent = await enter(url, key);
  expect(await agent.call('who', {})).toBe('Bearer my-mail-key');
  await type('disconnect', 'my mail');
  await expect(agent.call('who', {})).rejects.toThrow('no tool called');
  // The same service with another account is not what was chosen for the agent.
  await connectMail();
  await expect(agent.call('who', {})).rejects.toThrow('no tool called');
  await agent.close();
});

test('without a choice an agent gets only what is known to just read', async () => {
  await connectMail();
  const { url } = await start();
  const agent = await enter(url, await addAgent('Helper'));
  expect(await agent.tools()).toEqual([]);
  await agent.close();
});

test('gateways keep accounts apart', async () => {
  await connectMail('--gateway', 'Work');
  await expect(type('tools')).rejects.toThrow('Nothing is connected in "Main"');
  await expect(type('add-agent', 'Helper')).rejects.toThrow('Nothing is connected in "Main"');
  expect(await type('tools', '--gateway', 'work')).toContain('who');
});

test('what does not work is not kept', async () => {
  const wrong = ['connect', '--url', 'http://127.0.0.1:9/mcp', '--name', 'Gone'];
  await expect(type(...wrong, '--sign-in', 'key')).rejects.toThrow('cannot be reached');
  await expect(type('tools')).rejects.toThrow('Nothing is connected');
  const keep = await keepInFolder(folder);
  expect(await keep.names('gone')).toEqual([]);
});

test('a new password signs everyone out of the pages', async () => {
  const { log } = await start();
  const pages = /pages, on this computer: (\S+)/.exec(log.join('\n'))![1]!;
  await expect.poll(() => log.join('\n')).toContain('with the password');
  const post = (path: string, password: string) =>
    fetch(`${pages}/api/auth/${path}`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
  const cookieOf = (answer: Response) => answer.headers.get('set-cookie')!.split(';')[0]!;
  const chosen = await post('sign-in', 'netro');
  const look = async () =>
    (await fetch(`${pages}/api/gateways`, { headers: { Cookie: cookieOf(chosen) } })).status;
  expect(await look()).toBe(200);

  terminal.secret = async () => 'short';
  await expect(type('reset-password')).rejects.toThrow('at least 8');
  terminal.secret = async () => 'another password';
  expect(await type('reset-password')).toContain('changed');
  expect(await look()).toBe(401);
  expect((await post('sign-in', 'netro')).status).toBe(401);
  expect((await post('sign-in', 'another password')).status).toBe(200);
  // From now on, nothing shows the standard password.
  expect((await start()).log.join('\n')).not.toContain('with the password');
});

test('a server can be set up with a password', async () => {
  vi.stubEnv('NETRO_PASSWORD', 'short');
  await expect(type('agents')).rejects.toThrow('NETRO_PASSWORD needs at least 8');
  vi.stubEnv('NETRO_PASSWORD', 'from the server');
  const { log } = await start();
  const pages = /pages, on this computer: (\S+)/.exec(log.join('\n'))![1]!;
  const signIn = async (password: string) =>
    (
      await fetch(`${pages}/api/auth/sign-in`, {
        method: 'POST',
        body: JSON.stringify({ username: 'netro', password }),
      })
    ).status;
  expect(await signIn('netro')).toBe(401);
  expect(await signIn('from the server')).toBe(200);
  expect(log.join('\n')).not.toContain('from the server');
});

test('mistakes are said in plain words', async () => {
  await expect(type('fly')).rejects.toThrow('There is no command "fly"');
  await expect(type('connect', 'fax')).rejects.toThrow('There is no service "fax"');
  await expect(type('connect', 'gmail')).rejects.toThrow('Gmail needs a key file first');
  await expect(type('connect', 'n8n')).rejects.toThrow('--address');
  await connectMail();
  await expect(connectMail()).rejects.toThrow('already a service called');
  await expect(type('add-agent', 'Helper', '--tools', 'fly')).rejects.toThrow('no tool called');
  await expect(type('start', '--port', 'x')).rejects.toThrow('not a port');
  await expect(type('start', '--port', '0', '--host', '0.0.0.0')).rejects.toThrow('--names');
  expect(await type('agents')).toBe('No agent has a key yet.');
});

test('keys are encrypted, and cannot be moved or read with another main key', async () => {
  await connectMail();
  const files = await readdir(folder, { recursive: true, withFileTypes: true });
  for (const file of files.filter((one) => one.isFile())) {
    const at = join(file.parentPath, file.name);
    expect(await readFile(at, 'utf8')).not.toContain('my-mail-key');
    if (process.platform !== 'win32') expect((await stat(at)).mode & 0o077).toBe(0);
  }
  await chmod(join(folder, 'main.key'), 0o600);
  await rm(join(folder, 'main.key'));
  await expect(type('agents')).rejects.toThrow('is missing');
});

test('text of others cannot change what the person sees', () => {
  expect(safe('a\u001b[2Jb\rc\u202ed\ne')).toBe('a [2Jb c d\ne');
});
