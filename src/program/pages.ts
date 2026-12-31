import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readCookie, standard, writeCookie } from '#auth';
import type { SignInState } from '@netro-auth/core/pages';
import { z } from 'zod';
import { GatewayFailure } from '../failure.js';
import { readData } from '../files.js';
import type { GatewayTool } from '../gateways.js';
import { otherGateways } from '../known/index.js';
import type {
  AgentKeyView,
  GatewayView,
  OfferedTool,
  OtherView,
  PythonToolView,
  ServerView,
  ToolEffect,
} from '../pages/views.js';
import { findPython } from '../python/run.js';
import { pythonServiceId } from '../python/tools.js';
import { website } from '../python/website.js';
import type { Effect, Json } from '../services.js';
import { answer } from '../web.js';
import { otherAt, serverAt } from './add.js';
import type { Home } from './home.js';
import type { Owner } from './owner.js';

const text = z.string().trim().min(1).max(2000);
const name = z.string().trim().min(1).max(60);
const effect = z.enum(['read', 'change', 'run', 'erase']);
const code = z.string().max(200_000);
const most = 500_000;
const password = z.string().max(200);
const signInShape = z.object({ username: z.string().max(200).exactOptional(), password });
const changeShape = z.object({ current: password.exactOptional(), password });

/** The pages know four kinds, and show every other as the nearest one that is not less. */
const shown: Record<Effect, ToolEffect> = {
  read: 'read',
  draft: 'change',
  change: 'change',
  delete: 'change',
  send: 'run',
  post: 'run',
  run: 'run',
  spend: 'erase',
  erase: 'erase',
};

const kinds: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
};

export interface PagesOptions {
  home: Home;
  /** Where other agents connect, to show it. */
  agentsUrl: string;
  port: number;
  /** The files that a browser loads. */
  site?: string;
  /** What went wrong last with a service, while its tools were listed. */
  problemOf: (serviceId: string) => string | undefined;
  onProblem: (message: string) => void;
}

type Work = (at: {
  id: string;
  query: URLSearchParams;
  body: unknown;
  host: string;
  signal: AbortSignal;
}) => Promise<unknown>;

/**
 * The pages for the person, for a browser on this computer only. Whoever is in can use every
 * account and run code, so nothing is there without the password.
 */
