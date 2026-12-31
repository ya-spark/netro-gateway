import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

/** How the program talks with the person. */
export interface Terminal {
  say(text: string): void;
  /** What is typed is not shown. */
  secret(question: string): Promise<string>;
  /** Not there when nobody can answer, such as when it runs in the background. */
  confirm?: (question: string, signal: AbortSignal) => Promise<boolean>;
}

/** Text of others could otherwise move the cursor and change what the person reads. */
export const safe = (text: string) => text.replace(/[^\P{C}\n]/gu, ' ');

export function terminal(): Terminal {
  const { stdin: input, stdout: output } = process;
  let last: Promise<unknown> = Promise.resolve();
  return {
    say: (text) => void output.write(`${safe(text)}\n`),
    async secret(question) {
      if (!input.isTTY) {
        const lines = createInterface({ input });
        for await (const line of lines) return line;
        return '';
      }
      output.write(question);
      const hidden = new Writable({ write: (_chunk, _encoding, done) => done() });
      const lines = createInterface({ input, output: hidden, terminal: true });
      const stop = new AbortController();
      lines.on('SIGINT', () => stop.abort());
      try {
        return await lines.question('', { signal: stop.signal });
      } catch {
        return '';
      } finally {
        lines.close();
        output.write('\n');
      }
    },
    ...(input.isTTY &&
      output.isTTY && {
        // One at a time, so that a yes cannot go to another question.
        confirm: (question: string, signal: AbortSignal) => {
          const next = last.then(async () => {
            if (signal.aborted) return false;
            const lines = createInterface({ input, output });
            lines.on('SIGINT', () => process.kill(process.pid, 'SIGINT'));
            try {
              const answer = await lines.question(`${safe(question)}\nAllow it? [y/N] `, {
                signal,
              });
              return /^y(es)?$/i.test(answer.trim());
            } catch {
              output.write('\nThe agent stopped waiting.\n');
              return false;
            } finally {
              lines.close();
            }
          });
          last = next;
          return next;
        },
      }),
  };
}
