import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  Server,
} from '@modelcontextprotocol/server';
import type { Ask } from './connect.js';
import { GatewayFailure } from './failure.js';
import type { Gateway, Gateways, GatewayTool } from './gateways.js';
import type { Json } from './services.js';
import type { Keep } from './sign-ins.js';

/** One tool of one account. What an agent calls it can change, and this does not. */
export type ToolChoice = Pick<GatewayTool, 'serviceId' | 'accountId' | 'tool'>;

/** Another AI app, or agent, that may use one gateway. */
export interface App {
  id: string;
  name: string;
  gatewayId: string;
  /** The only tools it may use, whatever they do. Without this, those we know just read. */
  tools?: ToolChoice[];
  madeAt: string;
}

/** Not a name that a service can have. */
const place = 'netro:apps';
const hash = (text: string) => createHash('sha256').update(text).digest();

const chosen = (tools: ToolChoice[]): ToolChoice[] =>
  tools.map(({ serviceId, accountId, tool }) => ({
    serviceId,
    ...(accountId !== undefined && { accountId }),
    tool,
  }));

/** A key for each app, which can be cancelled at any time. Only its fingerprint is kept. */
export class AppKeys {
  constructor(private readonly keep: Keep) {}

  /**
   * The key is given only now, and cannot be shown again. `tools` are some of those that
   * `Gateways.tools` gives for this gateway.
   */
  async add(
    name: string,
    gatewayId: string,
    tools?: ToolChoice[],
  ): Promise<{ app: App; key: string }> {
    const app: App = {
      id: randomUUID(),
      name,
      gatewayId,
      ...(tools && { tools: chosen(tools) }),
      madeAt: new Date().toISOString(),
    };
    const key = `netro_${app.id}_${randomBytes(32).toString('base64url')}`;
    const saved = { ...app, hash: hash(key).toString('base64') };
    await this.keep.set(place, app.id, JSON.stringify(saved));
    return { app, key };
  }

  /** Chooses other tools for an app, which keeps its key. */
  async change(id: string, tools: ToolChoice[] | undefined): Promise<void> {
    const saved = await this.keep.get(place, id);
    if (saved === undefined) throw new GatewayFailure('not_found', 'That key was cancelled.');
    const { tools: _, ...rest } = JSON.parse(saved) as App;
    const next = { ...rest, ...(tools && { tools: chosen(tools) }) };
    await this.keep.set(place, id, JSON.stringify(next));
  }

  async list(): Promise<App[]> {
    const found = await Promise.all((await this.keep.names(place)).map((id) => this.read(id)));
    return found.flatMap((one) => (one ? [one.app] : []));
  }

  async cancel(id: string): Promise<void> {
    await this.keep.delete(place, id);
  }

  /** The app a key belongs to. */
  async check(key: string): Promise<App | undefined> {
    const id = /^netro_([0-9a-f-]{36})_/.exec(key)?.[1];
    const found = id === undefined ? undefined : await this.read(id);
    return found && timingSafeEqual(found.hash, hash(key)) ? found.app : undefined;
  }

  private async read(id: string) {
    const saved = await this.keep.get(place, id);
    if (saved === undefined) return undefined;
    const { hash, ...app } = JSON.parse(saved) as App & { hash: string };
    return { app, hash: Buffer.from(hash, 'base64') };
  }
}

export interface OfferOptions {
  gateways: Gateways;
  keys: AppKeys;
  /** Undefined when it is gone. */
  gateway: (id: string) => Promise<Gateway | undefined>;
  /**
   * Whether an app may use a tool. It is asked for the list, without an input, and again for
   * each call. An app with `tools` of its own never gets more than those. Without this, it gets
   * all of those, and an app that has none gets only the tools we know just read.
   */
  allow?: (app: App, tool: GatewayTool, input?: Json) => Promise<boolean>;
  /**
   * Asks the person, on the product's own screen, when a service wants a yes during a call. The
   * other agent never answers for them. Without this, the answer is no.
   */
  ask?: (app: App, ...question: Parameters<Ask>) => ReturnType<Ask>;
  /** For the activity log. */
  onCall?: (app: App, tool: GatewayTool, input: Json, problem?: string) => void;
  /** Something here went wrong, in words for the log. */
  onProblem?: (message: string) => void;
  /** The names this computer is reached by. Without it, only from the computer itself. */
  hosts?: string[];
  version?: string;
}

const isChosen = ({ tools }: App, tool: GatewayTool) =>
  !tools ||
  tools.some(
    (one) =>
      one.serviceId === tool.serviceId &&
      one.accountId === tool.accountId &&
      one.tool === tool.tool,
  );

/**
 * Lets other AI apps use a gateway, as an MCP server. The product decides whether to listen at
 * all, and gives each request to this.
 */
export function offer(options: OfferOptions): (request: Request) => Promise<Response> {
  const { gateways, keys, ask, onCall, version = '0.1.0' } = options;
  const hosts = options.hosts ?? localhostAllowedHostnames();
  const allow = async (app: App, tool: GatewayTool, input?: Json) => {
    if (!isChosen(app, tool)) return false;
    if (options.allow) return options.allow(app, tool, input);
    return app.tools !== undefined || tool.facts?.effect === 'read';
  };

  return async (request) => {
    // A web page open in the browser says where it is from, and an app does not.
    if (request.headers.has('origin')) return new Response('Not for web pages.', { status: 403 });
    const elsewhere = hostHeaderValidationResponse(request, hosts);
    if (elsewhere) return elsewhere;
    const key = /^Bearer +(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const app = key === undefined ? undefined : await keys.check(key);
    const gateway = app && (await options.gateway(app.gatewayId));
    if (!app || !gateway) {
      return new Response('This needs a key.', {
        status: 401,
        headers: { 'WWW-Authenticate': 'Bearer' },
      });
    }

    const handler = createMcpHandler(() => {
      const server = new Server({ name: gateway.name, version }, { capabilities: { tools: {} } });
      server.setRequestHandler('tools/list', async () => {
        const tools = await gateways.tools([gateway]);
        const allowed = await Promise.all(tools.map((tool) => allow(app, tool)));
        return {
          tools: tools
            .filter((_, at) => allowed[at])
            .map(({ name, description, input, facts }) => ({
              name,
              description,
              inputSchema: input as { type: 'object' },
              annotations: { readOnlyHint: facts?.effect === 'read' },
            })),
        };
      });
      server.setRequestHandler('tools/call', async ({ params }, { mcpReq: { signal } }) => {
        const input = (params.arguments ?? {}) as Json;
        let tool: GatewayTool | undefined;
        try {
          tool = await gateways.find([gateway], params.name);
          // The same words as for a tool that is not there.
          if (!(await allow(app, tool)) || !(await allow(app, tool, input))) {
            throw new GatewayFailure('not_found', `There is no tool called "${params.name}".`);
          }
          const result = await gateways.call(tool, input, {
            signal,
            ...(ask && { ask: (...question) => ask(app, ...question) }),
          });
          onCall?.(app, tool, input);
          const text = typeof result === 'string' ? result : JSON.stringify(result);
          return { content: [{ type: 'text', text }] };
        } catch (error) {
          const problem = error instanceof GatewayFailure ? error.message : 'It did not work.';
          if (tool) onCall?.(app, tool, input, problem);
          return { content: [{ type: 'text', text: problem }], isError: true };
        }
      });
      return server;
    });
    return handler.fetch(request);
  };
}
