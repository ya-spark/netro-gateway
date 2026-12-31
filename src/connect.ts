import { AsyncLocalStorage } from 'node:async_hooks';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { GatewayFailure } from './failure.js';
import type { Json, Service, ToolFacts } from './services.js';

export interface Tool {
  name: string;
  description: string;
  /** JSON Schema. */
  input: Json;
  /** Not there for a tool nobody has checked. Treat it as the most dangerous kind. */
  facts?: ToolFacts;
}

/** What a service asks the person during a call. The words are the service's, not ours. */
export interface Question {
  service: { id: string; name: string };
  tool: string;
  input: Json;
  message: string;
  /** JSON Schema of what to fill in. Often there is nothing, and it is only a yes or no. */
  fields: Json;
}

/** Undefined means no. A yes gives the values that were filled in. */
export type Ask = (
  question: Question,
  signal: AbortSignal,
) => Promise<Record<string, string | number | boolean | string[]> | undefined>;

export interface ConnectOptions {
  /** How the product introduces itself. */
  client?: { name: string; version: string };
  /**
   * The account: headers for a web server, environment variables for a command. A web server's
   * are asked for again with each request, because a sign-in can run out. With `renew`, the last
   * ones were refused.
   */
  credentials?: (renew: boolean) => Promise<Record<string, string>>;
  /** Whether calls can pass on questions. The service is told, and may offer less without it. */
  questions?: boolean;
  /** Where a command runs. */
  folder?: string;
  log?: (message: string) => void;
  /** It closed without being asked to. */
  onClose?: () => void;
  /** Milliseconds for one call, not counting the time a person takes to answer. */
  timeout?: number;
  /** Gives up on connecting. Once connected, use `close`. */
  signal?: AbortSignal;
}

export interface CallOptions {
  ask?: Ask;
  signal?: AbortSignal;
}

export interface Connection {
  tools(): Promise<Tool[]>;
  call(tool: string, input: Json, options?: CallOptions): Promise<Json>;
  /** Fails if the server no longer answers. */
  check(): Promise<void>;
  close(): Promise<void>;
}

interface Running extends CallOptions {
  tool: string;
  input: Json;
  signal: AbortSignal;
  /** Stops the clock while a person is thinking. */
  pause(): void;
  resume(): void;
}

/** The only parts of the environment a command sees. Others can hold keys. */
const passedOn = [
  'PATH',
  'PATHEXT',
  'HOME',
  'USERPROFILE',
  'APPDATA',
  'LOCALAPPDATA',
  'SYSTEMROOT',
  'COMSPEC',
  'TEMP',
  'TMP',
  'TMPDIR',
  'LANG',
  'TZ',
];
export const plainEnvironment = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        passedOn.includes(entry[0].toUpperCase()) && entry[1] !== undefined,
    ),
  );

/** The rules of MCP forbid asking for these in a form. */
const secret = /pass(word|code|phrase)|secret|token|api.?key|credential|card.?number|\bcvv\b/i;
const longest = 2 ** 31 - 1;

