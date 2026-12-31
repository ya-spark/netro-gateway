import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import { GatewayFailure } from '../failure.js';
import { type Gateway, Gateways, type GatewayTool } from '../gateways.js';
import { knownServices, otherGateways } from '../known/index.js';
import { listen } from '../listen.js';
import { AppKeys } from '../offer.js';
import { serviceAt } from '../others.js';
import { readService, type Service } from '../services.js';
import { SignIns } from '../sign-ins.js';
import { keepInFolder, readSetup, type Setup, writeSetup } from './folder.js';
import type { Terminal } from './terminal.js';

const help = `Netro Gateway lets agents use your accounts, such as Gmail and GitHub.

  netro-gateway services                     What can be connected
  netro-gateway connect <service>            Connects an account
      --key-file <file>                        The key file that Google needs
      --address <address>                      Where your own n8n is
  netro-gateway connect --url <address> --name <name>
                                             Connects any other MCP server
      --sign-in <page, key or none>            How to get in. Without this, its own page
  netro-gateway disconnect <service>         Forgets an account
  netro-gateway tools                        The tools of what is connected
  netro-gateway add-agent <name>             Makes a key for an agent
      --tools <a,b,c>                          All it may use. Without this, it can only read
  netro-gateway agents                       The agents that have a key
  netro-gateway remove-agent <name>          Cancels a key at once
  netro-gateway start                        Lets agents connect, until you stop it
      --port <number>                          Without this, 8750
      --host <address> --names <a,b>           Lets other computers in, by these names
      --cert <file> --cert-key <file>          The certificate that other computers need
      --plain                                  Without a certificate. Keys can be read on the way

  --gateway <name>   Keeps accounts apart, such as Work and Personal. Works with
                     connect, disconnect, tools and add-agent. Without this, "Main".

Everything is kept in the folder .netro-gateway in your home folder, or in NETRO_GATEWAY_FOLDER.`;

const invalid = (message: string) => new GatewayFailure('invalid', message);
const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

export interface RunOptions {
  folder: string;
  terminal: Terminal;
  /** Ends `start`, and a sign-in that nobody finishes. */
  signal: AbortSignal;
}

