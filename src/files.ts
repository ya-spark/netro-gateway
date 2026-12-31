import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';

/** Undefined if there is no such file. */
export async function readData(file: string): Promise<Buffer | undefined> {
  try {
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
export const readText = async (file: string) => (await readData(file))?.toString('utf8');

/** So that a file is never half written, also when another program reads it now. */
export async function write(file: string, data: string | Buffer): Promise<void> {
  const next = `${file}.${randomUUID()}.new`;
  try {
    await writeFile(next, data, { mode: 0o600, flush: true });
    await rename(next, file);
  } catch (error) {
    await rm(next, { force: true });
    throw error;
  }
}