export async function openPages(options: PagesOptions) {
  const { home, port, onProblem } = options;
  const site = options.site ?? fileURLToPath(new URL('./site/', import.meta.url));
  const routes = work(options);
  let own = port;

  const respond = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const host = request.headers.get('host') ?? '';
    // Another website can point its own name here, but the browser still sends that name.
    if (![`127.0.0.1:${own}`, `localhost:${own}`].includes(host)) return plain(403);
    const origin = request.headers.get('origin');
    if (origin !== null && origin !== `http://${host}`) return plain(403);
    const { pathname, searchParams: query } = url;
    const cookie = `netro_gateway_${own}`;

    if (request.method === 'GET') {
      // It comes from another website, so without the cookie. Its one-time value is enough.
      if (pathname === '/api/oauth/callback') return routes.finish(query);
      const file =
        pathname === '/' ? 'index.html' : /^\/(assets\/[\w-]+\.\w+)$/.exec(pathname)?.[1];
      const data = file === undefined ? undefined : await readData(join(site, file));
      const kind = kinds[file?.split('.').at(-1) ?? ''];
      if (data && kind) {
        return new Response(new Uint8Array(data), { headers: { 'Content-Type': kind } });
      }
    }

    const token = readCookie(request.headers.get('cookie'), cookie);
    try {
      if (pathname.startsWith('/api/auth')) {
        return await door(home.owner, `${request.method} ${pathname}`, request, cookie, token);
      }
      const session = await home.owner.sessions.find(token);
      if (!session || session.mustChange) return refuse(401, 'Sign in first.');
      for (const [method, pattern, run] of routes.all) {
        const found = method === request.method && pattern.exec(pathname);
        if (!found) continue;
        const body = await bodyOf(request);
        await home.refresh();
        const id = decodeURIComponent(found[1] ?? '');
        const result = await run({ id, query, body, host, signal: request.signal });
        return Response.json(result ?? {});
      }
    } catch (error) {
      const known = messageOf(error);
      if (known !== undefined) return refuse(400, known);
      onProblem(error instanceof Error ? error.message : String(error));
      return refuse(500, 'Something went wrong.');
    }
    return refuse(404, 'There is nothing here.');
  };

  const server = createServer((request, response) => {
    answer(
      async (asked) => {
        const result = await respond(asked);
        const { headers } = result;
        headers.set(
          'Content-Security-Policy',
          "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        );
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set('Referrer-Policy', 'no-referrer');
        headers.set('Cache-Control', 'no-store');
        return result;
      },
      request,
      response,
    ).catch(() => response.destroy());
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      const why = error.code === 'EADDRINUSE' ? 'something else uses it' : error.message;
      reject(new GatewayFailure('unavailable', `Cannot open the pages on port ${port}: ${why}.`));
    });
    server.listen(port, '127.0.0.1', resolve);
  });
  own = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${own}`,
    close: async () => {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
}

/** Signing in, which is all that works without being signed in. */
async function door(
  owner: Owner,
  asked: string,
  request: Request,
  cookie: string,
  token: string,
): Promise<Response> {
  // Always without `Secure`, because the pages are only on this computer.
  const enter = (token: string) =>
    Response.json({}, { headers: { 'Set-Cookie': writeCookie(cookie, token, false) } });
  const no = ({ refused, retryAfter }: { refused: string; retryAfter?: number }) =>
    retryAfter === undefined
      ? refuse(401, refused)
      : refuse(429, refused, { 'Retry-After': `${retryAfter}` });
  switch (asked) {
    case 'GET /api/auth': {
      const session = await owner.sessions.find(token);
      const state: SignInState = {
        signedIn: session !== undefined,
        mustChange: session?.mustChange === true,
        ...(!session &&
          (await owner.isStandard()) && {
            hint: `First time here? The username is "${standard.username}" and the password is "${standard.password}". You then choose your own.`,
          }),
      };
      return Response.json(state);
    }
    case 'POST /api/auth/sign-in': {
      const result = await owner.check(signInShape.parse(await bodyOf(request)));
      return result.ok ? enter(await owner.newSession(result.mustChange)) : no(result);
    }
    case 'POST /api/auth/sign-out':
      await owner.sessions.end(token);
      return enter('');
    /** Asks for the password now, so that an open browser is not enough to change it. */
    case 'POST /api/auth/password': {
      const session = await owner.sessions.find(token);
      if (!session) return refuse(401, 'Sign in first.');
      const wanted = changeShape.parse(await bodyOf(request));
      // Otherwise it was typed a moment ago.
      if (!session.mustChange) {
        const result = await owner.check({ password: wanted.current ?? '' });
        if (!result.ok) return no(result);
      }
      await owner.setPassword(wanted.password);
      return enter(await owner.newSession());
    }
    default:
      return refuse(404, 'There is nothing here.');
  }
}

const refuse = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ message }, { status, headers });
const plain = (status: number) => new Response('This is not allowed here.', { status });

function messageOf(error: unknown): string | undefined {
  if (error instanceof GatewayFailure) return error.message;
  if (error instanceof z.ZodError) return `That is not right: ${z.prettifyError(error)}`;
  return undefined;
}

async function bodyOf(request: Request): Promise<unknown> {
  if (request.method === 'GET' || !request.body) return undefined;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.length;
    if (size > most) throw new GatewayFailure('invalid', 'That is too much.');
    chunks.push(chunk);
  }
  if (size === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new GatewayFailure('invalid', 'That is not JSON.');
  }
}

/** What each address does. */
function work({ home, agentsUrl, problemOf }: PagesOptions) {
  const { signIns, keys, gateways, python } = home;
  /** Which gateway a sign-in is for. */
  const waiting = new Map<string, string>();
  const isAdded = (id: string) => home.setup.services.some((one) => one.id === id);
  const needAdded = (id: string) => {
    if (!isAdded(id)) throw new GatewayFailure('not_found', 'That server was not added by you.');
  };
  const gatewayOf = (query: URLSearchParams, serviceId: string) => {
    const gateway = home.gateway(query.get('gatewayId') ?? '');
    if (!gateway.services.some((one) => one.serviceId === serviceId)) {
      throw new GatewayFailure('invalid', 'Switch it on in the gateway first.');
    }
    return gateway;
  };
  const freeName = (wanted: string, id?: string) => {
    const isTaken = home.setup.gateways.some(
      (one) => one.id !== id && one.name.toLowerCase() === wanted.toLowerCase(),
    );
    if (isTaken) throw new GatewayFailure('invalid', `There is already a gateway "${wanted}".`);
    return wanted;
  };
  /** There is always one to start with. */
  const first = async () => {
    // What is there from the start is on in the first one.
    const services = (await python.list()).flatMap(({ name, live }) =>
      name === website.name && live ? [{ serviceId: pythonServiceId(name) }] : [],
    );
    await home.change((setup) =>
      setup.gateways.length > 0
        ? setup
        : { ...setup, gateways: [{ id: randomUUID(), name: 'Main', services }] },
    );
    return home.setup.gateways[0]!;
  };
  const choose = async (gatewayId: string, names: string[] | undefined) => {
    if (!names) return undefined;
    const tools = await gateways.tools([home.gateway(gatewayId)]);
    return names.map((name): GatewayTool => {
      const tool = tools.find((one) => one.name === name);
      if (!tool) throw new GatewayFailure('not_found', `There is no tool called "${name}" now.`);
      return tool;
    });
  };

  const servers = async (): Promise<ServerView[]> => {
    const links = home.setup.gateways.flatMap(({ services }) => services);
    const connected = new Set(
      links.flatMap(({ serviceId, accountId }) => (accountId === undefined ? [] : [serviceId])),
    );
    const customTools = await python.list();
    return Promise.all(
      home.services().map(async (service): Promise<ServerView> => {
        const { id, name, description, signIn } = service;
        const otherGateway = home.setup.others[id];
        const view: ServerView = {
          id,
          name,
          description,
          added: isAdded(id),
          ...(otherGateway !== undefined && { otherGateway }),
          tools: Object.entries(service.tools ?? {}).map(([name, { effect }]) => ({
            name,
            description: '',
            effect: shown[effect],
          })),
        };
        const custom = customTools.find((tool) => pythonServiceId(tool.name) === id);
        if (custom) view.customTool = custom.name;
        if (signIn) {
          const spec = 'oauth' in signIn ? signIn.oauth : 'key' in signIn ? signIn.key : undefined;
          view.signIn = {
            kind: 'oauth' in signIn ? 'oauth' : 'key' in signIn ? 'key' : 'ask',
            hasKey: !('oauth' in signIn) || (await signIns.hasClient(id)),
            connected: connected.has(id),
            ...(spec?.setupUrl !== undefined && { setupUrl: spec.setupUrl }),
          };
        }
        if (!view.added) return view;
        const link = links.find((one) => one.serviceId === id) ?? { serviceId: id };
        const tools = await gateways.tools([{ id, name, services: [link] }]);
        view.tools = tools.map(({ tool, description, facts }) => ({
          name: tool,
          description,
          ...(facts && { effect: shown[facts.effect] }),
        }));
        const problem = tools.length === 0 ? problemOf(id) : undefined;
        if (problem !== undefined) view.problem = problem;
        return view;
      }),
    );
  };

  const gatewayShape = z.object({
    id: z.string().optional(),
    name,
    tools: z
      .array(z.object({ pluginId: z.string(), keys: z.record(z.string(), z.string()).default({}) }))
      .max(50),
  });
  const saveGateway: Work = async ({ body }) => {
    const { id = randomUUID(), name, tools } = gatewayShape.parse(body);
    const before = home.setup.gateways.find((one) => one.id === id);
    freeName(name, id);
    const services = [];
    for (const { pluginId, keys } of tools) {
      const link = before?.services.find(({ serviceId }) => serviceId === pluginId);
      // A tool in Python that is not offered now stays where it was.
      if (!link) home.service(pluginId);
      let accountId = link?.accountId;
      if (Object.keys(keys).length > 0) {
        needAdded(pluginId);
        accountId = await signIns.add(pluginId, keys);
      }
      services.push({ serviceId: pluginId, ...(accountId !== undefined && { accountId }) });
    }
    const next = { id, name, services };
    await home.change((setup) => ({
      ...setup,
      gateways: before
        ? setup.gateways.map((one) => (one.id === id ? next : one))
        : [...setup.gateways, next],
    }));
  };

  const toolView = ({
    name,
    code,
    effect,
    live,
  }: Awaited<ReturnType<typeof python.list>>[number]): PythonToolView => ({
    name,
    serverId: pythonServiceId(name),
    code,
    effect: shown[effect],
    isLive: live !== undefined,
    isChanged: live !== undefined && (live.code !== code || live.effect !== effect),
  });

  const all: [string, RegExp, Work][] = [
    ['GET', /^\/api\/servers$/, servers],
    [
      'GET',
      /^\/api\/gateways$/,
      async (): Promise<GatewayView[]> => {
        await first();
        return home.setup.gateways.map(({ id, name, services }, at) => ({
          id,
          name,
          isDefault: at === 0,
          tools: services.map(({ serviceId, accountId }) => ({
            pluginId: serviceId,
            ...(accountId !== undefined && { signInId: accountId }),
          })),
        }));
      },
    ],
    ['PUT', /^\/api\/gateways$/, saveGateway],
    [
      'DELETE',
      /^\/api\/gateways\/([^/]+)$/,
      async ({ id }) => {
        home.gateway(id);
        if (home.setup.gateways[0]?.id === id) {
          throw new GatewayFailure('invalid', 'The first gateway cannot be deleted.');
        }
        // Keys for something that is gone would only confuse.
        for (const app of await keys.list()) if (app.gatewayId === id) await keys.cancel(app.id);
        await home.change((setup) => ({
          ...setup,
          gateways: setup.gateways.filter((one) => one.id !== id),
        }));
      },
    ],
    [
      'GET',
      /^\/api\/gateways\/([^/]+)\/offered$/,
      async ({ id }): Promise<OfferedTool[]> =>
        (await gateways.tools([home.gateway(id)])).map(
          ({ name, description, serviceId, facts }) => ({
            name,
            description,
            service: home.service(serviceId).name,
            reads: facts?.effect === 'read',
          }),
        ),
    ],
    [
      'GET',
      /^\/api\/other-gateways$/,
      async (): Promise<OtherView[]> =>
        otherGateways.map(({ id, name, description, example }) => ({
          id,
          name,
          description,
          example,
        })),
    ],
    [
      'POST',
      /^\/api\/other-gateways$/,
      async ({ body }) => {
        const {
          otherGateway,
          name: called,
          url,
        } = z.object({ otherGateway: text, name, url: text }).parse(body);
        const service = otherAt(otherGateway, called, url, home.services());
        freeName(called);
        await home.change((setup) => ({
          services: [...setup.services, service],
          others: { ...setup.others, [service.id]: otherGateway },
          gateways: [
            ...setup.gateways,
            { id: randomUUID(), name: called, services: [{ serviceId: service.id }] },
          ],
        }));
      },
    ],
    [
      'POST',
      /^\/api\/servers$/,
      async ({ body }) => {
        const { name: called, url } = z.object({ name, url: text }).parse(body);
        const service = serverAt(called, url, { ask: true }, home.services());
        await home.change((setup) => ({ ...setup, services: [...setup.services, service] }));
        return { id: service.id };
      },
    ],
    [
      'DELETE',
      /^\/api\/servers\/([^/]+)$/,
      async ({ id }) => {
        needAdded(id);
        await home.remove(id);
      },
    ],
    [
      'PUT',
      /^\/api\/servers\/([^/]+)\/effect$/,
      async ({ id, body }) => {
        needAdded(id);
        const { tool, effect: said } = z.object({ tool: text, effect }).parse(body);
        await home.change((setup) => ({
          ...setup,
          services: setup.services.map((one) =>
            one.id === id
              ? { ...one, tools: { ...one.tools, [tool]: { ...one.tools?.[tool], effect: said } } }
              : one,
          ),
        }));
      },
    ],
    [
      'PUT',
      /^\/api\/servers\/([^/]+)\/account-key$/,
      async ({ id, body, query }) => {
        const { key } = z.object({ key: text }).parse(body);
        const gateway = gatewayOf(query, id);
        await home.link(gateway.id, id, await signIns.addKey(id, key));
      },
    ],
    [
      'PUT',
      /^\/api\/servers\/([^/]+)\/key$/,
      async ({ id, body }) => {
        const { file } = z.object({ file: z.string().max(10_000) }).parse(body);
        await signIns.setClient(id, file, '/api/oauth/callback');
      },
    ],
    [
      'PUT',
      /^\/api\/servers\/([^/]+)\/app$/,
      async ({ id, body }) => {
        const app = z.object({ id: text, secret: z.string().max(500).optional() }).parse(body);
        await signIns.setApp(id, app.id, app.secret);
      },
    ],
    [
      'POST',
      /^\/api\/servers\/([^/]+)\/sign-in$/,
      async ({ id, query, host }) => {
        const gateway = gatewayOf(query, id);
        const { url, state } = await signIns.start(id, `http://${host}/api/oauth/callback`);
        // Those that nobody finished are not kept forever.
        if (waiting.size >= 100) waiting.delete(waiting.keys().next().value!);
        waiting.set(state, gateway.id);
        return { url };
      },
    ],
    // Nothing else is kept here that came from an account.
    ['GET', /^\/api\/servers\/([^/]+)\/saved$/, async () => ({ chats: [], memories: [] })],
    [
      'POST',
      /^\/api\/servers\/([^/]+)\/disconnect$/,
      async ({ id, query }) => home.link(gatewayOf(query, id).id, id),
    ],
    [
      'POST',
      /^\/api\/servers\/([^/]+)\/check$/,
      async ({ id, query }) => {
        const link = gatewayOf(query, id).services.find(({ serviceId }) => serviceId === id);
        return { tools: await gateways.check(id, link?.accountId) };
      },
    ],

    [
      'GET',
      /^\/api\/agent-keys$/,
      async (): Promise<{ url: string; agents: AgentKeyView[] }> => {
        const agents = await keys.list();
        return {
          url: agentsUrl,
          agents: await Promise.all(
            agents.map(async ({ id, name, gatewayId, tools }) => {
              const gateway = home.setup.gateways.find((one) => one.id === gatewayId);
              const now = tools && gateway ? await gateways.tools([gateway]) : [];
              return {
                id,
                name,
                gatewayId,
                gateway: gateway?.name ?? '',
                ...(tools && {
                  // Under the names that agents see now.
                  tools: now
                    .filter((tool) =>
                      tools.some(
                        (one) =>
                          one.tool === tool.tool &&
                          one.serviceId === tool.serviceId &&
                          one.accountId === tool.accountId,
                      ),
                    )
                    .map(({ name }) => name),
                }),
              };
            }),
          ),
        };
      },
    ],
    [
      'POST',
      /^\/api\/agent-keys$/,
      async ({ body }) => {
        const wanted = z
          .object({ name, gatewayId: text, tools: z.array(text).min(1).optional() })
          .parse(body);
        const all = await keys.list();
        if (all.some((one) => one.name.toLowerCase() === wanted.name.toLowerCase())) {
          throw new GatewayFailure('invalid', `There is already an agent "${wanted.name}".`);
        }
        const { id } = home.gateway(wanted.gatewayId);
        const { key } = await keys.add(wanted.name, id, await choose(id, wanted.tools));
        return { key };
      },
    ],
    [
      'PUT',
      /^\/api\/agent-keys\/([^/]+)$/,
      async ({ id, body }) => {
        const { tools } = z.object({ tools: z.array(text).min(1).optional() }).parse(body);
        const app = (await keys.list()).find((one) => one.id === id);
        if (!app) throw new GatewayFailure('not_found', 'That key was cancelled.');
        await keys.change(id, await choose(app.gatewayId, tools));
      },
    ],
    ['DELETE', /^\/api\/agent-keys\/([^/]+)$/, async ({ id }) => keys.cancel(id)],

    [
      'GET',
      /^\/api\/python-tools$/,
      async () => ({
        hasPython: (await findPython()) !== undefined,
        tools: (await python.list()).map(toolView),
      }),
    ],
    [
      'PUT',
      /^\/api\/python-tools\/([^/]+)$/,
      async ({ id, body }) => {
        const wanted = z.object({ code, effect, isNew: z.boolean().default(false) }).parse(body);
        if (wanted.isNew && (await python.get(id))) {
          throw new GatewayFailure('invalid', `There is already a tool called "${id}".`);
        }
        await python.save(id, wanted.code, wanted.effect);
      },
    ],
    [
      'POST',
      /^\/api\/python-tools\/([^/]+)\/test$/,
      async ({ id, body, signal }) => {
        const given = z.object({ code, input: z.record(z.string(), z.json()) }).parse(body);
        return python.test(id, given.code, given.input as Json, signal);
      },
    ],
    [
      'POST',
      /^\/api\/python-tools\/([^/]+)\/deploy$/,
      async ({ id, query }) => {
        const wasLive = (await python.get(id))?.live !== undefined;
        const wanted = query.get('gatewayId');
        const gateway = wanted === null ? await first() : home.gateway(wanted);
        await python.deploy(id);
        await home.refresh();
        // From then on, the person switches it on and off themselves.
        if (!wasLive) await home.link(gateway.id, pythonServiceId(id));
      },
    ],
    [
      'POST',
      /^\/api\/python-tools\/([^/]+)\/withdraw$/,
      async ({ id }) => {
        await python.withdraw(id);
        await home.refresh();
      },
    ],
    [
      'DELETE',
      /^\/api\/python-tools\/([^/]+)$/,
      async ({ id }) => {
        await home.remove(pythonServiceId(id));
        await python.delete(id);
        await home.refresh();
      },
    ],
  ];

  /** Where a sign-in page sends the person back. */
  const finish = async (query: URLSearchParams): Promise<Response> => {
    const back = (ended = '') =>
      new Response(null, { status: 303, headers: { Location: `/#/gateways${ended}` } });
    const state = query.get('state') ?? '';
    const code = query.get('code');
    const gatewayId = waiting.get(state);
    waiting.delete(state);
    if (gatewayId === undefined) return back('/sign-in-failed');
    if (!code) return back('/sign-in-refused');
    try {
      const iss = query.get('iss') ?? undefined;
      const { serviceId, accountId } = await signIns.finish(state, code, iss);
      await home.refresh();
      await home.link(gatewayId, serviceId, accountId);
      return back();
    } catch (error) {
      const isAway = error instanceof GatewayFailure && error.code === 'unavailable';
      return back(isAway ? '/sign-in-unreachable' : '/sign-in-failed');
    }
  };
  return { all, finish };
}