/** Runs one command. What goes wrong is thrown, in words for the person. */
export async function run(args: string[], options: RunOptions): Promise<void> {
  const { folder, terminal, signal } = options;
  const { say } = terminal;
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      gateway: { type: 'string', default: 'Main' },
      'key-file': { type: 'string' },
      address: { type: 'string' },
      url: { type: 'string' },
      name: { type: 'string' },
      'sign-in': { type: 'string', default: 'page' },
      tools: { type: 'string' },
      port: { type: 'string', default: '8750' },
      host: { type: 'string' },
      names: { type: 'string' },
      cert: { type: 'string' },
      'cert-key': { type: 'string' },
      plain: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command, what, ...rest] = positionals;
  if (values.help || command === undefined || command === 'help') return say(help);
  if (rest.length > 0)
    throw invalid(`"${rest[0]}" is too much. Put quotes around a name with spaces.`);

  let setup = await readSetup(folder);
  const keep = await keepInFolder(folder);
  const services = () => [...knownServices, ...setup.services];
  const signIns = new SignIns({ keep, services, name: 'Netro Gateway' });
  const keys = new AppKeys(keep);
  const problems: string[] = [];
  const gateways = new Gateways({
    services,
    signIns,
    questions: true,
    onProblem: (serviceId, message) =>
      command === 'start' ? say(`${serviceId}: ${message}`) : problems.push(message),
  });
  const nameOf = (serviceId: string) =>
    services().find(({ id }) => id === serviceId)?.name ?? serviceId;
  const wanted = () => setup.gateways.find(({ name }) => same(name, values.gateway));
  const needGateway = (): Gateway => {
    const found = wanted();
    if (!found) throw invalid(`Nothing is connected in "${values.gateway}" yet.`);
    return found;
  };
  const change = async (next: Setup) => {
    await writeSetup(folder, next);
    setup = next;
  };
  const toolsOf = async (gateway: Gateway): Promise<GatewayTool[]> => {
    const tools = await gateways.tools([gateway]);
    for (const problem of problems.splice(0)) say(problem);
    return tools;
  };

  const connect = async () => {
    const { service, added } = describe(what, values, services());
    const gateway = wanted() ?? { id: randomUUID(), name: values.gateway, services: [] };
    if (gateway.services.some(({ serviceId }) => serviceId === service.id)) {
      throw invalid(
        `${service.name} is already connected in "${gateway.name}". Disconnect it first, or use another --gateway.`,
      );
    }
    // Only kept once it works.
    const before = setup;
    if (added) setup = { ...setup, services: [...setup.services, service] };
    let accountId: string | undefined;
    try {
      accountId = await signIn(service);
      const link = { serviceId: service.id, ...(accountId !== undefined && { accountId }) };
      const tools = await gateways.tools([{ ...gateway, services: [link] }]);
      if (problems.length > 0) throw new GatewayFailure('failed', problems.join('\n'));
      const next = { ...gateway, services: [...gateway.services, link] };
      await change({
        ...setup,
        gateways: [...setup.gateways.filter(({ id }) => id !== gateway.id), next],
      });
      say(`${service.name} is connected in "${gateway.name}", with ${tools.length} tools.`);
    } catch (error) {
      if (accountId !== undefined) await signIns.forget(service.id, accountId);
      setup = before;
      throw error;
    }
  };

  const signIn = async (service: Service): Promise<string | undefined> => {
    const way = service.signIn;
    if (!way) return undefined;
    if ('key' in way) {
      if (way.key.setupUrl) say(`Make a key at ${way.key.setupUrl}`);
      return signIns.addKey(service.id, await terminal.secret('Paste the key: '));
    }
    if ('oauth' in way) {
      if (values['key-file'] !== undefined) {
        await signIns.setClient(service.id, await fileText(values['key-file']), '/callback');
      } else if (!(await signIns.hasClient(service.id))) {
        throw invalid(
          `${service.name} needs a key file first. Make one at ${way.oauth.setupUrl ?? 'its website'}\nThen add --key-file and the name of the file.`,
        );
      }
    }
    return signInOnPage(signIns, service, say, signal);
  };

  const disconnect = async () => {
    if (what === undefined) throw invalid('Say which service to disconnect.');
    const gateway = needGateway();
    const link = gateway.services.find(({ serviceId }) =>
      [serviceId, nameOf(serviceId)].some((name) => same(name, what)),
    );
    if (!link) throw invalid(`"${what}" is not connected in "${gateway.name}".`);
    const name = nameOf(link.serviceId);
    // The gateway stays, also when it is empty, because agents can have a key for it.
    const left = { ...gateway, services: gateway.services.filter((one) => one !== link) };
    const all = setup.gateways.map((one) => (one.id === gateway.id ? left : one));
    // Its description goes last, because cancelling the sign-in needs it.
    await change({ ...setup, gateways: all });
    if (link.accountId !== undefined) await signIns.forget(link.serviceId, link.accountId);
    const isUsed = all.some((one) => one.services.some((o) => o.serviceId === link.serviceId));
    if (!isUsed) {
      await change({
        ...setup,
        services: setup.services.filter(({ id }) => id !== link.serviceId),
      });
    }
    say(`${name} is no longer connected in "${gateway.name}".`);
  };

  const addAgent = async () => {
    if (what === undefined) throw invalid('Give the agent a name.');
    if ((await keys.list()).some(({ name }) => same(name, what))) {
      throw invalid(`There is already an agent called "${what}". Remove it first.`);
    }
    const gateway = needGateway();
    let chosen: GatewayTool[] | undefined;
    if (values.tools !== undefined) {
      const tools = await toolsOf(gateway);
      chosen = listOf(values.tools).map((name) => {
        const tool = tools.find((one) => one.name === name);
        if (!tool) throw invalid(`There is no tool called "${name}". See "netro-gateway tools".`);
        return tool;
      });
      if (chosen.length === 0) throw invalid('Name at least one tool after --tools.');
    }
    const { key } = await keys.add(what, gateway.id, chosen);
    say(
      `"${what}" may use ${chosen ? chosen.map(({ name }) => name).join(', ') : `what only reads in "${gateway.name}"`}.`,
    );
    say(`Its key, which is shown only now:\n\n${key}\n`);
    say('Give it to the agent as the header "Authorization: Bearer <key>".');
  };

  const agents = async () => {
    const all = await keys.list();
    if (all.length === 0) return say('No agent has a key yet.');
    for (const { name, gatewayId, tools } of all) {
      const gateway = setup.gateways.find(({ id }) => id === gatewayId);
      const may = tools?.map(({ serviceId, tool }) => `${serviceId}: ${tool}`).join(', ');
      say(`${name} ("${gateway?.name}"): ${may ?? 'only reads'}`);
    }
  };

  const removeAgent = async () => {
    const found = (await keys.list()).filter(({ name }) => what !== undefined && same(name, what));
    if (found.length === 0) throw invalid(`There is no agent called "${what ?? ''}".`);
    for (const { id } of found) await keys.cancel(id);
    say(`The key of "${what}" no longer works.`);
  };

  const start = async () => {
    const port = Number(values.port);
    if (!/^\d+$/.test(values.port) || port > 65535) throw invalid('That is not a port number.');
    const { cert, 'cert-key': certKey, host, names, plain } = values;
    if ((cert === undefined) !== (certKey === undefined)) {
      throw invalid('--cert and --cert-key belong together.');
    }
    if (host !== undefined && names === undefined) {
      throw invalid('Say in --names by which names or addresses other computers reach this one.');
    }
    const { confirm } = terminal;
    const listening = await listen({
      gateways,
      keys,
      gateway: async (id) => {
        setup = await readSetup(folder);
        return setup.gateways.find((one) => one.id === id);
      },
      port,
      plain,
      ...(host !== undefined && { host }),
      ...(names !== undefined && { hosts: listOf(names) }),
      ...(cert !== undefined &&
        certKey !== undefined && {
          tls: { cert: await fileText(cert), key: await fileText(certKey) },
        }),
      ...(confirm && {
        ask: async (app, { service, tool, input, message, fields }, stop) => {
          const { required } = fields as { required?: string[] };
          if (required?.length) {
            say(`${service.name} wanted ${required.join(', ')} filled in, which this cannot do.`);
            return undefined;
          }
          const about = `\n${app.name} wants to use ${service.name}: ${tool}\n${JSON.stringify(input, null, 2)}\n${service.name} asks: ${message}`;
          return (await confirm(about, stop)) ? {} : undefined;
        },
      }),
      onCall: ({ name }, { serviceId, tool }, _input, problem) =>
        say(
          `${new Date().toISOString()} ${name} used ${serviceId}: ${tool}${problem === undefined ? '' : `, which did not work: ${problem}`}`,
        ),
      onProblem: say,
    });
    try {
      say(`Agents can connect to ${listening.url}`);
      if (!confirm) say('Nobody can be asked here, so what a service asks about is refused.');
      if (!signal.aborted) {
        await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }));
      }
    } finally {
      await listening.close();
    }
  };

  const commands: Record<string, () => Promise<void> | void> = {
    connect,
    disconnect,
    start,
    agents,
    'add-agent': addAgent,
    'remove-agent': removeAgent,
    services: () => {
      for (const { id, description } of [...knownServices, ...otherGateways]) {
        say(`${id}: ${description}`);
      }
    },
    tools: async () => {
      for (const { name, serviceId, facts } of await toolsOf(needGateway())) {
        say(`${name} (${nameOf(serviceId)}, ${facts?.effect ?? 'not checked'})`);
      }
    },
  };
  const chosen = Object.hasOwn(commands, command) ? commands[command] : undefined;
  if (!chosen) throw invalid(`There is no command "${command}". See "netro-gateway help".`);
  try {
    await chosen();
  } finally {
    await gateways.close();
  }
}

