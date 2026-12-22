import fs from 'node:fs';
import { Readable } from 'node:stream';
import type { DesktopError } from './errors.js';

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export function errorResponse(error: DesktopError): Response {
  return json(
    { error: { code: error.code, message: error.message } },
    error.status,
  );
}

export interface ByteRange {
  start: number;
  end: number;
}

/**
 * Liest einen Range-Kopf. `null` heißt: ganze Datei senden, `'invalid'`: Der
 * gewünschte Teil liegt außerhalb.
 */
export function parseRange(
  header: string | null,
  size: number,
): ByteRange | 'invalid' | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header?.trim() ?? '');
  if (!match) return null;
  const [, from = '', to = ''] = match;
  if (from === '' && to === '') return null;
  const start = from === '' ? Math.max(0, size - Number(to)) : Number(from);
  const end =
    from === '' || to === '' ? size - 1 : Math.min(size - 1, Number(to));
  return start < size && start <= end ? { start, end } : 'invalid';
}

/** Sendet eine Datei, auf Wunsch nur einen Teil, damit Spulen funktioniert. */
export async function serveFile(
  file: string,
  mime: string,
  rangeHeader: string | null,
  extraHeaders: Record<string, string> = {},
): Promise<Response> {
  const { size } = await fs.promises.stat(file);
  const headers: Record<string, string> = {
    'content-type': mime,
    'accept-ranges': 'bytes',
    ...extraHeaders,
  };
  const range = parseRange(rangeHeader, size);
  if (range === 'invalid') {
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'content-range': `bytes */${String(size)}` },
    });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  headers['content-length'] = String(size === 0 ? 0 : end - start + 1);
  if (range) {
    headers['content-range'] =
      `bytes ${String(start)}-${String(end)}/${String(size)}`;
  }
  const body =
    size === 0
      ? null
      : (Readable.toWeb(
          fs.createReadStream(file, { start, end }),
        ) as ReadableStream<Uint8Array>);
  return new Response(body, { status: range ? 206 : 200, headers });
}
