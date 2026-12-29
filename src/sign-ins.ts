import { createHash, randomBytes, randomUUID } from 'node:crypto';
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
}

type OAuth = Extract<NonNullable<Service['signIn']>, { oauth: unknown }>['oauth'];

interface Client {
  id: string;
  secret: string;
}

interface Tokens {
  oauth: { refresh?: string; access: string; expires?: number };
}

interface Pending {
  serviceId: string;
  verifier: string;
  redirectUri: string;
  until: number;
}

const accountName = (id: string) => `signin:${id}`;
const clientName = 'client';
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

  /** Adds an account made of headers or environment variables, for a server the person added. */
  async add(serviceId: string, values: Record<string, string>): Promise<string> {
    this.service(serviceId);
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

  /** The service's sign-in page, which sends the person back to `redirectUri`. */
  async start(serviceId: string, redirectUri: string): Promise<{ url: string; state: string }> {
    const spec = this.oauth(serviceId);
    const client = await this.needClient(serviceId);
    const state = randomBytes(24).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    for (const [key, { until }] of this.pending) {
      if (until < Date.now()) this.pending.delete(key);
    }
    this.pending.set(state, { serviceId, verifier, redirectUri, until: Date.now() + signInTime });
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

  /** Takes the answer of the sign-in page. Only one that was started here counts, and only once. */
  async finish(state: string, code: string): Promise<{ serviceId: string; accountId: string }> {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || pending.until < Date.now()) {
      throw new GatewayFailure('not_allowed', 'This sign-in ran out. Start it again.');
    }
    const { serviceId, verifier, redirectUri } = pending;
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
        ? await this.renew(serviceId, accountId, kept.oauth.refresh)
        : kept;
    return { Authorization: `Bearer ${oauth.access}` };
  }

  /** Forgets an account, and cancels it with the service where that is possible. */
  async forget(serviceId: string, accountId: string): Promise<void> {
    const kept = await this.read(serviceId, accountId);
    await this.options.keep.delete(serviceId, accountName(accountId));
    if (kept === undefined || !isTokens(kept)) return;
    const spec = this.oauth(serviceId);
    const token = kept.oauth.refresh ?? kept.oauth.access;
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
  private renew(serviceId: string, accountId: string, refresh: string): Promise<Tokens> {
    const key = `${serviceId} ${accountId}`;
    let renewed = this.renewing.get(key);
    if (!renewed) {
      renewed = (async () => {
        // Another call may just have finished doing it.
        const now = await this.read(serviceId, accountId);
        if (now && isTokens(now) && now.oauth.refresh !== refresh) return now;
        const answer = await this.token(serviceId, {
          grant_type: 'refresh_token',
          refresh_token: refresh,
        });
        const tokens = { oauth: { refresh, ...answer.oauth } };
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
    const lasts = Number(answer.expires_in);
    return {
      oauth: {
        access: answer.access_token,
        ...(typeof answer.refresh_token === 'string' && { refresh: answer.refresh_token }),
        ...(lasts > 0 && { expires: Date.now() + lasts * 1000 }),
      },
    };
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

  /** The service's own key file first, then the one it shares. */
  private async client(serviceId: string): Promise<Client | undefined> {
    const { client: shared } = this.oauth(serviceId);
    const { keep } = this.options;
    const saved =
      (await keep.get(serviceId, clientName)) ??
      (shared === undefined ? undefined : await keep.get(shared, clientName));
    return saved === undefined ? undefined : (JSON.parse(saved) as Client);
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

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
