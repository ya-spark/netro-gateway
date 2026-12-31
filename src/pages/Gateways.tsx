import { createContext, type FormEvent, type ReactNode, useContext, useState } from 'react';
import { call, useLoaded, useWork } from './call.js';
import { Fold } from './Fold.js';
import type { AgentView, GatewayView, OtherView, ServerView } from './views.js';
import { words } from './words.js';

/** What differs between the products that show these pages. */
interface HostOptions {
  /** The product's own agents, if it has any. */
  agents?: AgentView[] | undefined;
  /** The page of one of them. */
  linkTo?: ((agentId: string) => string) | undefined;
  /** Whether an MCP server can also be a command on this computer. */
  commands?: boolean | undefined;
  /** The steps to get what a service needs, laid out, if there are any. */
  guide?: ((serviceId: string) => ReactNode) | undefined;
}

export interface GatewayPagesProps extends HostOptions {
  /** How a sign-in ended, such as "sign-in-refused". */
  ended?: string | undefined;
  /** Says under the title how agents get a gateway here. */
  note?: string | undefined;
  /** More of the product's own, at the end. */
  children?: ReactNode;
}

const Host = createContext<HostOptions>({});

/** The steps to get an account or key, closed until the person wants them. */
function Guide({ id }: { id: string }) {
  const steps = useContext(Host).guide?.(id);
  if (!steps) return null;
  return (
    <details className="guide">
      <summary>{words.stepByStep}</summary>
      {steps}
    </details>
  );
}

