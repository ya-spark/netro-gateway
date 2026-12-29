import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  type App,
  cancel,
  findPlace,
  getTokens,
  openPlace,
  type Place,
  register,
} from './discover.js';
import { GatewayFailure } from './failure.js';
import type { Service } from './services.js';

/**
 * Where the product keeps things for us. It holds keys, so it must be encrypted. `place` is the
 * id of a service, or what several services share.
 */
export interface Keep {
  get(place: string, name: string): Promise<string | undefined>;
  set(place: string, name: string, value: string): Promise<void>;
  delete(place: string, name: string): Promise<void>;
  names(place: string): Promise<string[]>;
}

/** For tests, and for trying something out. */
export function keepInMemory(): Keep {
  const kept = new Map<string, Map<string, string>>();
  return {
    get: async (place, name) => kept.get(place)?.get(name),
    async set(place, name, value) {
      if (!kept.has(place)) kept.set(place, new Map());
      kept.get(place)!.set(name, value);
    },
    async delete(place, name) {
      kept.get(place)?.delete(name);
    },
    names: async (place) => [...(kept.get(place)?.keys() ?? [])],
  };
}

export interface SignInsOptions {
  keep: Keep;
  /** Every service there is now. */
  services: () => Service[];
  /** What a sign-in page calls the product. */
  name?: string;
}

type OAuth = Extract<NonNullable<Service['signIn']>, { oauth: unknown }>['oauth'];

interface Client {
  id: string;
  secret: string;
}

interface Via {
  server: string;
  place: Place;
  app: App;
}

interface Tokens {
  oauth: { refresh?: string; access: string; expires?: number };
  /** For a server that said itself where to sign in. */
  via?: Via;
}

interface Pending {
  serviceId: string;
  verifier: string;
  redirectUri: string;
  until: number;
  via?: Via;
}

const accountName = (id: string) => `signin:${id}`;
const clientName = 'client';
const appName = 'app';
/** How long a person has to finish signing in. */
const signInTime = 10 * 60 * 1000;

/** The accounts, and how to get into them. Only a person should be able to change them. */
export class SignIns {
  private readonly pending = new Map<string, Pending>();
  private readonly renewing = new Map<string, Promise<Tokens>>();

  constructor(private readonly options: SignInsOptions) {}

  /** The accounts of a service, by id. */
  async accounts(serviceId: string): Promise<string[]> {
    const start = accountName('');
    const names = await this.options.keep.names(serviceId);
    return names.filter((name) => name.startsWith(start)).map((name) => name.slice(start.length));
  }

  /** Adds an account with the key a person pasted. */
  async addKey(serviceId: string, value: string): Promise<string> {
    const { signIn } = this.service(serviceId);
    if (!signIn || !('key' in signIn)) {
      throw new GatewayFailure('invalid', 'This service does not take a key.');
    }
    const key = value.trim();
    // A line break would start another header.
    if (key === '' || /\s/.test(key)) {
      throw new GatewayFailure('invalid', 'That is not a key. It has no spaces or line breaks.');
    }
    return this.add(serviceId, { [signIn.key.name]: `${signIn.key.prefix ?? ''}${key}` });
  }

  /**
   * Adds an account made of headers or environment variables, for a server the person added. The
   * service may come later.
   */
  async add(serviceId: string, values: Record<string, string>): Promise<string> {
    return this.save(serviceId, values);
  }

  async hasClient(serviceId: string): Promise<boolean> {
    return (await this.client(serviceId)) !== undefined;
  }

  /**
   * Takes the key file a person made with the service. A key for a website is refused unless it
   * lists an address with `redirectPath`, because signing in with it would fail.
   */
  async setClient(serviceId: string, file: string, redirectPath?: string): Promise<void> {
    const { client: place = serviceId } = this.oauth(serviceId);
    type Found = { client_id?: unknown; client_secret?: unknown; redirect_uris?: unknown };
    const read = parsed(file) as { installed?: Found; web?: Found } | null;
    const found = read?.installed ?? read?.web;
    if (typeof found?.client_id !== 'string' || typeof found.client_secret !== 'string') {
      throw new GatewayFailure('invalid', 'That is not the key file. It is a small .json file.');
    }
    if (!read?.installed) {
      const listed = [found.redirect_uris].flat().filter((one) => typeof one === 'string');
      if (!listed.some((one) => URL.parse(one)?.pathname === redirectPath)) {
        throw new GatewayFailure(
          'invalid',
          'That key is for a website, so signing in with it would fail. Make one of the type "Desktop app".',
        );
      }
    }
    const client: Client = { id: found.client_id, secret: found.client_secret };
    await this.options.keep.set(place, clientName, JSON.stringify(client));
    // One of its own would be used first.
    if (place !== serviceId) await this.options.keep.delete(serviceId, clientName);
  }

  /** Takes an app that a person made by hand, for a server that does not make one by itself. */
  async setApp(serviceId: string, id: string, secret?: string): Promise<void> {
    const server = this.asks(serviceId);
    if (server === undefined) {
      throw new GatewayFailure('invalid', 'This service does not take an app.');
    }
    const { issuer } = await findPlace(server.url);
    const app = { client_id: id.trim(), ...(secret?.trim() && { client_secret: secret.trim() }) };
    await this.options.keep.set(serviceId, appName, JSON.stringify({ ...app, issuer }));
  }

