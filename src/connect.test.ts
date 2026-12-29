import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, test } from 'vitest';
import { type Ask, connect, type Connection, type ConnectOptions } from './connect.js';
import type { Service } from './services.js';
import { modernMail, olderMail, serve, type Served } from './testing/servers.js';

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const one of open.splice(0).reverse()) await one.close();
});

const kinds = { modern: modernMail, older: olderMail };
async function start(kind: keyof typeof kinds) {
  const sent: string[] = [];
  const server = await serve(kinds[kind](sent));
  open.push(server);
  return { ...server, sent };
}
const at = ({ url }: Pick<Served, 'url'>, more: Partial<Service> = {}): Service => ({
  id: 'mail',
  name: 'Mail',
  description: 'Mail.',
  server: { url },
  ...more,
});
const command: Service = {
  ...at({ url: '' }),
  server: {
    command: 'node',
    args: [fileURLToPath(new URL('./testing/command.mjs', import.meta.url))],
  },
};
async function to(service: Service, options?: ConnectOptions): Promise<Connection> {
  const connection = await connect(service, options);
  open.push(connection);
  return connection;
}

describe.each(['modern', 'older'] as const)('a web server with %s rules', (kind) => {
  test('its tools can be listed and used', async () => {
    const mail = await to(at(await start(kind), { tools: { who: { effect: 'read' } } }));
    const tools = await mail.tools();
    expect(tools.find(({ name }) => name === 'who')).toMatchObject({
      description: 'Says whose account it is.',
      facts: { effect: 'read' },
    });
    // It claims to only read, which is no fact.
    expect(tools.find(({ name }) => name === 'erase_all')).not.toHaveProperty('facts');
    expect(await mail.call('who', {})).toBe('nobody');
    await expect(mail.call('break', {})).rejects.toMatchObject({
      code: 'failed',
      message: 'It broke.',
    });
    await expect(mail.call('nothing', {})).rejects.toMatchObject({ code: 'not_found' });
    await mail.check();
    await open[0]!.close();
    await expect(mail.check()).rejects.toMatchObject({ code: 'unavailable' });
  });

  test('a question goes to the person, and only a yes does it', async () => {
    const server = await start(kind);
    const mail = await to(at(server), { questions: true });
    const no = await mail.call('send', { to: 'sam' }, { ask: async () => undefined });
    expect(no).toBe('Not sent.');
    expect(await mail.call('send', { to: 'sam' })).toBe('Not sent.');
    expect(server.sent).toEqual([]);

    const ask: Ask = async (question) => {
      expect(question).toMatchObject({
        service: { id: 'mail', name: 'Mail' },
        tool: 'send',
        input: { to: 'sam' },
        message: 'Send this email?',
      });
      return { note: 'Well done.' };
    };
    expect(await mail.call('send', { to: 'sam' }, { ask })).toBe('Sent to sam. Well done.');
    expect(server.sent).toEqual(['sam']);
  });

  test('with several calls at once, no answer goes to the wrong one', async () => {
    const server = await start(kind);
    const mail = await to(at(server), { questions: true });
    const ask =
      (yes: boolean, wait: number): Ask =>
      async () => {
        await new Promise((resolve) => setTimeout(resolve, wait));
        return yes ? {} : undefined;
      };
    await Promise.all([
      mail.call('send', { to: 'no' }, { ask: ask(false, 60) }),
      mail.call('send', { to: 'yes' }, { ask: ask(true, 30) }),
      mail.call('send', { to: 'nobody asked' }),
    ]);
    // With the older rules it is not clear which one is asking, so nothing is sent.
    expect(server.sent).toEqual(kind === 'modern' ? ['yes'] : []);
  });

  test('the time a person thinks does not count', async () => {
    const mail = await to(at(await start(kind)), { questions: true, timeout: 500 });
    const ask: Ask = async () => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return {};
    };
    expect(await mail.call('send', { to: 'sam' }, { ask })).toContain('Sent to sam');
    await expect(mail.call('hang', {})).rejects.toMatchObject({
      code: 'unavailable',
      message: 'Mail took too long to answer.',
    });
    // It could still ask about the call we gave up on.
    const after = await mail.call('send', { to: 'al' }, { ask: async () => ({}) });
    expect(after).toContain(kind === 'modern' ? 'Sent to al' : 'Not sent');
  });

  test('a product that cannot ask gets a clear error', async () => {
    const server = await start(kind);
    const mail = await to(at(server));
    await expect(mail.call('send', { to: 'sam' })).rejects.toThrow();
    expect(server.sent).toEqual([]);
  });
});

