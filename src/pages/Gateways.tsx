import { type FormEvent, type ReactNode, useContext, useEffect, useState } from 'react';
import { takePlace } from './Account.js';
import { AddOther } from './AddOther.js';
import { AddServer } from './AddServer.js';
import { call, useLoaded, useWork } from './call.js';
import { CustomTool } from './CustomTool.js';
import { at, Back, Host, type HostOptions, Problem } from './host.js';
import { type All, OneGateway, troubles } from './OneGateway.js';
import { OneTool } from './OneTool.js';
import type { GatewayView, OtherView, PythonToolView, ServerView } from './views.js';
import { words } from './words.js';

export interface GatewayPagesProps extends HostOptions {
  /** What follows "#/gateways/" in the address, in its parts. */
  path?: string[] | undefined;
  /** Says under the title how agents get a gateway here. */
  note?: string | undefined;
  /** More of the product's own, at the end of the first page. */
  children?: ReactNode;
}

/** Where the person was before a sign-in page took them away. */
let place = takePlace();

function NewGateway({ reload }: { reload(): Promise<void> }) {
  const others = useLoaded<OtherView[]>('/api/other-gateways');
  const [name, setName] = useState('');
  const { work, problem } = useWork();
  const make = (event: FormEvent) => {
    event.preventDefault();
    void work(async () => {
      await call('/api/gateways', 'PUT', { name, tools: [] });
      await reload();
      const all = await call<GatewayView[]>('/api/gateways');
      const made = all.findLast((gateway) => gateway.name === name.trim());
      location.hash = made ? at(made.id) : at();
    });
  };
  return (
    <section>
      <Back to={at()}>{words.gateways}</Back>
      <h1>{words.newGateway}</h1>
      <p className="quiet">{words.newGatewayNote}</p>
      <form className="card" onSubmit={make}>
        <label>
          {words.gatewayName}
          <input
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <button type="submit">{words.create}</button>
        <Problem text={problem} />
      </form>
      {others.value && others.value.length > 0 && (
        <>
          <h2>{words.otherGateways}</h2>
          <p className="quiet">{words.otherGatewaysNote}</p>
          {others.value.map((other) => (
            <AddOther key={other.id} other={other} reload={reload} />
          ))}
        </>
      )}
    </section>
  );
}

/** Every gateway, with what is in it, who uses it and what needs the person. */
function GatewayList(props: { all: All; note: string | undefined; children: ReactNode }) {
  const { all, note, children } = props;
  const { agents } = useContext(Host);
  return (
    <section>
      <div className="titled">
        <h1>{words.gateways}</h1>
        <a className="button" href={at('new')}>
          + {words.newGateway}
        </a>
      </div>
      <p className="quiet">{note ?? words.gatewaysNote}</p>
      <div className="cards">
        {all.gateways.map((gateway) => {
          const users = agents?.filter(({ gatewayIds }) => gatewayIds.includes(gateway.id));
          const wrong = troubles(gateway, all.servers);
          return (
            <a key={gateway.id} className="card open" href={at(gateway.id)}>
              <b>
                {gateway.name}{' '}
                {gateway.isDefault && <span className="badge">{words.defaultGateway}</span>}
              </b>
              <span>{words.toolCount(gateway.tools.length)}</span>
              {users && (
                <span className="quiet">
                  {users.length > 0
                    ? `${words.linkedTo} ${users.map(({ name }) => name).join(', ')}`
                    : words.usedByNone}
                </span>
              )}
              {wrong.map((text) => (
                <span key={text} className="wrong">
                  {text}
                </span>
              ))}
            </a>
          );
        })}
      </div>
      {children}
    </section>
  );
}

/**
 * Sets of tools, which are what an agent is given. Each page has an address of its own: the
 * gateways, one of them, one of its tools, and a tool that the person writes.
 */
export function GatewayPages({ path = [], note, children, ...host }: GatewayPagesProps) {
  const servers = useLoaded<ServerView[]>('/api/servers');
  const gateways = useLoaded<GatewayView[]>('/api/gateways');
  const custom = useLoaded<{ hasPython: boolean; tools: PythonToolView[] }>('/api/python-tools');
  // A new tool stays on the page, with its test, when it gets an address of its own.
  const [made, setMade] = useState<string>();
  useEffect(() => {
    if (place !== undefined) location.replace(place);
    place = undefined;
  }, []);
  const reload = async () => {
    await Promise.all([servers.reload(), gateways.reload(), custom.reload()]);
  };
  // The server puts how a sign-in ended at the end of the address.
  const ended = words.signInProblems[path.at(-1) ?? ''];
  const [id, kind, name] = (ended ? path.slice(0, -1) : path).map(decodeURIComponent);
  const problem = ended ?? gateways.problem ?? servers.problem ?? custom.problem;
  const all: All = {
    gateways: gateways.value ?? [],
    servers: servers.value ?? [],
    custom: custom.value?.tools ?? [],
    hasPython: custom.value?.hasPython ?? true,
    reload,
  };
  const page = () => {
    if (id === 'new') return <NewGateway reload={reload} />;
    if (!id) {
      return (
        <GatewayList all={all} note={note}>
          {children}
        </GatewayList>
      );
    }
    const missing = (
      <section>
        <Back to={at()}>{words.gateways}</Back>
        <p className="quiet">
          {gateways.value && servers.value && custom.value ? words.notThere : words.loading}
        </p>
      </section>
    );
    const gateway = all.gateways.find((one) => one.id === id);
    if (!gateway) return missing;
    if (kind === 'add-server') return <AddServer gateway={gateway} reload={reload} />;
    if (kind === 'custom') {
      const tool = all.custom.find((one) => one.name === name);
      if (!custom.value || (name && !tool)) return missing;
      const key = name === undefined || name === made ? '' : name;
      return <CustomTool key={key} tool={tool} gateway={gateway} all={all} onMade={setMade} />;
    }
    if (kind === 'tool') {
      const server = all.servers.find((one) => one.id === name);
      return server ? (
        <OneTool key={server.id} server={server} gateway={gateway} all={all} />
      ) : (
        missing
      );
    }
    return <OneGateway key={gateway.id} gateway={gateway} all={all} tab={kind} />;
  };
  return (
    <Host value={host}>
      <Problem text={problem} />
      {page()}
    </Host>
  );
}