const listOf = (text: string) =>
  text
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '');

const fileText = (file: string) =>
  readFile(file, 'utf8').catch(() => {
    throw invalid(`The file ${file} cannot be read.`);
  });

/** What to connect to, and whether its description has to be kept. */
function describe(
  what: string | undefined,
  values: { url?: string; name?: string; address?: string; 'sign-in': string },
  services: Service[],
): { service: Service; added: boolean } {
  if (values.url !== undefined) {
    if (what !== undefined) throw invalid('Give a service or --url, not both.');
    const { name, url, 'sign-in': way } = values;
    if (name === undefined) throw invalid('Give it a name with --name.');
    const ways: Record<string, Service['signIn']> = {
      page: { ask: true },
      key: { key: { name: 'Authorization', prefix: 'Bearer ' } },
      none: undefined,
    };
    if (!Object.hasOwn(ways, way)) throw invalid('--sign-in is page, key or none.');
    const signIn = ways[way];
    const id = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    if ([...services, ...otherGateways].some((one) => one.id === id)) {
      throw invalid(`There is already a service called "${name}". Choose another name.`);
    }
    const made = { id, name, description: name, server: { url }, ...(signIn && { signIn }) };
    return { service: readService(made), added: true };
  }
  if (what === undefined) throw invalid('Say what to connect. See "netro-gateway services".');
  const other = otherGateways.find(({ id }) => same(id, what));
  if (other) {
    const known = services.find(({ id }) => id === other.id);
    if (known && values.address === undefined) return { service: known, added: false };
    if (known)
      throw invalid(`${other.name} is already there. Disconnect it to change its address.`);
    if (values.address === undefined) {
      throw invalid(`Say where it is with --address, such as ${other.example}`);
    }
    return { service: serviceAt(other, values.address, other.id), added: true };
  }
  const known = services.find(({ id }) => same(id, what));
  if (!known) throw invalid(`There is no service "${what}". See "netro-gateway services".`);
  return { service: known, added: false };
}

