import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Gateways } from '../gateways.js';
import { keepInMemory, SignIns } from '../sign-ins.js';
import { runPython } from './run.js';
import { PythonTools } from './tools.js';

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
