import {
  connect,
  type CallOptions,
  type Connection,
  type ConnectOptions,
  type Tool,
} from './connect.js';
import { GatewayFailure } from './failure.js';
import type { Json, Service } from './services.js';
import type { SignIns } from './sign-ins.js';

/** A named group of services, each with the account it uses there. */
export interface Gateway {
  id: string;
  name: string;
  services: { serviceId: string; accountId?: string }[];
}

/** A tool as an agent sees it. */
export interface GatewayTool extends Tool {
  serviceId: string;
  accountId?: string;
  /** What the service itself calls it. */
  tool: string;
}

export interface GatewaysOptions extends Pick<
  ConnectOptions,
  'client' | 'questions' | 'folder' | 'timeout'
> {
  /** Every service there is now. */
  services: () => Service[];
  signIns: SignIns;
  /** A service that does not work. The others go on. */
  onProblem?: (serviceId: string, message: string) => void;
  log?: (serviceId: string, message: string) => void;
  /** Milliseconds after which a connection that is not used is closed. */
  idle?: number;
}

interface Open {
  connection: Promise<Connection>;
  busy: number;
  timer?: NodeJS.Timeout;
  tools?: { at: number; list: Promise<Tool[]> };
}

/** How long a list of tools is used before it is asked for again. */
const listTime = 5 * 60 * 1000;
/** How long a service that does not work is left alone, so that it does not slow down the rest. */
const restTime = 30 * 1000;

/** Models handle short names far better than long ones with ids in them. */
const plain = (text: string, most: number) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, most)
    .replace(/^_|_$/g, '');

/**
 * Uses the services of the gateways it is given. Who has which gateway, and whether a call is
 * allowed, is for the product to decide before it calls.
 */
export class Gateways {
  private readonly open = new Map<string, Open>();
  /** What each service had when it last worked, to keep its names while it does not. */
  private readonly last = new Map<string, string[]>();

  private readonly resting = new Map<string, { until: number; error: unknown }>();

  constructor(private readonly options: GatewaysOptions) {}

  /**
   * The tools of these gateways, under names that are theirs alone. If two would get the same
   * name, both get the gateway's name in front. So a name never moves to another account, not
   * even when the first one stops working.
   */
  async tools(gateways: Gateway[]): Promise<GatewayTool[]> {
    const places = new Map<string, { gateway: Gateway; service: Service; accountId?: string }>();
    for (const gateway of gateways) {
      for (const { serviceId, accountId } of gateway.services) {
        const service = this.options.services().find(({ id }) => id === serviceId);
        const key = placeOf(serviceId, accountId);
        if (!service || places.has(key)) continue;
        places.set(key, { gateway, service, ...(accountId !== undefined && { accountId }) });
      }
    }
    const listed = await Promise.all(
      [...places].map(async ([key, { gateway, service, accountId }]) => {
        const at = { gateway, service, accountId };
        try {
          const rest = this.resting.get(key);
          if (rest && rest.until > Date.now()) throw rest.error;
          this.resting.delete(key);
          const tools = await this.list(service, accountId).catch((error: unknown) => {
            this.resting.set(key, { until: Date.now() + restTime, error });
            throw error;
          });
          this.last.set(
            key,
            tools.map(({ name }) => name),
          );
          return tools.map((tool) => ({ ...at, name: tool.name, tool }));
        } catch (error) {
          this.options.onProblem?.(service.id, said(error));
          const names = this.last.get(key) ?? Object.keys(service.tools ?? {});
          return names.map((name) => ({ ...at, name, tool: undefined }));
        }
      }),
    );
    const all = listed.flat();
    const named = toolNames(
      all.map(({ name, gateway, service }) => ({
        tool: name,
        serviceId: service.id,
        gateway: gateway.name,
      })),
    );
    return all.flatMap(({ tool, service, accountId }, at) =>
      tool
        ? [
            {
              ...tool,
              name: named[at]!,
              tool: tool.name,
              serviceId: service.id,
              ...(accountId !== undefined && { accountId }),
            },
          ]
        : [],
    );
  }

  /** One tool by the name an agent uses. What is not in these gateways does not exist. */
  async find(gateways: Gateway[], name: string): Promise<GatewayTool> {
    const found = (await this.tools(gateways)).find((tool) => tool.name === name);
    if (!found) throw new GatewayFailure('not_found', `There is no tool called "${name}".`);
    return found;
  }

  /** Connects to a service afresh, and says how many tools it has, or why it does not work. */
  async check(serviceId: string, accountId?: string): Promise<number> {
    const service = this.options.services().find(({ id }) => id === serviceId);
    if (!service) throw new GatewayFailure('not_found', 'That service is no longer there.');
    await this.close(serviceId, accountId);
    return (await this.list(service, accountId)).length;
  }