/** Receives the browser on this computer when the person has signed in. */
async function signInOnPage(
  signIns: SignIns,
  service: Service,
  say: (text: string) => void,
  stop: AbortSignal,
): Promise<string> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(10 * 60 * 1000)]);
  const done = Promise.withResolvers<string>();
  const giveUp = () =>
    done.reject(new GatewayFailure('failed', 'The sign-in was not finished. Start it again.'));
  signal.addEventListener('abort', giveUp, { once: true });
  // It is waited for below, and can fail before that.
  done.promise.catch(() => {});

  let expected: string | undefined;
  const server = createServer((request, response) => {
    const url = URL.parse(request.url ?? '', 'http://127.0.0.1');
    const state = url?.searchParams.get('state');
    // Anything else on this computer can also reach this address.
    if (url?.pathname !== '/callback' || !state || state !== expected) {
      response.writeHead(404).end();
      return;
    }
    const code = url.searchParams.get('code');
    const iss = url.searchParams.get('iss') ?? undefined;
    const finished = code
      ? signIns.finish(state, code, iss).then(({ accountId }) => accountId)
      : Promise.reject(new GatewayFailure('not_allowed', 'The sign-in was refused.'));
    finished.then(done.resolve, done.reject);
    const page = (text: string) =>
      response.writeHead(200, { 'Content-Type': 'text/plain', Connection: 'close' }).end(text);
    finished.then(
      () => page('You are signed in. You can close this page.'),
      () => page('That did not work. See the window where you started it.'),
    );
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    const { url, state } = await signIns.start(service.id, `http://127.0.0.1:${port}/callback`);
    expected = state;
    say(`Open this page on this computer to sign in to ${service.name}:\n\n${url}\n`);
    return await done.promise;
  } finally {
    signal.removeEventListener('abort', giveUp);
    server.close();
  }
}