/** Connects to a service's MCP server, on the web or as a command on this computer. */
export async function connect(service: Service, options: ConnectOptions = {}): Promise<Connection> {
  const { credentials = async () => ({}), timeout = 60_000, log = () => {} } = options;
  const { server } = service;
  const isWeb = 'url' in server;
  /** Says which call a question belongs to. */
  const current = new AsyncLocalStorage<Running>();
  const calls = new Set<Running>();
  /** We gave up on a call, but the server may still be busy with it. */
  let leftOpen = false;

  const client = new Client(options.client ?? { name: 'netro-gateway', version: '0.1.0' }, {
    capabilities: options.questions ? { elicitation: { form: {} } } : {},
    // For a command, looking for the newer rules would start it twice.
    versionNegotiation: { mode: isWeb ? 'auto' : 'legacy' },
    logger: { warn: (text) => log(String(text)) },
  });

  if (options.questions) {
    client.setRequestHandler('elicitation/create', async ({ params }) => {
      // With the older rules, a question arrives outside of its call. Unless there is only one it
      // can belong to, nobody gets asked, because a yes could go to the wrong one.
      const only = calls.size === 1 && !leftOpen ? [...calls][0] : undefined;
      const running = current.getStore() ?? only;
      if (!running?.ask || !('requestedSchema' in params)) return { action: 'cancel' };
      const fields = params.requestedSchema;
      if (
        Object.entries(fields.properties).some(([name, field]) =>
          secret.test(`${name} ${String(field.title ?? '')}`),
        )
      ) {
        log(`${service.name} asked for a password or key, which was refused.`);
        return { action: 'decline' };
      }
      running.pause();
      try {
        const answer = await running.ask(
          {
            service: { id: service.id, name: service.name },
            tool: running.tool,
            input: running.input,
            message: params.message,
            fields: fields as Json,
          },
          running.signal,
        );
        return answer ? { action: 'accept', content: answer } : { action: 'decline' };
      } finally {
        running.resume();
      }
    });
  }

  /** Every request goes to the address the person agreed to, with the account's own headers. */
  const send = async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const attempt = async (renew: boolean) => {
      const headers = new Headers(init?.headers);
      const own = isWeb ? server.headers : undefined;
      const account = await credentials(renew);
      for (const [name, value] of Object.entries<string>({ ...own, ...account }))
        headers.set(name, value);
      return fetch(url, { ...init, headers, redirect: 'error' });
    };
    let answer = await attempt(false);
    if (answer.status === 401) {
      await answer.body?.cancel();
      answer = await attempt(true);
    }
    if (answer.status === 401) {
      await answer.body?.cancel();
      throw new GatewayFailure('not_allowed', `${service.name} needs you to sign in again.`);
    }
    if (answer.status === 429) {
      await answer.body?.cancel();
      throw new GatewayFailure(
        'unavailable',
        `${service.name} says its limit is reached for now. Try again later.`,
      );
    }
    return answer;
  };

  /** Runs one request, with our own clock and our own words for what goes wrong. */
  async function run<T>(
    work: (signal: AbortSignal) => Promise<T>,
    given: CallOptions & { tool?: string; input?: Json } = {},
  ): Promise<T> {
    const clock = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let asking = 0;
    let done = false;
    const resume = () => {
      timer = setTimeout(() => clock.abort(), timeout);
    };
    const signal = given.signal ? AbortSignal.any([given.signal, clock.signal]) : clock.signal;
    const running: Running = {
      ...given,
      tool: given.tool ?? '',
      input: given.input ?? null,
      signal,
      pause() {
        asking++;
        clearTimeout(timer);
      },
      resume() {
        if (--asking === 0 && !done) resume();
      },
    };
    resume();
    if (given.tool !== undefined) calls.add(running);
    // The library does not stop for the signal while it looks for the rules a server follows.
    const stopped = new Promise<never>((_resolve, reject) => {
      const stop = () => reject(signal.reason);
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop, { once: true });
    });
    try {
      return await Promise.race([
        stopped,
        given.tool === undefined
          ? current.exit(() => work(signal))
          : current.run(running, () => work(signal)),
      ]);
    } catch (error) {
      if (signal.aborted && given.tool !== undefined) leftOpen = true;
      if (given.signal?.aborted) throw given.signal.reason;
      if (clock.signal.aborted) {
        throw new GatewayFailure('unavailable', `${service.name} took too long to answer.`);
      }
      const known = ours(error);
      if (known) throw known;
      log(error instanceof Error ? error.message : String(error));
      throw new GatewayFailure(
        'unavailable',
        isWeb
          ? `${service.name} cannot be reached, or did not answer as expected.`
          : `${service.name} stopped, or did not answer as expected.`,
      );
    } finally {
      done = true;
      clearTimeout(timer);
      calls.delete(running);
    }
  }

  let closing = false;
  try {
    await run(
      async (signal) => {
        if (isWeb) {
          const url = options.questions ? server.url : (server.urlWithoutQuestions ?? server.url);
          await client.connect(new StreamableHTTPClientTransport(new URL(url), { fetch: send }), {
            signal,
            timeout: longest,
          });
          return;
        }
        const transport = new StdioClientTransport({
          // The same Node that runs the product, whether or not "node" can be found by name.
          command: server.command === 'node' ? process.execPath : server.command,
          args: server.args ?? [],
          ...(options.folder !== undefined && { cwd: options.folder }),
          env: { ...plainEnvironment(), ...(await credentials(false)) },
          stderr: 'pipe',
        });
        transport.stderr?.on('data', (data: Buffer) => log(data.toString().trimEnd()));
        await client.connect(transport, { signal, timeout: longest });
      },
      options.signal && { signal: options.signal },
    );
  } catch (error) {
    await client.close().catch(() => {});
    throw error;
  }
  client.onclose = () => {
    if (!closing) options.onClose?.();
  };

  let known: Set<string> | undefined;
  const tools = async () => {
    const listed = await run((signal) =>
      client.listTools(undefined, { signal, timeout: longest, cacheMode: 'refresh' }),
    );
    const offered = listed.tools.filter(
      ({ name }) => !service.onlyThese || Object.hasOwn(service.tools ?? {}, name),
    );
    known = new Set(offered.map(({ name }) => name));
    return offered.map(({ name, description, inputSchema }): Tool => {
      const facts = service.tools && Object.hasOwn(service.tools, name) && service.tools[name];
      return {
        name,
        description: description ?? '',
        input: inputSchema as Json,
        ...(facts && { facts }),
      };
    });
  };

  return {
    tools,
    async call(tool, input, given = {}) {
      if (!known?.has(tool)) await tools();
      if (!known?.has(tool)) {
        throw new GatewayFailure('not_found', `${service.name} has no tool called "${tool}".`);
      }
      const result = await run(
        (signal) =>
          client.callTool(
            { name: tool, arguments: (input ?? {}) as Record<string, unknown> },
            { signal, timeout: longest },
          ),
        { ...given, tool, input },
      );
      const text = result.content.flatMap((part) => (part.type === 'text' ? [part.text] : []));
      if (result.isError) {
        throw new GatewayFailure('failed', text.join('\n') || 'The tool did not work.');
      }
      if (result.structuredContent !== undefined) return result.structuredContent as Json;
      return result.content.every(({ type }) => type === 'text')
        ? text.join('\n')
        : (result.content as unknown as Json);
    },
    async check() {
      await run((signal) =>
        client.getProtocolEra() === 'modern'
          ? client.discover({ signal, timeout: longest })
          : client.ping({ signal, timeout: longest }),
      );
    },
    async close() {
      closing = true;
      await client.close();
    },
  };
}

/** The MCP library can wrap what we throw. */
function ours(error: unknown): GatewayFailure | undefined {
  for (let at = error, n = 0; at instanceof Error && n < 5; at = at.cause, n++) {
    if (at instanceof GatewayFailure) return at;
  }
  return undefined;
}
