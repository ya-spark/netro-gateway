import {
  type AuthorizationServerMetadata,
  checkResourceAllowed,
  discoverOAuthServerInfo,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  OAuthError,
  type OAuthTokens,
  refreshAuthorization,
  registerClient,
  startAuthorization,
} from '@modelcontextprotocol/client';
import { GatewayFailure } from './failure.js';

/** Where a server says people sign in. It is kept with each account, and not looked up again. */
export interface Place {
  /** The sign-in service. */
  issuer: string;
  metadata: AuthorizationServerMetadata;
  /** The server the sign-in is for, so that it works nowhere else. */
  resource?: string;
  scope?: string;
}

/** An app that the sign-in service knows. */
export interface App {
  client_id: string;
  client_secret?: string;
}

const isHere = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);

/**
 * A server decides which addresses are asked next. So they must be secure ones on the web, and
 * only a server on this computer can lead to others on it.
 */
function guarded(server: string) {
  const local = isHere(new URL(server));
  return (address: string | URL, init?: RequestInit): Promise<Response> => {
    check(address, local);
    return fetch(address, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  };
}

function check(address: string | URL, local: boolean): void {
  const url = new URL(address);
  const isIp = /^[\d.]+$|^\[/.test(url.hostname);
  if (isHere(url) ? local : url.protocol === 'https:' && !isIp) return;
  throw new GatewayFailure('not_allowed', `The server points to an unsafe address: ${url.origin}`);
}

/** Asks a server where to sign in, as the MCP rules describe. */
export async function findPlace(server: string, wanted?: string[]): Promise<Place> {
  const fetchFn = guarded(server);
  return plainly(async () => {
    const answer = await fetchFn(server, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
    });
    const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(answer);
    await answer.body?.cancel();
    const found = await discoverOAuthServerInfo(server, {
      fetchFn,
      ...(resourceMetadataUrl && { resourceMetadataUrl }),
    });
    const metadata = found.authorizationServerMetadata;
    if (!metadata) {
      throw new GatewayFailure('invalid', 'This server does not say where to sign in.');
    }
    const resource = found.resourceMetadata?.resource;
    if (
      resource !== undefined &&
      !checkResourceAllowed({ requestedResource: server, configuredResource: resource })
    ) {
      throw new GatewayFailure('not_allowed', 'The sign-in it names is for another server.');
    }
    const scopes = new Set(
      wanted ?? scope?.split(' ') ?? found.resourceMetadata?.scopes_supported ?? ([] as string[]),
    );
    // Without it, some services sign the person out after an hour.
    if (metadata.scopes_supported?.includes('offline_access')) scopes.add('offline_access');
    return {
      issuer: metadata.issuer,
      metadata,
      ...(resource !== undefined && { resource }),
      ...(scopes.size > 0 && { scope: [...scopes].join(' ') }),
    };
  });
}

/** Makes an app there by itself. Undefined if the sign-in service wants one made by hand. */
export async function register(
  server: string,
  { issuer, metadata, scope }: Place,
  name: string,
  redirectUri: string,
): Promise<App | undefined> {
  if (!metadata.registration_endpoint) return undefined;
  return plainly(async () => {
    const made = await registerClient(issuer, {
      metadata,
      clientMetadata: {
        client_name: name,
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        application_type: isHere(new URL(redirectUri)) ? 'native' : 'web',
      },
      ...(scope !== undefined && { scope }),
      fetchFn: guarded(server),
    });
    return {
      client_id: made.client_id,
      ...(made.client_secret !== undefined && { client_secret: made.client_secret }),
    };
  });
}

/** The sign-in page to open, and what proves later that it was us. */
export async function openPlace(
  server: string,
  { issuer, metadata, resource, scope }: Place,
  app: App,
  redirectUri: string,
  state: string,
): Promise<{ url: string; verifier: string }> {
  check(metadata.authorization_endpoint, isHere(new URL(server)));
  const { authorizationUrl, codeVerifier } = await plainly(() =>
    startAuthorization(issuer, {
      metadata,
      clientInformation: app,
      redirectUrl: redirectUri,
      state,
      ...(scope !== undefined && { scope }),
      ...(resource !== undefined && { resource }),
    }),
  );
  return { url: authorizationUrl.href, verifier: codeVerifier };
}

/** Takes a code, or a key to renew with, to the sign-in service that gave it. */
export function getTokens(
  server: string,
  { issuer, metadata, resource }: Place,
  app: App,
  by: { code: string; iss?: string; verifier: string; redirectUri: string } | { refresh: string },
): Promise<OAuthTokens> {
  const rest = {
    metadata,
    clientInformation: app,
    ...(resource !== undefined && { resource }),
    fetchFn: guarded(server),
  };
  return plainly(() =>
    'refresh' in by
      ? refreshAuthorization(issuer, { ...rest, refreshToken: by.refresh })
      : exchangeAuthorization(issuer, {
          ...rest,
          authorizationCode: by.code,
          codeVerifier: by.verifier,
          redirectUri: by.redirectUri,
          ...(by.iss !== undefined && { iss: by.iss }),
        }),
  );
}

/** Cancels a sign-in, where that is possible. */
export async function cancel(server: string, { metadata }: Place, app: App, token: string) {
  if (!('revocation_endpoint' in metadata) || !metadata.revocation_endpoint) return;
  await guarded(server)(metadata.revocation_endpoint, {
    method: 'POST',
    body: new URLSearchParams({ token, ...app }),
  });
}

/** What came back is not shown, because it can repeat what was sent. */
async function plainly<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    for (let at = error; at instanceof Error; at = at.cause) {
      if (at instanceof GatewayFailure) throw at;
    }
    if (OAuthError.isInstance(error)) {
      if (error.code === 'temporarily_unavailable' || error.code === 'server_error') throw away();
      throw new GatewayFailure('not_allowed', 'The sign-in was refused. Connect it again.');
    }
    throw away();
  }
}

const away = () =>
  new GatewayFailure('unavailable', 'The sign-in cannot be reached, or answered in an odd way.');
