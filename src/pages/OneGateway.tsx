import { type FormEvent, useContext, useState } from 'react';
import { call, useWork } from './call.js';
import { at, Back, Host, Problem } from './host.js';
import type { GatewayView, PythonToolView, ServerView } from './views.js';
import { words } from './words.js';

/** Everything that the pages show, and how to get it again. */
export interface All {
  gateways: GatewayView[];
  servers: ServerView[];
  /** The tools that the person writes. */
  custom: PythonToolView[];
  hasPython: boolean;
  reload(): Promise<void>;
}

type State = 'off' | 'ready' | 'connected' | 'notConnected' | 'notWorking';

/** How a service is doing in one gateway. */
export function stateOf(server: ServerView, gateway: GatewayView): State {
  const link = gateway.tools.find(({ pluginId }) => pluginId === server.id);
  if (!link) return 'off';
  if (link.signInId && !server.problem) return 'connected';
  // One that was added may be open to everybody, and then there is nothing to sign in to.
  if (server.signIn && !link.signInId && (server.signIn.kind !== 'ask' || server.problem)) {
    return 'notConnected';
  }
  return server.problem ? 'notWorking' : 'ready';
}

const looks: Record<State, string> = {
  off: 'badge',
  ready: 'badge good',
  connected: 'badge good',
  notConnected: 'badge bad',
  notWorking: 'badge bad',
};
export const StateBadge = ({ state }: { state: State }) =>
  state === 'off' ? (
    <span className="quiet">{words.states.off}</span>
  ) : (
    <span className={looks[state]}>{words.states[state]}</span>
  );

/** What needs the person in a gateway, such as an account that is not connected. */
export const troubles = (gateway: GatewayView, servers: ServerView[]) =>
  servers.flatMap((server) => {
    const state = stateOf(server, gateway);
    return state === 'notConnected' || state === 'notWorking'
      ? [`${server.name}: ${words.states[state]}`]
      : [];
  });

/** Switches something on or off in a gateway, at once. */
export async function turn(gateway: GatewayView, serverId: string, on: boolean): Promise<void> {
  const others = gateway.tools.filter(({ pluginId }) => pluginId !== serverId);
  await call('/api/gateways', 'PUT', {
    id: gateway.id,
    name: gateway.name,
    tools: on ? [...others, { pluginId: serverId }] : others,
  });
}

export function Switch(props: {
  gateway: GatewayView;
  serverId: string | undefined;
  label: string;
  disabled?: boolean;
  act(run: () => Promise<unknown>): void;
}) {
  const { gateway, serverId, label, disabled = false, act } = props;
  const on = gateway.tools.some(({ pluginId }) => pluginId === serverId);
  // An account is forgotten with it, and has to be connected again.
  const account = gateway.tools.find(({ pluginId }) => pluginId === serverId)?.signInId;
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      aria-label={label}
      checked={on}
      disabled={disabled && !on}
      onChange={() => {
        if (account && !confirm(words.confirmOff(label))) return;
        act(() => turn(gateway, serverId!, !on));
      }}
    />
  );
}