/** Splits a command as a terminal does, so that a part in quotes stays whole. */
const parts = (text: string) =>
  (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((part) => part.replace(/^(["'])(.*)\1$/, '$2'));

/** One "NAME=value" on each line. */
const keysIn = (text: string) =>
  Object.fromEntries(
    text
      .split('\n')
      .map((line) => /^\s*([^=\s]+)\s*=(.*)$/.exec(line))
      .filter((found) => found !== null)
      .map((found) => [found[1]!, found[2]!.trim()]),
  );

/** One gateway, or an empty form for a new one. */
function GatewayCard(props: {
  gateway?: GatewayView;
  servers: ServerView[];
  reload(): Promise<void>;
}) {
  const { gateway, servers, reload } = props;
  const { agents, linkTo } = useContext(Host);
  const [name, setName] = useState(gateway?.name ?? '');
  // Only what was changed here, so that a server added elsewhere on the page shows as well.
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [keys, setKeys] = useState<Record<string, string>>({});
  const { work, problem } = useWork();
  const toolOf = (id: string) => gateway?.tools.find(({ pluginId }) => pluginId === id);
  const isIn = (id: string) => changed[id] ?? toolOf(id) !== undefined;
  const inside = servers.filter(({ id }) => toolOf(id));
  // One of someone else has a gateway of its own.
  const offered = servers.filter(({ id, otherGateway }) => !otherGateway || toolOf(id));
  const linked = (agents ?? []).filter(
    ({ gatewayIds }) => gateway && gatewayIds.includes(gateway.id),
  );

  function save(event: FormEvent) {
    event.preventDefault();
    void work(async () => {
      const ids = new Set([
        // One whose plugin is switched off stays, for when it is brought back.
        ...(gateway?.tools.map(({ pluginId }) => pluginId) ?? []),
        ...servers.map(({ id }) => id),
      ]);
      await call('/api/gateways', 'PUT', {
        ...(gateway && { id: gateway.id }),
        name,
        tools: [...ids]
          .filter(isIn)
          .map((id) => ({ pluginId: id, ...toolOf(id), keys: keysIn(keys[id] ?? '') })),
      });
      setKeys({});
      setChanged({});
      if (!gateway) setName('');
      await reload();
    });
  }

  return (
    <Fold
      title={
        <>
          {gateway?.name ?? words.newGateway}
          {gateway?.isDefault && <span className="badge">{words.defaultGateway}</span>}
        </>
      }
      about={gateway && (inside.map((server) => server.name).join(', ') || words.emptyGateway)}
    >
      <form onSubmit={save}>
        <label>
          {words.gatewayName}
          <input
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <fieldset>
          <legend>{words.gatewayTools}</legend>
          {offered.map((server) => (
            <div key={server.id}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={isIn(server.id)}
                  onChange={(event) =>
                    setChanged({ ...changed, [server.id]: event.target.checked })
                  }
                />
                {server.name}
              </label>
              {server.added && isIn(server.id) && (
                <label>
                  {toolOf(server.id)?.signInId ? words.newKeys : words.keys}
                  <textarea
                    rows={2}
                    autoComplete="off"
                    value={keys[server.id] ?? ''}
                    onChange={(event) => setKeys({ ...keys, [server.id]: event.target.value })}
                  />
                </label>
              )}
            </div>
          ))}
        </fieldset>
        <button type="submit">{gateway ? words.save : words.create}</button>
        {gateway && !gateway.isDefault && (
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (!confirm(words.confirmDelete(gateway.name))) return;
              void work(async () => {
                await call(`/api/gateways/${gateway.id}`, 'DELETE');
                await reload();
              });
            }}
          >
            {words.forget}
          </button>
        )}
        {problem && <p className="notice">{problem}</p>}
      </form>
      {gateway &&
        inside
          // One that was added may be open to everybody, and then there is nothing to sign in to.
          .filter(({ id, signIn, problem }) =>
            signIn?.kind === 'ask' ? problem || toolOf(id)?.signInId : signIn,
          )
          .map((server) => {
            const connected = toolOf(server.id)?.signInId !== undefined;
            const account = { server, connected, gatewayId: gateway.id, reload };
            return (
              <section key={server.id} className="account">
                <h3>
                  {server.name}{' '}
                  <span className={connected ? 'badge good' : 'badge'}>
                    {connected ? words.isConnected : words.notConnected}
                  </span>
                </h3>
                <p className="quiet">{server.description}</p>
                {server.otherGateway && <Guide id={server.otherGateway} />}
                {server.signIn!.kind === 'key' ? (
                  <KeyAccount {...account} />
                ) : (
                  <Account {...account} />
                )}
              </section>
            );
          })}
      {gateway && agents && linked.length === 0 && <p className="quiet">{words.linkedToNone}</p>}
      {linked.length > 0 && (
        <p>
          {words.linkedTo}{' '}
          {linked.map((agent, at) => (
            <span key={agent.id}>
              {at > 0 && ', '}
              <a href={linkTo?.(agent.id)}>{agent.name}</a>
            </span>
          ))}
        </p>
      )}
    </Fold>
  );
}

/** What is needed to connect one service in one gateway. */
interface AccountProps {
  server: ServerView;
  connected: boolean;
  gatewayId: string;
  reload(): Promise<void>;
}

function KeyAccount({ server, connected, gatewayId, reload }: AccountProps) {
  const [key, setKey] = useState('');
  const { work, problem } = useWork();
  const { setupUrl } = server.signIn!;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void work(async () => {
          const here = `gatewayId=${encodeURIComponent(gatewayId)}`;
          await call(`/api/servers/${server.id}/account-key?${here}`, 'PUT', { key });
          setKey('');
          await reload();
        });
      }}
    >
      {setupUrl && (
        <p>
          <a href={setupUrl} target="_blank" rel="noreferrer">
            {words.freeKey}
          </a>
        </p>
      )}
      <Guide id={server.id} />
      <label>
        {connected ? words.newKey : words.accountKey}
        <input
          type="password"
          autoComplete="off"
          required
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
      </label>
      <button type="submit">{words.save}</button>
      {problem && <p className="notice">{problem}</p>}
    </form>
  );
}

