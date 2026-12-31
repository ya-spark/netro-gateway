import { createHash } from 'node:crypto';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { GatewayFailure } from '../failure.js';
import { readText, write } from '../files.js';
import { effects, type Json, type Service } from '../services.js';
import { findPython, runPython, type PythonResult } from './run.js';
import { olderWebsites, website } from './website.js';

const live = z.object({
  code: z.string(),
  description: z.string(),
  input: z.json(),
  effect: z.enum(effects),
});
const shape = z.object({
  name: z.string(),
  /** What the person is working on. Agents never get this. */
  code: z.string(),
  /** What the person says it does. */
  effect: z.enum(effects),
  /** What agents use. */
  live: live.optional(),
});
export type PythonTool = z.infer<typeof shape>;

/** Each tool is a service of its own, so that a gateway can have some of them. */
export const pythonServiceId = (name: string) => `custom-${name.replaceAll('_', '-')}`;
/** What had all of them at once, in older versions. */
export const oldPythonServiceId = 'my-tools';
/** The file that a gateway starts. It takes the folder, and the name of the one tool to offer. */
export const pythonServer = fileURLToPath(new URL('./server.js', import.meta.url));

/** Tools that a person writes in Python. What they change is not used until they put it live. */
export class PythonTools {
  constructor(private readonly folder: string) {}

  async list(): Promise<PythonTool[]> {
    const files = await readdir(this.folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    const names = files.flatMap((file) => /^([a-z][a-z0-9_]*)\.json$/.exec(file)?.[1] ?? []);
    const tools = await Promise.all(names.sort().map((name) => this.get(name)));
    return tools.filter((tool) => tool !== undefined);
  }

  async get(name: string): Promise<PythonTool | undefined> {
    const text = await readText(this.file(name));
    if (text === undefined) return undefined;
    try {
      return shape.parse(JSON.parse(text));
    } catch {
      throw new GatewayFailure('failed', `The file of the tool "${name}" is damaged.`);
    }
  }

  async save(name: string, code: string, effect: PythonTool['effect']): Promise<PythonTool> {
    const before = await this.get(name);
    return this.put({ ...before, name, code, effect });
  }

  /** Tries code that does not have to be saved. */
  test(name: string, code: string, input: Json, signal?: AbortSignal): Promise<PythonResult> {
    this.file(name);
    return runPython(name, code, input, { folder: this.work, ...(signal && { signal }) });
  }

  /** From now on, agents use what is saved. */
  async deploy(name: string): Promise<PythonTool> {
    const tool = await this.need(name);
    const { code, effect } = tool;
    const { value, problem } = await runPython(name, code, undefined, { folder: this.work });
    if (problem !== undefined) throw new GatewayFailure('invalid', problem);
    const { description, input } = value as { description: string; input: Json };
    if (description === '') {
      throw new GatewayFailure(
        'invalid',
        'Say what the tool does in a text under "def run", between """ and """. Agents choose by it.',
      );
    }
    return this.put({ ...tool, live: { code, description, input, effect } });
  }

  /** Agents can no longer use it. The code stays. */
  async withdraw(name: string): Promise<void> {
    const { live: _, ...rest } = await this.need(name);
    await this.put(rest);
  }

  async delete(name: string): Promise<void> {
    await rm(this.file(name), { force: true });
  }

  /** Runs what is live. */
  async call(name: string, input: Json, signal?: AbortSignal): Promise<Json> {
    const tool = await this.need(name);
    if (!tool.live) throw new GatewayFailure('not_found', `There is no tool called "${name}".`);
    const { value, problem } = await this.test(name, tool.live.code, input, signal);
    if (problem !== undefined) throw new GatewayFailure('failed', problem);
    return value ?? null;
  }

  /**
   * Adds the tool that everyone has from the start, and says its name when it went live. This
   * happens once, so what the person changes or deletes stays so.
   */
  async addFirst(): Promise<string | undefined> {
    const { name, code, effect } = website;
    const state = await readText(this.first);
    await this.renewFirst();
    if (state === 'live') return undefined;
    const before = await this.get(name);
    const isTheirs = before
      ? before.code !== code || before.live !== undefined
      : state !== undefined;
    if (!isTheirs) {
      if (!before) await this.save(name, code, effect);
      await write(this.first, 'draft');
      // Python can be put on the computer later.
      if ((await findPython()) === undefined) return undefined;
      await this.deploy(name);
    }
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    await write(this.first, 'live');
    return isTheirs ? undefined : name;
  }

  /** Replaces that tool with the newest one, if the person has not changed it. */
  private async renewFirst(): Promise<void> {
    const { name, code } = website;
    const tool = await this.get(name);
    const isOlder = (old: { code: string }) =>
      olderWebsites.includes(createHash('sha256').update(old.code).digest('hex'));
    if (!tool || !isOlder(tool) || (tool.live && !isOlder(tool.live))) return;
    // Agents keep what works until the new one can go live too.
    if (tool.live && (await findPython()) === undefined) return;
    await this.save(name, code, tool.live?.effect ?? tool.effect);
    if (tool.live) await this.deploy(name);
  }

  /** What gateways connect to, for each tool that is live. `server` is what runs, for tests. */
  async services(server = pythonServer): Promise<Service[]> {
    return (await this.list()).flatMap(({ name, live }) => {
      if (!live) return [];
      const version = createHash('sha256').update(JSON.stringify(live)).digest('hex');
      return [
        {
          id: pythonServiceId(name),
          name,
          description: live.description,
          // With another version of the tool, it is another command, so it is started again.
          server: { command: 'node', args: [server, this.folder, name, version] },
          tools: { [name]: { effect: live.effect } },
          onlyThese: true,
        },
      ];
    });
  }

  private get first() {
    return join(this.folder, 'first.txt');
  }

  private get work() {
    return join(this.folder, 'files');
  }

  private async need(name: string): Promise<PythonTool> {
    const tool = await this.get(name);
    if (!tool) throw new GatewayFailure('not_found', `There is no tool called "${name}".`);
    return tool;
  }

  private async put(tool: PythonTool): Promise<PythonTool> {
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    await write(this.file(tool.name), `${JSON.stringify(tool, null, 2)}\n`);
    return tool;
  }

  private file(name: string): string {
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(name)) {
      throw new GatewayFailure(
        'invalid',
        'A name has only small letters, numbers and _, starts with a letter and is at most 40 long.',
      );
    }
    return join(this.folder, `${name}.json`);
  }
}