function Tools({ gateway, all }: { gateway: GatewayView; all: All }) {
  const { servers, custom, reload } = all;
  const { work, problem } = useWork();
  const act = (run: () => Promise<unknown>) =>
    void work(async () => {
      await run();
      await reload();
    });
  // One of someone else has a gateway of its own.
  const offered = servers.filter(
    ({ id, otherGateway, customTool }) =>
      !customTool && (!otherGateway || gateway.tools.some(({ pluginId }) => pluginId === id)),
  );
  const row = (
    key: string,
    name: string,
    about: string,
    state: React.ReactNode,
    link: string,
    more: { serverId: string | undefined; disabled?: boolean },
  ) => (
    <tr key={key}>
      <td>
        <Switch gateway={gateway} label={name} act={act} {...more} />
      </td>
      <td>
        <a href={link}>{name}</a>
        <span className="about">{about}</span>
      </td>
      <td>{state}</td>
      <td>
        <a href={link} aria-label={words.configureOne(name)}>
          {words.configure}
        </a>
      </td>
    </tr>
  );
  return (
    <>
      <Problem text={problem} />
      <div className="card scroll">
        <table className="tool-rows">
          <thead>
            <tr>
              <th>{words.on}</th>
              <th>{words.tool}</th>
              <th>{words.state}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {offered.map((server) =>
              row(
                server.id,
                server.name,
                server.added && !server.otherGateway ? words.mcpServer : server.description,
                <StateBadge state={stateOf(server, gateway)} />,
                at(gateway.id, 'tool', server.id),
                { serverId: server.id },
              ),
            )}
            {custom.map(({ name, isLive, isChanged, serverId }) =>
              row(
                `custom ${name}`,
                name,
                words.customTool,
                <span className={isLive ? 'badge good' : 'badge'}>
                  {isLive ? (isChanged ? words.liveChanged : words.live) : words.draft}
                </span>,
                at(gateway.id, 'custom', name),
                { serverId, disabled: !isLive },
              ),
            )}
          </tbody>
        </table>
        <p className="row-end">
          <a className="button" href={at(gateway.id, 'custom')}>
            + {words.addCustomTool}
          </a>{' '}
          <a className="button" href={at(gateway.id, 'add-server')}>
            + {words.addServer}
          </a>
        </p>
      </div>
    </>
  );
}

function Settings({ gateway, reload }: { gateway: GatewayView; reload(): Promise<void> }) {
  const { agents, linkTo } = useContext(Host);
  const [name, setName] = useState(gateway.name);
  const [done, setDone] = useState(false);
  const { work, problem } = useWork();
  const linked = (agents ?? []).filter(({ gatewayIds }) => gatewayIds.includes(gateway.id));
  const save = (event: FormEvent) => {
    event.preventDefault();
    setDone(false);
    void work(async () => {
      await call('/api/gateways', 'PUT', { id: gateway.id, name, tools: gateway.tools });
      await reload();
      setDone(true);
    });
  };
  return (
    <form className="card" onSubmit={save}>
      <label>
        {words.gatewayName}
        <input
          required
          maxLength={60}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      {agents && linked.length === 0 && <p className="quiet">{words.linkedToNone}</p>}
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
      <button type="submit">{words.save}</button>
      {!gateway.isDefault && (
        <button
          type="button"
          className="danger"
          onClick={() => {
            if (!confirm(words.confirmDelete(gateway.name))) return;
            void work(async () => {
              await call(`/api/gateways/${gateway.id}`, 'DELETE');
              location.hash = at();
              await reload();
            });
          }}
        >
          {words.forget}
        </button>
      )}
      {done && <span role="status">{words.saved}</span>}
      <Problem text={problem} />
    </form>
  );
}

/** One gateway: its tools, each to switch on or configure, and its settings. */
export function OneGateway(props: { gateway: GatewayView; all: All; tab: string | undefined }) {
  const { gateway, all, tab } = props;
  const now = tab === 'settings' ? tab : 'tools';
  return (
    <section>
      <Back to={at()}>{words.gateways}</Back>
      <div className="titled">
        <h1>
          {gateway.name}{' '}
          {gateway.isDefault && <span className="badge">{words.defaultGateway}</span>}
        </h1>
      </div>
      <div className="tabs" role="navigation" aria-label={gateway.name}>
        <a href={at(gateway.id)} aria-current={now === 'tools' ? 'page' : undefined}>
          {words.tools}
        </a>
        <a href={at(gateway.id, 'settings')} aria-current={now === 'settings' ? 'page' : undefined}>
          {words.settings}
        </a>
      </div>
      {now === 'tools' ? (
        <Tools gateway={gateway} all={all} />
      ) : (
        <Settings key={gateway.id} gateway={gateway} reload={all.reload} />
      )}
    </section>
  );
}
