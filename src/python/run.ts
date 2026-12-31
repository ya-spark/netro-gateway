import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { GatewayFailure } from '../failure.js';
import type { Json } from '../services.js';
import { plainEnvironment } from '../connect.js';
import { harness } from './harness.js';

export interface PythonOptions {
  /** Where the code runs. Files it can import may be there too. */
  folder: string;
  signal?: AbortSignal;
  /** Milliseconds. */
  timeout?: number;
}

export interface PythonResult {
  value?: Json;
  /** What went wrong, with the line in the code. */
  problem?: string;
  /** What the code printed. */
  printed: string;
}

const most = 1_000_000;
/** The first one that works on this computer. Windows calls it "python". */
const commands = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
let found: string | undefined;

/** Which Python there is here, if any. */
export async function findPython(): Promise<string | undefined> {
  if (found !== undefined) return found;
  for (const command of commands) {
    const isGood = await new Promise<boolean>((resolve) => {
      const test = 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)';
      const child = spawn(command, ['-c', test], { stdio: 'ignore', timeout: 10_000 });
      child.on('error', () => resolve(false));
      child.on('close', (code) => resolve(code === 0));
    });
    if (isGood) return (found = command);
  }
  return undefined;
}

/**
 * Runs the function "run" of a piece of Python, in a process of its own. Without an input, it only
 * says what the function takes. This is not a cage: the code can do whatever the person can.
 */
export async function runPython(
  name: string,
  code: string,
  input: Json | undefined,
  { folder, signal, timeout = 50_000 }: PythonOptions,
): Promise<PythonResult> {
  const command = await findPython();
  if (command === undefined) {
    throw new GatewayFailure('unavailable', 'Python 3.10 or newer is not on this computer.');
  }
  signal?.throwIfAborted();
  await mkdir(folder, { recursive: true, mode: 0o700 });
  // A group of its own, so that what the code started ends with it.
  const isGroup = process.platform !== 'win32';
  const child = spawn(command, ['-X', 'utf8', '-c', harness], {
    cwd: folder,
    env: plainEnvironment(),
    stdio: 'pipe',
    detached: isGroup,
    windowsHide: true,
  });
  const kill = () => {
    try {
      if (child.pid === undefined) return;
      if (isGroup) process.kill(-child.pid, 'SIGKILL');
      else if (child.exitCode === null && child.signalCode === null) {
        // Windows has no such groups, and would leave running what the code started.
        const tree = ['/pid', String(child.pid), '/T', '/F'];
        spawn('taskkill', tree, { stdio: 'ignore', windowsHide: true }).on('error', () =>
          child.kill('SIGKILL'),
        );
      }
    } catch {
      // It has just ended by itself.
    }
  };
  const answer: Buffer[] = [];
  const printed: Buffer[] = [];
  let size = 0;
  let why: string | undefined;
  const stop = (reason: string) => {
    why ??= reason;
    kill();
  };
  child.stdout.on('data', (data: Buffer) => {
    size += data.length;
    if (size > most) stop('It gave back too much.');
    else answer.push(data);
  });
  let printedSize = 0;
  child.stderr.on('data', (data: Buffer) => {
    if (printedSize < 50_000) printed.push(data);
    printedSize += data.length;
  });
  // It may end before it has read everything.
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify({ name, code, input: input ?? null }));
  const timer = setTimeout(() => stop('It took too long, and was stopped.'), timeout);
  const aborted = () => stop('It was stopped.');
  signal?.addEventListener('abort', aborted, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', () => {
        // What it left running would keep the outputs open.
        kill();
        setTimeout(() => {
          child.stdout.destroy();
          child.stderr.destroy();
        }, 1000).unref();
      });
      child.on('close', () => resolve());
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', aborted);
  }
  const text = Buffer.concat(printed).toString('utf8').slice(0, 50_000);
  if (why !== undefined) return { problem: why, printed: text };
  try {
    const result = JSON.parse(Buffer.concat(answer).toString('utf8')) as Omit<
      PythonResult,
      'printed'
    >;
    return { ...result, printed: text };
  } catch {
    return { problem: 'Python ended before it was done.', printed: text };
  }
}
