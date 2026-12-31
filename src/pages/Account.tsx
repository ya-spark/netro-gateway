import { type FormEvent, useContext, useState } from 'react';
import { call, useWork } from './call.js';
import { Guide, Host } from './host.js';
import type { GatewayView, ServerView } from './views.js';
import { words } from './words.js';

/** One "NAME=value" on each line. */
const keysIn = (text: string) =>
  Object.fromEntries(
    text
      .split('\n')
      .map((line) => /^\s*([^=\s]+)\s*=(.*)$/.exec(line))
      .filter((found) => found !== null)
      .map((found) => [found[1]!, found[2]!.trim()]),
  );

const placeKey = 'netro-gateway-place';

/** A sign-in page sends the person back to the list, and they go on from where they were. */
function rememberPlace() {
  sessionStorage.setItem(placeKey, location.hash.split('/').slice(1, 5).join('/'));
}

/** Read as soon as the page is there, and only once. */
export function takePlace(): string | undefined {
  // Outside a browser, Node.js has one of the two.
  if (typeof sessionStorage === 'undefined' || typeof location === 'undefined') return undefined;
  const place = sessionStorage.getItem(placeKey) ?? undefined;
  sessionStorage.removeItem(placeKey);
  // Whoever gave up on the sign-in and opened something else is left there.
  const ended = /^#\/gateways(\/sign-in-[a-z]+)?$/.exec(location.hash);
  return place && ended ? `#/${place}${ended[1] ?? ''}` : undefined;
}

/** For a server that was added, which can need keys that only the person knows. */
export function ServerKeys(props: {
  gateway: GatewayView;
  serverId: string;
  reload(): Promise<void>;
}) {
  const { gateway, serverId, reload } = props;
  const [keys, setKeys] = useState('');
  const { work, problem } = useWork();
  const hasKeys = gateway.tools.find(({ pluginId }) => pluginId === serverId)?.signInId;
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        void work(async () => {
          await call('/api/gateways', 'PUT', {
            id: gateway.id,
            name: gateway.name,
            tools: gateway.tools.map((tool) =>
              tool.pluginId === serverId ? { ...tool, keys: keysIn(keys) } : tool,
            ),
          });
          setKeys('');
          await reload();
        });
      }}
    >
      <label>
        {hasKeys ? words.newKeys : words.keys}
        <textarea
          rows={2}
          autoComplete="off"
          value={keys}
          onChange={(event) => setKeys(event.target.value)}
        />
      </label>
      <button type="submit" disabled={!keys.trim()}>
        {words.save}
      </button>
      {problem && <p className="notice">{problem}</p>}
    </form>
  );
}

/** What is needed to connect one service in one gateway. */
export interface AccountProps {
  server: ServerView;
  connected: boolean;
  gatewayId: string;
  reload(): Promise<void>;
}

export function KeyAccount({ server, connected, gatewayId, reload }: AccountProps) {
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

export function Account({ server, connected, gatewayId, reload }: AccountProps) {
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
        rememberPlace();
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
