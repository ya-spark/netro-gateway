import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Gateways } from '../gateways.js';
import { keepInMemory, SignIns } from '../sign-ins.js';
import { runPython } from './run.js';
import { PythonTools } from './tools.js';
import { olderWebsites, website } from './website.js';

// `npm run check` builds it first.
const server = fileURLToPath(new URL('../../dist/python/server.js', import.meta.url));
let folder: string;
let tools: PythonTools;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'netro-python-'));
  tools = new PythonTools(folder);
});
afterEach(() => rm(folder, { recursive: true, force: true, maxRetries: 5 }));

const greet = (word: string) => `import typing
def run(name: str, times: int = 1, how: typing.Literal["loud", "soft"] = "soft") -> str:
    """Greets someone."""
    print("called")
    return " ".join([f"${word} {name}"] * times)
`;

test('a tool can be tried before it is saved', async () => {
  expect(await tools.test('greet', greet('Hello'), { name: 'Zoë', times: 2 })).toEqual({
    value: 'Hello Zoë Hello Zoë',
    printed: expect.stringMatching(/^called\r?\n$/),
  });
  const problem = async (code: string, input = {}) =>
    (await tools.test('greet', code, input)).problem;
  expect(await problem(greet('Hello'))).toContain("missing a required argument: 'name'");
  expect(await problem('def run():\n    return 1 / 0')).toBe(
    'Line 2: ZeroDivisionError: division by zero',
  );
  expect(await problem('def run(:')).toContain('Line 1: SyntaxError');
  expect(await problem('x = 1')).toContain('function called "run"');
  expect(await problem('def run():\n    exit()')).toContain('ended Python');
  expect(await tools.list()).toEqual([]);
});

test('code that hangs is stopped, with all that it started', async () => {
  const code = `import subprocess, sys
def run():
    subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
    while True: pass`;
  const { problem } = await runPython('hang', code, {}, { folder, timeout: 1500 });
  expect(problem).toContain('took too long');
});

test('code does not see the environment of the program', async () => {
  process.env.NETRO_TEST_SECRET = 'secret';
  const code = 'import os\ndef run():\n    return os.environ.get("NETRO_TEST_SECRET")';
  expect((await tools.test('look', code, {})).value).toBeNull();
  delete process.env.NETRO_TEST_SECRET;
});

test('agents use what is deployed, and not what is only saved', async () => {
  let services = await tools.services(server);
  const gateways = new Gateways({
    services: () => services,
    signIns: new SignIns({ keep: keepInMemory(), services: () => services }),
  });
  const gateway = { id: '1', name: 'Main', services: [{ serviceId: 'custom-greet' }] };
  const refresh = async () => {
    services = await tools.services(server);
    await gateways.close();
  };
  await tools.save('greet', greet('Hello'), 'read');
  await refresh();
  expect(await gateways.tools([gateway])).toEqual([]);

  await tools.deploy('greet');
  await tools.save('other', greet('Other'), 'read');
  await tools.deploy('other');
  await refresh();
  // The other one is not in this gateway.
  expect(await gateways.tools([gateway])).toHaveLength(1);
  const tool = await gateways.find([gateway], 'greet');
  expect(tool).toMatchObject({
    description: 'Greets someone.',
    facts: { effect: 'read' },
    input: {
      required: ['name'],
      properties: {
        name: { type: 'string' },
        times: { type: 'integer', default: 1 },
        how: { enum: ['loud', 'soft'] },
      },
    },
  });
  expect(await gateways.call(tool, { name: 'Ada' })).toBe('Hello Ada');

  await tools.save('greet', greet('Bye'), 'read');
  expect(await gateways.call(tool, { name: 'Ada' })).toBe('Hello Ada');
  await tools.deploy('greet');
  expect(await gateways.call(tool, { name: 'Ada' })).toBe('Bye Ada');
  await tools.withdraw('greet');
  await expect(gateways.call(tool, { name: 'Ada' })).rejects.toThrow('no tool called');
  await gateways.close();
});

test('what cannot work is not deployed', async () => {
  await tools.save('bad', 'def run(): return 1', 'read');
  await expect(tools.deploy('bad')).rejects.toThrow('Say what the tool does');
  await expect(tools.save('../bad', '', 'read')).rejects.toThrow('small letters');
});

