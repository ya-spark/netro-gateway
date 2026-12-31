#!/usr/bin/env node
import { homedir } from 'node:os';
import { join } from 'node:path';
import { GatewayFailure } from '../failure.js';
import { run } from './run.js';
import { safe, terminal } from './terminal.js';

const stop = new AbortController();
for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => stop.abort());

try {
  await run(process.argv.slice(2), {
    folder: process.env.NETRO_GATEWAY_FOLDER || join(homedir(), '.netro-gateway'),
    terminal: terminal(),
    signal: stop.signal,
  });
} catch (error) {
  const isOurs =
    error instanceof GatewayFailure ||
    (error as NodeJS.ErrnoException).code?.startsWith('ERR_PARSE_ARGS');
  console.error(isOurs ? safe((error as Error).message) : error);
  process.exitCode = 1;
}