/** For typing the ID and secret of an app that was made with a sign-in service. */
function PasteKey(props: {
  title: string;
  note?: string;
  button: string;
  /** Some services give an ID only. */
  noSecret?: boolean;
  use(id: string, secret: string): void;
}) {
  const { title, note, button, noSecret = false, use } = props;
  const [id, setId] = useState('');
  const [secret, setSecret] = useState('');
  return (
    <details>
      <summary>{title}</summary>
      {note && <p className="quiet">{note}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          use(id.trim(), secret.trim());
        }}
      >
        <label>
          {words.clientId}
          <input
            required
            autoComplete="off"
            value={id}
            onChange={(event) => setId(event.target.value)}
          />
        </label>
        <label>
          {noSecret ? words.clientSecretIfAny : words.clientSecret}
          <input
            type="password"
            required={!noSecret}
            autoComplete="off"
            value={secret}
            onChange={(event) => setSecret(event.target.value)}
          />
        </label>
        <button type="submit">{button}</button>
      </form>
    </details>
  );
}

/** The one-time steps to make a key with Google. Once there is one, `use` goes on by itself. */
function MakeKey(props: { server: ServerView; use(file: string): void }) {
  const { server, use } = props;
  const { guide } = useContext(Host);
  const steps = guide?.(server.id);
  const page = server.signIn?.setupUrl;
  return (
    <>
      {steps ??
        (page && (
          <p>
            <a href={page} target="_blank" rel="noreferrer">
              {page}
            </a>
          </p>
        ))}
      <label>
        {words.keyFile}
        <input
          type="file"
          accept=".json,application/json"
          onChange={(event) => {
            const input = event.target;
            void input.files?.[0]?.text().then((file) => {
              // So that choosing the same file again counts.
              input.value = '';
              use(file);
            });
          }}
        />
      </label>
      <PasteKey
        title={words.pasteInstead}
        button={words.connect(server.name)}
        use={(id, secret) =>
          use(JSON.stringify({ installed: { client_id: id, client_secret: secret } }))
        }
      />
    </>
  );
}

/** What came from an account, by title or text. */
interface Saved {
  chats: string[];
  memories: string[];
}

function Account({ server, connected, gatewayId, reload }: AccountProps) {
  const { work, problem } = useWork();
  const [making, setMaking] = useState(false);
  const [opening, setOpening] = useState(false);
  const { kind, hasKey } = server.signIn!;
  const path = `/api/servers/${server.id}`;
  const here = `gatewayId=${encodeURIComponent(gatewayId)}`;
  const [saved, setSaved] = useState<Saved>();

  const disconnect = async (forget: boolean) => {
    await call(`${path}/disconnect?${here}`, 'POST', { forget });
    setSaved(undefined);
    await reload();
  };

  /** What was made with the sign-in service is saved first. */
  const signIn = (made?: { file: string } | { id: string; secret: string }) =>
    void work(async () => {
      setOpening(true);
      try {
        if (made) await call(`${path}/${'file' in made ? 'key' : 'app'}`, 'PUT', made);
        const { url } = await call<{ url: string }>(`${path}/sign-in?${here}`, 'POST');
        location.assign(url);
      } catch (error) {
        setOpening(false);
        throw error;
      }
    });

  return (
    <>
      {connected && <p>{words.connected}</p>}
      <button
        type="button"
        className="primary"
        disabled={opening}
        onClick={() => (hasKey ? signIn() : setMaking(!making))}
      >
        {opening
          ? words.opening[kind === 'ask' ? 'any' : 'google']
          : connected
            ? words.signInAgain
            : words.connect(server.name)}
      </button>
      {connected && !saved && (
        <button
          type="button"
          className="danger"
          onClick={() =>
            void work(async () => {
              const found = await call<Saved>(`${path}/saved`);
              if (found.chats.length + found.memories.length === 0) await disconnect(false);
              else setSaved(found);
            })
          }
        >
          {words.disconnect}
        </button>
      )}
      {connected && saved && (
        <div role="group" aria-label={words.disconnect} className="notice">
          <p>{words.cameFrom(server.name, saved.chats.length, saved.memories.length)}</p>
          <details>
            <summary>{words.showThem}</summary>
            <ul>
              {[...saved.chats, ...saved.memories].map((text, at) => (
                <li key={at}>{text}</li>
              ))}
            </ul>
          </details>
          <p className="quiet">{words.cameFromNote}</p>
          <button type="button" autoFocus onClick={() => void work(() => disconnect(false))}>
            {words.disconnectKeep}
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => void work(() => disconnect(true))}
          >
            {words.disconnectDelete}
          </button>
          <button type="button" className="plain" onClick={() => setSaved(undefined)}>
            {words.cancel}
          </button>
        </div>
      )}
      {!hasKey && making && (
        <>
          <h4>{words.setUpOnce}</h4>
          <MakeKey server={server} use={(file) => signIn({ file })} />
        </>
      )}
      {kind === 'ask' && !connected && !server.otherGateway && (
        <PasteKey
          title={words.ownApp}
          note={words.ownAppNote}
          button={words.connect(server.name)}
          noSecret
          use={(id, secret) => signIn({ id, secret })}
        />
      )}
      {kind === 'oauth' && hasKey && !connected && (
        <details>
          <summary>{words.anotherKey}</summary>
          <MakeKey server={server} use={(file) => signIn({ file })} />
        </details>
      )}
      {problem && <p className="notice">{problem}</p>}
    </>
  );
}