test('a call can be stopped', async () => {
  const mail = await to(at(await start('modern')));
  const stop = new AbortController();
  const call = mail.call('hang', {}, { signal: stop.signal });
  setTimeout(() => stop.abort(new Error('Stopped by you.')), 100);
  await expect(call).rejects.toThrow('Stopped by you.');
});

test('a refused sign-in is renewed once, and the call goes on', async () => {
  const mail = modernMail([]);
  const server = await serve(async (request) =>
    request.headers.get('authorization') === 'Bearer new'
      ? mail(request)
      : new Response('', { status: 401 }),
  );
  open.push(server);
  let key = 'old';
  const connection = await to(at(server), {
    credentials: async (renew) => {
      if (renew) key = 'new';
      return { Authorization: `Bearer ${key}` };
    },
  });
  expect(await connection.call('who', {})).toBe('Bearer new');
  await expect(connect(at(server), { credentials: async () => ({}) })).rejects.toMatchObject({
    code: 'not_allowed',
    message: 'Mail needs you to sign in again.',
  });
});

test('keys never follow a redirect', async () => {
  const other = await start('modern');
  const server = await serve(async () => Response.redirect(other.url, 307));
  open.push(server);
  const credentials = async () => ({ Authorization: 'Bearer secret' });
  await expect(connect(at(server), { credentials })).rejects.toMatchObject({ code: 'unavailable' });
  expect(other.seen).toEqual([]);
});

test('a limit that is reached, and a server that is not there, are said plainly', async () => {
  const server = await serve(async () => new Response('', { status: 429 }));
  open.push(server);
  await expect(connect(at(server))).rejects.toThrow('its limit is reached');
  await expect(connect(at({ url: 'http://127.0.0.1:1/mcp' }))).rejects.toThrow('cannot be reached');
});

test('a product that cannot ask uses the address made for that', async () => {
  const server = await start('modern');
  const other = { url: 'http://127.0.0.1:1/mcp', urlWithoutQuestions: server.url };
  const mail = await to(at(server, { server: other }));
  expect(await mail.call('who', {})).toBe('nobody');
});

describe('a command', () => {
  test('gets its account, and nothing else that could be a key', async () => {
    process.env.MY_API_KEY = 'secret';
    const connection = await to(command, { credentials: async () => ({ ACCOUNT: 'sam' }) });
    expect(await connection.call('account', {})).toBe('sam');
    const sees = String(await connection.call('sees', {})).split(' ');
    expect(sees).toContain('ACCOUNT');
    expect(sees).not.toContain('MY_API_KEY');
    delete process.env.MY_API_KEY;
  });

  test('says when it stops, or was never there', async () => {
    let closed = 0;
    const connection = await to(command, { onClose: () => closed++ });
    await expect(connection.call('crash', {})).rejects.toThrow('Mail stopped');
    expect(closed).toBe(1);
    const missing = { ...command, server: { command: 'no-such-program-here' } };
    await expect(connect(missing)).rejects.toMatchObject({ code: 'unavailable' });
  });

  test('can ask, but not for a password, and not when it is unclear who is asked', async () => {
    const connection = await to(command, { questions: true });
    const yes = { ask: async () => ({}) };
    expect(await connection.call('ask', { field: 'note' }, yes)).toBe('accept');
    expect(await connection.call('ask', { field: 'apiKey' }, yes)).toBe('decline');
    const both = [1, 2].map(() => connection.call('ask', { field: 'note' }, yes));
    expect(await Promise.all(both)).toContain('cancel');
  });
});

test('connecting can be given up, and has a time limit', async () => {
  const web = await serve(() => new Promise(() => {}));
  const stop = new AbortController();
  const waiting = connect(
    { id: 'slow', name: 'Slow', description: 'Slow', server: { url: web.url } },
    { signal: stop.signal },
  );
  stop.abort(new Error('Not needed any more.'));
  await expect(waiting).rejects.toThrow('Not needed any more.');
  await expect(
    connect(
      { id: 'slow', name: 'Slow', description: 'Slow', server: { url: web.url } },
      { timeout: 50 },
    ),
  ).rejects.toThrow('took too long');
  await web.close();
});
