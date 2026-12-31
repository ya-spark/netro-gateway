import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { GatewayFailure } from '../failure.js';
import { readData, readText, write } from '../files.js';
import type { Gateway } from '../gateways.js';
import { readService, type Service } from '../services.js';
import type { Keep } from '../sign-ins.js';

/** What the person set up, without any keys. */
export interface Setup {
  /** The ones that are not described in this package. */
  services: Service[];
  gateways: Gateway[];
  /** Which kind of other gateway a service is, by its id, such as n8n. */
  others: Record<string, string>;
}

const setupShape = z.object({
  services: z.array(z.unknown()),
  others: z.record(z.string(), z.string()).default({}),
  gateways: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      services: z.array(z.object({ serviceId: z.string(), accountId: z.string().exactOptional() })),
    }),
  ),
});

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const nothing: Setup = { services: [], gateways: [], others: {} };

async function readSetup(folder: string): Promise<Setup> {
  const file = join(folder, 'setup.json');
  const text = await readText(file);
  if (!text) return nothing;
  try {
    const { services, gateways, others } = setupShape.parse(JSON.parse(text));
    return { services: services.map(readService), gateways, others };
  } catch {
    throw new GatewayFailure('failed', `${file} is damaged.`);
  }
}

async function writeSetup(folder: string, setup: Setup): Promise<void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await write(join(folder, 'setup.json'), `${JSON.stringify(setup, null, 2)}\n`);
}

/** The setup of one program. */
export class Book {
  /** As it was when it was last read. */
  current = nothing;
  private last: Promise<unknown> = Promise.resolve();

  constructor(readonly folder: string) {}

  /** Read again each time, so that a running program sees what another command changed. */
  async read(): Promise<Setup> {
    return (this.current = await readSetup(this.folder));
  }

  /** One at a time, and always from what is there now. */
  change(how: (setup: Setup) => Setup): Promise<void> {
    const next = this.last.then(async () => {
      const setup = how(await readSetup(this.folder));
      await writeSetup(this.folder, setup);
      this.current = setup;
    });
    this.last = next.catch(() => {});
    return next;
  }
}

const nonceLength = 12;
const tagLength = 16;
const hash = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * Keeps keys in a folder, one encrypted file for each, so that two commands at once do not undo
 * each other's work. The main key is a file beside them. Anyone who can read the whole folder can
 * use the accounts, so it belongs to one user of the computer.
 */
export async function keepInFolder(folder: string): Promise<Keep> {
  const secrets = join(folder, 'secrets');
  await mkdir(secrets, { recursive: true, mode: 0o700 });
  const main = await mainKey(folder, secrets);

  const at = (place: string) => join(secrets, hash(place));
  const open = async (place: string, file: string) => {
    const data = await readData(join(at(place), file));
    if (!data) return undefined;
    try {
      const decipher = createDecipheriv('aes-256-gcm', main, data.subarray(0, nonceLength), {
        authTagLength: tagLength,
      });
      // Moved to another place, it cannot be opened.
      decipher.setAAD(Buffer.from(`${hash(place)}/${file}`));
      decipher.setAuthTag(data.subarray(nonceLength, nonceLength + tagLength));
      const text = [decipher.update(data.subarray(nonceLength + tagLength)), decipher.final()];
      return JSON.parse(Buffer.concat(text).toString('utf8')) as { name: string; value: string };
    } catch {
      throw new GatewayFailure(
        'failed',
        'A saved key cannot be opened. "main.key" is not its own.',
      );
    }
  };

  return {
    get: async (place, name) => (await open(place, hash(name)))?.value,
    async set(place, name, value) {
      const file = hash(name);
      const nonce = randomBytes(nonceLength);
      const cipher = createCipheriv('aes-256-gcm', main, nonce);
      cipher.setAAD(Buffer.from(`${hash(place)}/${file}`));
      const text = [cipher.update(JSON.stringify({ name, value }), 'utf8'), cipher.final()];
      await mkdir(at(place), { recursive: true, mode: 0o700 });
      await write(join(at(place), file), Buffer.concat([nonce, cipher.getAuthTag(), ...text]));
    },
    async delete(place, name) {
      await rm(join(at(place), hash(name)), { force: true });
    },
    async names(place) {
      const files = await readdir(at(place)).catch((error: unknown) => {
        if (isMissing(error)) return [];
        throw error;
      });
      const found = await Promise.all(
        files.filter((file) => /^[0-9a-f]{64}$/.test(file)).map((file) => open(place, file)),
      );
      return found.flatMap((one) => (one ? [one.name] : []));
    },
  };
}

async function mainKey(folder: string, secrets: string): Promise<Buffer> {
  const file = join(folder, 'main.key');
  let text = await readText(file);
  if (!text) {
    if ((await readdir(secrets)).length > 0) {
      throw new GatewayFailure('failed', `${file} is missing, so saved keys cannot be opened.`);
    }
    await writeFile(file, `${randomBytes(32).toString('base64')}\n`, {
      flag: 'wx',
      mode: 0o600,
      flush: true,
    }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') throw error;
    });
    text = await readText(file);
  }
  const key = Buffer.from(text?.trim() ?? '', 'base64');
  if (key.length !== 32) throw new GatewayFailure('failed', `${file} is damaged.`);
  return key;
}
