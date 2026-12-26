import { Readable } from 'node:stream';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { RateLimitError, UpstreamError } from '@sonora/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { assertOk, type PublicWeb } from './web.js';

const CONNECT_TIMEOUT_MS = 20_000;
const MAX_AT_ONCE = 64;
const PASSED_ON = [
  'content-length',
  'content-range',
  'accept-ranges',
  'etag',
  'last-modified',
] as const;

const MIME_BY_EXTENSION: Record<string, string> = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  wav: 'audio/wav',
};

/** Browsers refuse audio that calls itself a download, so guess what it is. */
export function resolveSpokenMime(
  url: string,
  ...claims: readonly (string | null | undefined)[]
): string {
  for (const claim of claims) {
    const type = claim?.split(';')[0]?.trim().toLowerCase();
    if (type === 'audio/x-m4a' || type === 'audio/m4a') return 'audio/mp4';
    if (type === 'audio/mp3') return 'audio/mpeg';
    if (type?.startsWith('audio/')) return type;
  }
  const extension = /\.(\w{2,4})(?:$|[?#])/.exec(url)?.[1]?.toLowerCase() ?? '';
  return MIME_BY_EXTENSION[extension] ?? 'audio/mpeg';
}

let running = 0;

/**
 * Hands audio from somewhere on the web through to the listener, seekable and
 * without storing it. So it also plays over plain HTTP in the home network, and
 * the provider only ever sees the server.
 */
export async function relayAudio(
  web: PublicWeb,
  source: { url: string; mimeType?: string | null },
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<FastifyReply> {
  if (running >= MAX_AT_ONCE) {
    throw new RateLimitError('Gerade hören zu viele gleichzeitig.');
  }
  if (reply.raw.destroyed) return reply;
  running += 1;
  const abort = new AbortController();
  const stop = () => {
    abort.abort();
  };
  reply.raw.once('close', () => {
    running -= 1;
  });
  reply.raw.once('close', stop);
  const patience = setTimeout(stop, CONNECT_TIMEOUT_MS);

  let response: Response;
  try {
    response = await web.open(source.url, {
      signal: abort.signal,
      remembersTarget: true,
      headers: {
        accept: 'audio/*, */*;q=0.5',
        ...(request.headers.range ? { range: request.headers.range } : {}),
      },
    });
  } catch (err) {
    if (!abort.signal.aborted) throw err;
    throw new UpstreamError('Der Anbieter antwortet gerade nicht.', {
      cause: err,
    });
  } finally {
    clearTimeout(patience);
  }

  if (response.status !== 416) await assertOk(response);
  const type = response.headers.get('content-type');
  if (type?.toLowerCase().startsWith('text/html')) {
    await response.body?.cancel().catch(() => undefined);
    throw new UpstreamError('Der Anbieter schickt eine Webseite statt Ton.');
  }
  for (const name of PASSED_ON) {
    const value = response.headers.get(name);
    if (value) reply.header(name, value);
  }
  reply
    .status(response.status)
    .header(
      'content-type',
      resolveSpokenMime(source.url, type, source.mimeType),
    )
    .header('cache-control', 'private, max-age=3600');
  if (!response.body || request.method === 'HEAD') {
    await response.body?.cancel().catch(() => undefined);
    return reply.send();
  }
  // Pausen dürfen lang sein: Der Browser hört auf zu laden, wenn genug da ist.
  if (typeof request.raw.socket.setTimeout === 'function') {
    request.raw.socket.setTimeout(0);
  }
  const body = Readable.fromWeb(response.body as WebStream<Uint8Array>);
  body.on('error', () => {
    reply.raw.destroy();
  });
  return reply.send(body);
}