function AddServer({ gateways, reload }: { gateways: GatewayView[]; reload(): Promise<void> }) {
  const [name, setName] = useState('');
  const [where, setWhere] = useState('');
  const [chosen, setChosen] = useState<string>();
  const { work, problem } = useWork();
  const { commands = false } = useContext(Host);
  const gatewayId = chosen ?? gateways.find(({ isDefault }) => isDefault)?.id ?? '';

  function add(event: FormEvent) {
    event.preventDefault();
    void work(async () => {
      const [command, ...args] = parts(where);
      const { id } = await call<{ id: string }>(
        '/api/servers',
        'POST',
        !commands || /^https?:\/\//.test(where)
          ? { name, url: where.trim() }
          : { name, command, args },
      );
      setName('');
      setWhere('');
      const gateway = gateways.find((one) => one.id === gatewayId);
      try {
        if (gateway) {
          await call('/api/gateways', 'PUT', {
            id: gateway.id,
            name: gateway.name,
            tools: [...gateway.tools, { pluginId: id }],
          });
        }
      } finally {
        await reload();
      }
    });
  }

  return (
    <Fold title={words.addServer}>
      <form onSubmit={add}>
        <p className="quiet">{commands ? words.serverWarning : words.serverWebWarning}</p>
        <label>
          {words.serverName}
          <input required value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          {commands ? words.serverWhere : words.serverAddress}
          <input
            required
            type={commands ? 'text' : 'url'}
            value={where}
            onChange={(event) => setWhere(event.target.value)}
          />
        </label>
        <label>
          {words.serverGateway}
          <select value={gatewayId} onChange={(event) => setChosen(event.target.value)}>
            {gateways.map((gateway) => (
              <option key={gateway.id} value={gateway.id}>
                {gateway.name}
              </option>
            ))}
            <option value="">{words.noGateway}</option>
          </select>
        </label>
        <button type="submit">{words.add}</button>
        {problem && <p className="notice">{problem}</p>}
      </form>
    </Fold>
  );
}

/** Adds a gateway that someone else makes. Which ones there are comes from the server. */
function AddOther(props: { other: OtherView; reload(): Promise<void> }) {
  const { other, reload } = props;
  const { agents = [] } = useContext(Host);
  const main = agents[0]?.id;
  const [name, setName] = useState(other.name);
  const [url, setUrl] = useState('');
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const [added, setAdded] = useState(false);
  const { work, problem } = useWork();
  const isChosen = (id: string) => chosen[id] ?? id === main;

  function add(event: FormEvent) {
    event.preventDefault();
    setAdded(false);
    void work(async () => {
      await call('/api/other-gateways', 'POST', {
        otherGateway: other.id,
        name,
        url,
        agentIds: agents.map(({ id }) => id).filter(isChosen),
      });
      setUrl('');
      setAdded(true);
      await reload();
    });
  }

  return (
    <Fold title={other.name} about={other.description}>
      <Guide id={other.id} />
      <form onSubmit={add}>
        <label>
          {words.gatewayName}
          <input
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          {words.otherAddress(other.name)}
          <input
            required
            autoComplete="off"
            placeholder={other.example}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        {agents.length > 0 && (
          <fieldset>
            <legend>{words.otherAgents}</legend>
            {agents.map(({ id, name: agentName }) => (
              <label key={id} className="check">
                <input
                  type="checkbox"
                  checked={isChosen(id)}
                  onChange={(event) => setChosen({ ...chosen, [id]: event.target.checked })}
                />
                {agentName}
              </label>
            ))}
          </fieldset>
        )}
        <button type="submit">{words.addOther(other.name)}</button>
        {problem && <p className="notice">{problem}</p>}
        {added && <p role="status">{words.otherNext}</p>}
      </form>
    </Fold>
  );
}

