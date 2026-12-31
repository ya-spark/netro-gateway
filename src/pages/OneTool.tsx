import { useContext, useState } from 'react';
import { Account, KeyAccount, ServerKeys } from './Account.js';
import { call, useWork } from './call.js';
import { at, Back, Guide, Host, Problem } from './host.js';
import { type All, StateBadge, stateOf, turn } from './OneGateway.js';
import type { GatewayView, ServerView } from './views.js';
import { words } from './words.js';

interface Props {
  server: ServerView;
  gateway: GatewayView;
  reload(): Promise<void>;
}

/** Connects to it now, so that the person need not ask an agent to find out. */
function Check({ server, gateway, reload }: Props) {
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<number>();
  const { work, problem } = useWork();
  return (
    <section className="card">
      <h2>{words.checkTitle}</h2>
      <p className="quiet">{words.checkNote}</p>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setFound(undefined);
          void work(async () => {
            const query = `gatewayId=${encodeURIComponent(gateway.id)}`;
            const path = `/api/servers/${encodeURIComponent(server.id)}/check?${query}`;
            setFound((await call<{ tools: number }>(path, 'POST')).tools);
            await reload();
          }).finally(() => setBusy(false));
        }}
      >
        {busy ? words.checking : words.check}
      </button>
      {found !== undefined && <span role="status">{words.checked(found)}</span>}
      <Problem text={problem} />
    </section>
  );
}

/** What each action does. For a server that was added, the person says so. */
function Actions({ server, reload }: Omit<Props, 'gateway'>) {
  const { permissions } = useContext(Host);
  const { work, problem } = useWork();
  return (
    <section className="card">
      <h2>{words.actions}</h2>
      <p className="quiet">
        {server.added ? words.actionsAddedNote : words.actionsNote}{' '}
        {permissions && <a href={permissions}>{words.openPermissions}</a>}
      </p>
      <Problem text={problem} />
      {server.tools.length === 0 && <p className="quiet">{words.noActions}</p>}
      <ul className="actions">
        {server.tools.map((tool) => (
          <li key={tool.name}>
            <span>
              <b>{tool.name.replace(/[_-]+/g, ' ')}</b>
              {tool.description && (
                <span className="about">{tool.description.split('\n')[0]!.slice(0, 200)}</span>
              )}
            </span>
            {server.added ? (
              <select
                aria-label={words.whatOneDoes(tool.name)}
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
            ) : (
              <span className="quiet">{tool.effect && words.toolEffects[tool.effect]}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Where one tool of a gateway is configured. */
export function OneTool({ server, gateway, all }: Omit<Props, 'reload'> & { all: All }) {
  const { reload } = all;
  const { work, problem } = useWork();
  const link = gateway.tools.find(({ pluginId }) => pluginId === server.id);
  const connected = link?.signInId !== undefined;
  const account = { server, connected, gatewayId: gateway.id, reload };
  const isCommand = server.added && !server.signIn;
  const act = (run: () => Promise<unknown>) =>
    void work(async () => {
      await run();
      await reload();
    });
  return (
    <section>
      <Back to={at(gateway.id)}>{gateway.name}</Back>
      <h1>
        {server.name} <StateBadge state={stateOf(server, gateway)} />
      </h1>
      <p className="quiet">{server.description}</p>
      <Problem text={problem} />
      {link && <Problem text={server.problem} />}
      {!link && (
        <section className="card">
          <p>{words.offHere(gateway.name)}</p>
          <button
            type="button"
            className="primary"
            onClick={() => act(() => turn(gateway, server.id, true))}
          >
            {words.turnOn}
          </button>
        </section>
      )}
      {link && (server.signIn || isCommand) && (
        <section className="card">
          <h2>{words.account}</h2>
          {server.otherGateway && <Guide id={server.otherGateway} />}
          {!server.signIn ? (
            <ServerKeys gateway={gateway} serverId={server.id} reload={reload} />
          ) : server.signIn.kind === 'key' ? (
            <KeyAccount {...account} />
          ) : (
            <>
              <Account {...account} />
              {server.signIn.kind === 'ask' && (
                <details>
                  <summary>{words.keysInstead}</summary>
                  <ServerKeys gateway={gateway} serverId={server.id} reload={reload} />
                </details>
              )}
            </>
          )}
        </section>
      )}
      {link && (!server.signIn || connected || server.signIn.kind === 'ask') && (
        <Check server={server} gateway={gateway} reload={reload} />
      )}
      <Actions server={server} reload={reload} />
      {(link || server.added) && (
        <section className="card">
          <h2>{words.remove}</h2>
          {link && (
            <button
              type="button"
              onClick={() => {
                if (connected && !confirm(words.confirmOff(server.name))) return;
                act(async () => {
                  await turn(gateway, server.id, false);
                  location.hash = at(gateway.id);
                });
              }}
            >
              {words.takeOut(gateway.name)}
            </button>
          )}
          {server.added && (
            <button
              type="button"
              className="danger"
              onClick={() => {
                if (!confirm(words.confirmDelete(server.name))) return;
                act(async () => {
                  await call(`/api/servers/${server.id}`, 'DELETE');
                  location.hash = server.otherGateway ? at() : at(gateway.id);
                });
              }}
            >
              {words.deleteEverywhere}
            </button>
          )}
        </section>
      )}
    </section>
  );
}
