import { createServer, type RequestListener } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { GatewayFailure } from './failure.js';
import { offer, type OfferOptions } from './offer.js';
import { answer } from './web.js';

export interface ListenOptions extends OfferOptions {
  /** 0 takes any free one. */
  port: number;
  /**
   * The network address to listen on, such as "0.0.0.0" for all of them. Without it, only this
   * computer can connect. Anything else also needs `hosts`, and `tls` or `plain`.
   */
  host?: string;
  /** A certificate and its key, in PEM. */
  tls?: { cert: string | Buffer; key: string | Buffer };
  /**
   * Allows other computers to connect without `tls`. Keys and answers can then be read on the way,
   * so only for a network that is itself encrypted, or behind something that adds it.
   */
  plain?: boolean;
}

export interface Listening {
  /** What another agent connects to. */
  url: string;
  close(): Promise<void>;
}

const path = '/mcp';
const thisComputer = ['127.0.0.1', '::1', 'localhost'];

/** Lets other agents connect over the network. Each needs a key, which says what it may use. */
export async function listen(options: ListenOptions): Promise<Listening> {
  const { port, host = '127.0.0.1', tls, plain, hosts, onProblem } = options;
  const isOpen = !thisComputer.includes(host);
  if (isOpen && !hosts?.length) {
    throw new GatewayFailure('invalid', 'Say in "hosts" which names this computer is reached by.');
  }
  if (isOpen && !tls && !plain) {
    throw new GatewayFailure(
      'invalid',
      'Other computers can connect only with a certificate, because keys could be read on the way.',
    );
  }

  const handler = offer(options);
  const respond: RequestListener = (request, response) => {
    answer(
      async (asked) =>
        new URL(asked.url).pathname === path
          ? handler(asked)
          : new Response('Not found.', { status: 404 }),
      request,
      response,
    ).catch((error: unknown) => {
      // Someone who hangs up is not a problem.
      if (!response.destroyed) onProblem?.(error instanceof Error ? error.message : String(error));
      if (response.headersSent) response.destroy();
      else response.writeHead(500, { Connection: 'close' }).end();
    });
  };
  const server = tls ? createSecureServer(tls, respond) : createServer(respond);
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      const why = error.code === 'EADDRINUSE' ? 'something else uses it' : error.message;
      reject(new GatewayFailure('unavailable', `Cannot listen on port ${port}: ${why}.`));
    });
    server.listen(port, host, resolve);
  });
  server.on('error', (error) => onProblem?.(error.message));

  const name = isOpen ? hosts![0]! : host;
  const inUrl = name.includes(':') && !name.startsWith('[') ? `[${name}]` : name;
  return {
    url: `${tls ? 'https' : 'http'}://${inUrl}:${(server.address() as AddressInfo).port}${path}`,
    close: async () => {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    },
  };
}