test('a website is there from the start, and stays as the person leaves it', async () => {
  expect(await tools.addFirst()).toBe('read_website');
  expect((await tools.get('read_website'))?.live).toMatchObject({ effect: 'read' });
  expect(await tools.addFirst()).toBeUndefined();
  await tools.delete('read_website');
  expect(await tools.addFirst()).toBeUndefined();
  expect(await tools.list()).toEqual([]);
});

test('the website tool gets better on its own, unless the person changed it', async () => {
  const older = 'def run(url: str) -> str:\n    """Reads."""\n    return url\n';
  olderWebsites.push(createHash('sha256').update(older).digest('hex'));
  await tools.save('read_website', older, 'read');
  await tools.deploy('read_website');
  await tools.addFirst();
  expect(await tools.get('read_website')).toMatchObject({
    code: website.code,
    live: { code: website.code },
  });
  await tools.save('read_website', `${older}# mine`, 'read');
  await tools.addFirst();
  expect((await tools.get('read_website'))?.code).toBe(`${older}# mine`);
});

test('a website that fails says why, also on a computer without IPv6', async () => {
  // As if one address has a certificate that is not trusted, and the other cannot be reached.
  const code = `${website.code}
class Fake:
    def __init__(self, family, *_): self.family = family
    def settimeout(self, _): pass
    def close(self): pass
    def connect(self, _):
        if self.family == socket.AF_INET6: raise OSError(101, "Network is unreachable")
        raise OSError("certificate verify failed")

socket.socket = Fake
public_places = lambda host, port: [
    (family, 1, 6, "", ("", port)) for family in (socket.AF_INET6, socket.AF_INET, socket.AF_INET6)
]
`;
  const { problem } = await tools.test('read_website', code, { url: 'https://example.com' });
  expect(problem).toContain('certificate verify failed');
});

test('a website comes back as text, and never from a private network', async () => {
  const pages: Record<string, string> = {
    '/': `<title>Fish &amp; chips</title><nav>Menu</nav><main><h1>Our <b>shop</b></h1>
      <p>Open <a href="/">daily</a>.</p><p hidden>Secret</p><script>bad()</script>
      <table><tr><td>Cod</td><td>9</td></tr><tr><td>Hake</td><td>8</td></tr></table>
      <p>${'Long. '.repeat(60)}</p></main><footer>Foot</footer>`,
  };
  const server = createServer(({ url = '' }, answer) => {
    if (url === '/away')
      return answer.writeHead(302, { location: `http://10.0.0.1:${port}/` }).end();
    answer.setHeader('content-type', 'text/html').end(pages[url]);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  const read = (url: string, more = '') =>
    tools.test('read_website', website.code + more, { url }, AbortSignal.timeout(20_000));
  // As if this computer was a website.
  const here = `
real = is_public
is_public = lambda address: address == "127.0.0.1" or real(address)
PORTS["http"] = ${port}
`;
  const { value } = await read(`http://127.0.0.1:${port}/`, here);
  expect(value).toContain('Fish & chips');
  expect(value).toContain('# Our shop\n\nOpen daily.\n\nCod | 9\nHake | 8');
  expect(value).not.toMatch(/Menu|Secret|bad|Foot/);
  expect((await read(`http://127.0.0.1:${port}/away`, here)).problem).toContain(
    'not on the public internet',
  );

  // A page that says something only after its JavaScript ran.
  pages['/app'] = '<title>App</title><div id="root"></div><script>show()</script>';
  const app = `http://127.0.0.1:${port}/app`;
  expect((await read(app, `${here}BROWSER = ("127.0.0.1", 9)`)).value).toContain(
    'The page has no text. There is no browser here',
  );
  const browser = `${here}BROWSER = ("127.0.0.1", ${port})\n`;
  pages[`/page?url=${encodeURIComponent(app)}`] = '<title>App</title><h1>Fresh fish</h1>';
  expect((await read(app, browser)).value).toBe(`App\n${app}\n\n# Fresh fish`);
  server.close();

  for (const url of [
    'http://localhost/',
    'http://127.1/',
    'http://2130706433/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://[64:ff9b::7f00:1]/',
  ]) {
    // Windows does not know the short spellings, so there it is no website at all.
    expect((await read(url)).problem, url).toMatch(/not on the public internet|no website called/);
  }
  expect((await read('file:///etc/passwd')).problem).toContain('address of a website');
  expect((await read('http://8.8.8.8:8443/')).problem).toContain('usual ports');
}, 60_000);