  /** The service's sign-in page, which sends the person back to `redirectUri`. */
  async start(serviceId: string, redirectUri: string): Promise<{ url: string; state: string }> {
    const state = randomBytes(24).toString('base64url');
    for (const [key, { until }] of this.pending) {
      if (until < Date.now()) this.pending.delete(key);
    }
    const started = { serviceId, redirectUri, until: Date.now() + signInTime };
    const server = this.asks(serviceId);
    if (server !== undefined) {
      const place = await findPlace(server.url, server.scopes);
      const app = await this.app(serviceId, server.url, place, redirectUri);
      const { url, verifier } = await openPlace(server.url, place, app, redirectUri, state);
      this.pending.set(state, { ...started, verifier, via: { server: server.url, place, app } });
      return { url, state };
    }
    const spec = this.oauth(serviceId);
    const client = await this.needClient(serviceId);
    const verifier = randomBytes(48).toString('base64url');
    this.pending.set(state, { ...started, verifier });
    const url = new URL(spec.authorizeUrl);
    const query = {
      ...spec.params,
      client_id: client.id,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: spec.scopes.join(' '),
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    };
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    return { url: url.href, state };
  }

  /**
   * Takes the answer of the sign-in page. Only one that was started here counts, and only once.
   * `iss` is there if the page sent it back, and says which sign-in service answered.
   */
  async finish(
    state: string,
    code: string,
    iss?: string,
  ): Promise<{ serviceId: string; accountId: string }> {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.until < Date.now()) {
      throw new GatewayFailure('not_allowed', 'This sign-in ran out. Start it again.');
    }
    const { serviceId, verifier, redirectUri, via } = pending;
    if (via) {
      const by = { code, verifier, redirectUri, ...(iss !== undefined && { iss }) };
      const { oauth } = toKeep(await getTokens(via.server, via.place, via.app, by));
      return { serviceId, accountId: await this.save(serviceId, { oauth, via }) };
    }
    const { oauth } = await this.token(serviceId, {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    });
    if (oauth.refresh === undefined && oauth.expires !== undefined) {
      throw new GatewayFailure('failed', 'The sign-in did not allow the connection to stay.');
    }
    return { serviceId, accountId: await this.save(serviceId, { oauth }) };
  }

  /** What to send to use an account. With `renew`, what was sent last was refused. */
  async credentials(
    serviceId: string,
    accountId: string,
    renew = false,
  ): Promise<Record<string, string>> {
    const kept = await this.read(serviceId, accountId);
    if (kept === undefined) {
      throw new GatewayFailure('not_found', 'That account is no longer connected.');
    }
    if (!isTokens(kept)) return kept;
    // A minute early, so that it does not run out on the way.
    const old = kept.oauth.expires !== undefined && kept.oauth.expires < Date.now() + 60_000;
    const { oauth } =
      (old || renew) && kept.oauth.refresh !== undefined
        ? await this.renew(serviceId, accountId, kept.oauth.refresh, kept.via)
        : kept;
    return { Authorization: `Bearer ${oauth.access}` };
  }

  /** Forgets an account, and cancels it with the service where that is possible. */
  async forget(serviceId: string, accountId: string): Promise<void> {
    const kept = await this.read(serviceId, accountId);
    await this.options.keep.delete(serviceId, accountName(accountId));
    if (kept === undefined || !isTokens(kept)) return;
    const token = kept.oauth.refresh ?? kept.oauth.access;
    if (kept.via) {
      const { server, place, app } = kept.via;
      await cancel(server, place, app, token).catch(() => undefined);
      return;
    }
    const spec = this.oauth(serviceId);
    if (!spec.revokeUrl) return;
    // Cancelling one ends every other sign-in of the same person with the same key file, so only
    // the last one is.
    for (const { id, signIn } of this.options.services()) {
      if (!signIn || !('oauth' in signIn)) continue;
      if ((signIn.oauth.client ?? id) !== (spec.client ?? serviceId)) continue;
      if ((await this.accounts(id)).length > 0) return;
    }
    await fetch(spec.revokeUrl, {
      method: 'POST',
      body: new URLSearchParams({ token }),
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      // It is forgotten here even if the service cannot be reached.
    }).catch(() => undefined);
  }

  /** Two calls at once must not both use the old key, because some services take it only once. */
  private renew(
    serviceId: string,
    accountId: string,
    refresh: string,
    via: Via | undefined,
  ): Promise<Tokens> {
    const key = `${serviceId} ${accountId}`;
    let renewed = this.renewing.get(key);
    if (!renewed) {
      renewed = (async () => {
        // Another call may just have finished doing it.
        const now = await this.read(serviceId, accountId);
        if (now && isTokens(now) && now.oauth.refresh !== refresh) return now;
        const answer = via
          ? toKeep(await getTokens(via.server, via.place, via.app, { refresh }))
          : await this.token(serviceId, { grant_type: 'refresh_token', refresh_token: refresh });
        const tokens = { oauth: { refresh, ...answer.oauth }, ...(via && { via }) };
        // It may have been disconnected meanwhile.
        if (await this.read(serviceId, accountId)) {
          const { keep } = this.options;
          await keep.set(serviceId, accountName(accountId), JSON.stringify(tokens));
        }
        return tokens;
      })().finally(() => this.renewing.delete(key));
      this.renewing.set(key, renewed);
    }
    return renewed;
  }

  private async token(serviceId: string, fields: Record<string, string>): Promise<Tokens> {
    const { tokenUrl } = this.oauth(serviceId);
    const { name } = this.service(serviceId);
    const client = await this.needClient(serviceId);
    const away = () =>
      new GatewayFailure('unavailable', `The sign-in of ${name} cannot be reached. Try later.`);
    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({
        ...fields,
        client_id: client.id,
        client_secret: client.secret,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    }).catch(() => {
      throw away();
    });
    if (response.status >= 500 || response.status === 429) throw away();
    const answer = (await response.json().catch(() => ({}))) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
    };
    // What came back is not shown, because it can repeat what was sent.
    if (!response.ok || typeof answer.access_token !== 'string') {
      throw new GatewayFailure('not_allowed', `${name} is no longer signed in. Connect it again.`);
    }
    return toKeep({ ...answer, access_token: answer.access_token });
  }

  /** A server that says itself where to sign in, and what to ask for there. */
  private asks(serviceId: string): { url: string; scopes?: string[] | undefined } | undefined {
    const { server, signIn } = this.service(serviceId);
    if (!signIn || !('ask' in signIn) || !('url' in server)) return undefined;
    return { url: server.url, scopes: signIn.scopes };
  }

  /** Our app at a sign-in service. It is never used at another one. */
  private async app(
    serviceId: string,
    server: string,
    place: Place,
    redirectUri: string,
  ): Promise<App> {
    const { keep, name = 'Netro' } = this.options;
    const saved = await keep.get(serviceId, appName);
    if (saved) {
      const known = JSON.parse(saved) as App & { issuer: string; redirect?: string };
      const { issuer, redirect, ...app } = known;
      // One made by hand has no redirect here, and stays as it is.
      const fits = redirect === undefined || redirect === redirectUri;
      if (issuer === place.issuer && fits) return app;
    }
    const made = await register(server, place, name, redirectUri);
    if (!made) {
      throw new GatewayFailure(
        'invalid',
        `Make an app at ${place.issuer} first, with the address ${redirectUri}, and add it here.`,
      );
    }
    const record = { ...made, issuer: place.issuer, redirect: redirectUri };
    await keep.set(serviceId, appName, JSON.stringify(record));
    return made;
  }

  private async save(serviceId: string, values: Record<string, string> | Tokens): Promise<string> {
    const id = randomUUID();
    await this.options.keep.set(serviceId, accountName(id), JSON.stringify(values));
    return id;
  }

  private async read(serviceId: string, accountId: string) {
    const saved = await this.options.keep.get(serviceId, accountName(accountId));
    return saved === undefined ? undefined : (JSON.parse(saved) as Record<string, string> | Tokens);
  }

  /**
   * The service's own key file first, then the one it shares. It may have been saved for one
   * service before there were others to share it with.
   */
  private async client(serviceId: string): Promise<Client | undefined> {
    const { client: shared } = this.oauth(serviceId);
    const { keep, services } = this.options;
    const places = [serviceId];
    if (shared !== undefined) {
      places.push(shared);
      for (const { id, signIn } of services()) {
        if (signIn && 'oauth' in signIn && signIn.oauth.client === shared) places.push(id);
      }
    }
    for (const place of places) {
      const saved = await keep.get(place, clientName);
      if (saved !== undefined) return JSON.parse(saved) as Client;
    }
    return undefined;
  }

  private async needClient(serviceId: string): Promise<Client> {
    const client = await this.client(serviceId);
    if (!client) throw new GatewayFailure('invalid', 'Add the key file first.');
    return client;
  }

  private oauth(serviceId: string): OAuth {
    const { signIn } = this.service(serviceId);
    if (!signIn || !('oauth' in signIn)) {
      throw new GatewayFailure('invalid', 'This service has no sign-in page.');
    }
    return signIn.oauth;
  }

  private service(serviceId: string): Service {
    const found = this.options.services().find(({ id }) => id === serviceId);
    if (!found) throw new GatewayFailure('not_found', 'There is no such service.');
    return found;
  }
}

const isTokens = (kept: Record<string, string> | Tokens): kept is Tokens =>
  typeof kept.oauth === 'object';

function toKeep(answer: {
  access_token: string;
  refresh_token?: unknown;
  expires_in?: unknown;
}): Tokens {
  const lasts = Number(answer.expires_in);
  return {
    oauth: {
      access: answer.access_token,
      ...(typeof answer.refresh_token === 'string' && { refresh: answer.refresh_token }),
      ...(lasts > 0 && { expires: Date.now() + lasts * 1000 }),
    },
  };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
