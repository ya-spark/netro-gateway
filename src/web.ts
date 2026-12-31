import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Gives a Node.js request to something that takes a web one. */
export async function answer(
  handler: (request: Request) => Promise<Response>,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const gone = new AbortController();
  response.on('close', () => {
    if (!response.writableFinished) gone.abort();
  });
  let asked: Request;
  try {
    asked = new Request(`http://${request.headers.host}${request.url}`, {
      method: request.method!,
      headers: Object.entries(request.headers).map(([name, value]) => [name, String(value)]),
      signal: gone.signal,
      // Not read yet, so that someone without a key cannot make us read it.
      ...(request.method !== 'GET' &&
        request.method !== 'HEAD' && {
          body: Readable.toWeb(request) as ReadableStream<Uint8Array>,
          duplex: 'half',
        }),
    });
  } catch {
    response.writeHead(400, { Connection: 'close' }).end();
    return;
  }
  const result = await handler(asked);
  response.writeHead(result.status, {
    ...Object.fromEntries(result.headers),
    // The rest of a request that was refused is never read.
    ...(!request.complete && { Connection: 'close' }),
  });
  if (!result.body) {
    response.end();
    return;
  }
  response.flushHeaders();
  await pipeline(Readable.fromWeb(result.body as Parameters<typeof Readable.fromWeb>[0]), response);
}