const Title = ({ server }: { server: ServerView }) => (
  <>
    {server.name}
    {server.problem && <span className="badge bad">{words.notWorking}</span>}
  </>
);

/** An MCP server the owner added, and what they say each of its tools does. */
function ServerCard({ server, reload }: { server: ServerView; reload(): Promise<void> }) {
  const { work, problem } = useWork();
  return (
    <Fold title={<Title server={server} />} about={server.description}>
      {(server.problem ?? problem) && <p className="notice">{server.problem ?? problem}</p>}
      {server.tools.map((tool) => (
        <label key={tool.name}>
          {tool.name}
          <select
            value={tool.effect ?? ''}
            onChange={(event) =>
              void work(async () => {
                await call(`/api/servers/${server.id}/effect`, 'PUT', {
                  tool: tool.name,
                  effect: event.target.value,
                });
                await reload();
              })
            }
          >
            {!tool.effect && <option value="">{words.notSaid}</option>}
            {Object.entries(words.toolEffects).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button
        type="button"
        className="danger"
        onClick={() => {
          if (!confirm(words.confirmDelete(server.name))) return;
          void work(async () => {
            await call(`/api/servers/${server.id}`, 'DELETE');
            await reload();
          });
        }}
      >
        {words.forget}
      </button>
    </Fold>
  );
}

/** Sets of tools, which are what an agent is given, and the MCP servers that can be in them. */
export function GatewayPages({ ended, note, children, ...host }: GatewayPagesProps) {
  return (
    <Host value={host}>
      <Pages ended={ended} note={note}>
        {children}
      </Pages>
    </Host>
  );
}

function Pages({ ended, note, children }: Pick<GatewayPagesProps, 'ended' | 'note' | 'children'>) {
  const servers = useLoaded<ServerView[]>('/api/servers');
  const gateways = useLoaded<GatewayView[]>('/api/gateways');
  const others = useLoaded<OtherView[]>('/api/other-gateways');
  const reload = async () => {
    await Promise.all([servers.reload(), gateways.reload()]);
  };
  // The server puts how a sign-in ended at the end of the address.
  const problem = words.signInProblems[ended ?? ''] ?? gateways.problem ?? servers.problem;
  const all = servers.value ?? [];
  return (
    <section>
      <h1>{words.gateways}</h1>
      <p className="quiet">{note ?? words.gatewaysNote}</p>
      {problem && <p className="notice">{problem}</p>}
      {gateways.value?.map((gateway) => (
        <GatewayCard key={gateway.id} gateway={gateway} servers={all} reload={reload} />
      ))}
      <GatewayCard servers={all} reload={reload} />
      {others.value && others.value.length > 0 && (
        <>
          <h2>{words.otherGateways}</h2>
          <p className="quiet">{words.otherGatewaysNote}</p>
          {others.value.map((other) => (
            <AddOther key={other.id} other={other} reload={reload} />
          ))}
        </>
      )}
      <h2>{words.mcpServers}</h2>
      <p className="quiet">{words.mcpServersNote}</p>
      {all
        .filter(({ added }) => added)
        .map((server) => (
          <ServerCard key={server.id} server={server} reload={reload} />
        ))}
      <AddServer gateways={gateways.value ?? []} reload={reload} />
      {children}
    </section>
  );
}