  /** Uses a tool that `tools` or `find` gave for this agent. Nothing is ever tried twice. */
  async call(
    { serviceId, accountId, tool }: Pick<GatewayTool, 'serviceId' | 'accountId' | 'tool'>,
    input: Json,
    options?: CallOptions,
  ): Promise<Json> {
    const service = this.options.services().find(({ id }) => id === serviceId);
    if (!service) throw new GatewayFailure('not_found', 'That service is no longer there.');
    return this.use(service, accountId, async ({ connection }) =>
      (await connection).call(tool, input, options),
    );
  }

  /** Closes a service's connections, or those of one account. Do this when either has changed. */
  async close(serviceId?: string, accountId?: string): Promise<void> {
    const meant = (key: string) =>
      serviceId === undefined ||
      (accountId === undefined
        ? key.startsWith(placeOf(serviceId))
        : key === placeOf(serviceId, accountId));
    for (const key of [...this.resting.keys()].filter(meant)) this.resting.delete(key);
    const closing = [...this.open].filter(([key]) => meant(key));
    await Promise.all(closing.map(([key, open]) => this.drop(key, open)));
  }

  private list(service: Service, accountId: string | undefined): Promise<Tool[]> {
    return this.use(service, accountId, async (open) => {
      if (!open.tools || open.tools.at + listTime < Date.now()) {
        const list = open.connection.then((connection) => connection.tools());
        open.tools = { at: Date.now(), list };
        list.catch(() => delete open.tools);
      }
      return open.tools.list;
    });
  }

  /** Each account has a connection of its own, which stays open while it is used. */
  private async use<T>(
    service: Service,
    accountId: string | undefined,
    work: (open: Open) => Promise<T>,
  ): Promise<T> {
    const key = placeOf(service.id, accountId);
    let open = this.open.get(key);
    if (!open) {
      const { signIns, onProblem: _, services: __, idle: ___, log, ...rest } = this.options;
      const made: Open = {
        busy: 0,
        connection: connect(service, {
          ...rest,
          ...(accountId !== undefined && {
            credentials: (renew: boolean) => signIns.credentials(service.id, accountId, renew),
          }),
          ...(log && { log: (message: string) => log(service.id, message) }),
          onClose: () => void this.drop(key, made),
        }),
      };
      // The next try starts afresh.
      made.connection.catch(() => void this.drop(key, made));
      this.open.set(key, made);
      open = made;
    }
    const current = open;
    clearTimeout(current.timer);
    current.busy++;
    try {
      return await work(current);
    } catch (error) {
      // The server may have forgotten this connection, so the next call gets a new one.
      const gone = !(error instanceof GatewayFailure) || error.code === 'unavailable';
      if (gone) void this.drop(key, current, true);
      throw error;
    } finally {
      if (--current.busy === 0) {
        if (this.open.get(key) !== current) void end(current);
        else {
          current.timer = setTimeout(
            () => void this.drop(key, current),
            this.options.idle ?? 10 * 60 * 1000,
          );
          current.timer.unref();
        }
      }
    }
  }

  /** With `gently`, other calls that still use it can finish. */
  private async drop(key: string, open: Open, gently = false): Promise<void> {
    if (this.open.get(key) === open) this.open.delete(key);
    clearTimeout(open.timer);
    if (!gently) await end(open);
  }
}

const placeOf = (serviceId: string, accountId?: string) => `${serviceId} ${accountId ?? ''}`;
const said = (error: unknown) => (error instanceof Error ? error.message : String(error));
const end = async ({ connection }: Open) => {
  await connection.then((one) => one.close()).catch(() => {});
};

/**
 * Short names for tools, in the same order. Give it also the tools of a service that does not work
 * now, so that their names stay taken.
 */
export function toolNames(tools: { tool: string; serviceId: string; gateway: string }[]): string[] {
  return unique(tools, [
    ({ tool }) => plain(tool, 40) || 'tool',
    ({ tool, gateway }) => `${plain(gateway, 20) || 'gateway'}_${plain(tool, 40)}`,
    ({ tool, gateway, serviceId }) =>
      `${plain(gateway, 11) || 'gateway'}_${plain(serviceId, 11)}_${plain(tool, 40)}`,
  ]);
}

/** Gives each item the first of these names that no other item has, and else a number. */
function unique<T>(items: T[], ways: ((item: T) => string)[]): string[] {
  const names: (string | undefined)[] = items.map(() => undefined);
  const taken = new Set<string>();
  for (const way of ways) {
    const tried = items.map((item, at) => (names[at] === undefined ? way(item) : undefined));
    const count = Map.groupBy(tried, (name) => name);
    const won = tried.map((name) => name !== undefined && count.get(name)!.length === 1);
    tried.forEach((name, at) => {
      if (won[at] && !taken.has(name!)) names[at] = name!;
    });
    // One that two wanted stays unused, so that nobody mistakes it for either.
    for (const name of tried) if (name !== undefined) taken.add(name);
  }
  return names.map((name, at) => {
    if (name !== undefined) return name;
    const base = ways.at(-1)!(items[at]!).slice(0, 60);
    let n = 1;
    while (taken.has(`${base}_${n}`)) n++;
    taken.add(`${base}_${n}`);
    return `${base}_${n}`;
  });
}
