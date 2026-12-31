import { createHash, type Hash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DesktopError, isDiskFull } from '../errors.js';
import type { FetchLike } from '../server-link.js';
import type { PinnedFile } from './sources.js';

const PARTIAL_SUFFIX = '.teil';
/** So lange darf eine Leitung schweigen, dann fragt die App neu an. */
const SILENCE_MS = 45_000;
const RETRY_AFTER_MS = [1000, 3000, 8000, 20_000, 45_000];

/** Wie viel von einer angefangenen Datei schon da ist. */
export async function partialBytes(target: string): Promise<number> {
  const stat = await fs.promises
    .stat(`${target}${PARTIAL_SUFFIX}`)
    .catch(() => null);
  return stat?.size ?? 0;
}

export async function removeDownload(target: string): Promise<void> {
  for (const file of [target, `${target}${PARTIAL_SUFFIX}`]) {
    await fs.promises.rm(file, { force: true, maxRetries: 3 });
  }
}

async function hashInto(hash: Hash, file: string): Promise<void> {
  for await (const part of fs.createReadStream(file, {
    highWaterMark: 1 << 20,
  })) {
    hash.update(part as Buffer);
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/** Lädt ab der Stelle weiter, an der es aufgehört hat. */
async function loadRest(
  file: PinnedFile,
  partial: string,
  hash: Hash,
  start: number,
  options: DownloadOptions,
): Promise<void> {
  const quiet = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const stillThere = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      quiet.abort();
    }, options.silenceMs ?? SILENCE_MS);
  };
  stillThere();
  const target = await fs.promises.open(partial, start > 0 ? 'a' : 'w');
  try {
    const response = await options.fetch(file.url, {
      credentials: 'omit',
      signal: AbortSignal.any([options.signal, quiet.signal]),
      headers: start > 0 ? { range: `bytes=${String(start)}-` } : {},
    });
    const isExpected = response.status === (start > 0 ? 206 : 200);
    if (!isExpected || !response.body) {
      await response.body?.cancel();
      throw new TypeError(`Status ${String(response.status)}`);
    }
    let loaded = start;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      stillThere();
      loaded += value.byteLength;
      if (loaded > file.bytes) throw new ChecksumError();
      hash.update(value);
      await target.write(value);
      options.onProgress(loaded, value.byteLength);
    }
    if (loaded < file.bytes) throw new TypeError('Verbindung abgerissen');
  } finally {
    clearTimeout(timer);
    await target.close();
  }
}

class ChecksumError extends Error {}

export interface DownloadOptions {
  fetch: FetchLike;
  signal: AbortSignal;
  /** `received` kam gerade aus dem Netz und lag nicht schon da. */
  onProgress: (loaded: number, received: number) => void;
  /** Für Tests, die nicht warten wollen. */
  silenceMs?: number;
  retryAfterMs?: readonly number[];
}

/**
 * Holt eine große Datei, auch über mehrere Abende: Reißt die Leitung ab oder
 * geht die App zu, bleibt der Anfang liegen. Erst wenn die Prüfsumme stimmt,
 * bekommt die Datei ihren richtigen Namen.
 */
export async function downloadPinned(
  file: PinnedFile,
  target: string,
  options: DownloadOptions,
): Promise<void> {
  const { signal, onProgress, retryAfterMs = RETRY_AFTER_MS } = options;
  const partial = `${target}${PARTIAL_SUFFIX}`;
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  let failures = 0;
  let damaged = 0;
  for (;;) {
    const start = await partialBytes(target);
    try {
      const hash = createHash('sha256');
      if (start > file.bytes) throw new ChecksumError();
      if (start > 0) await hashInto(hash, partial);
      onProgress(start, 0);
      if (start < file.bytes) {
        await loadRest(file, partial, hash, start, options);
      }
      if (hash.digest('hex') !== file.sha256) throw new ChecksumError();
      await fs.promises.rename(partial, target);
      return;
    } catch (error) {
      if (signal.aborted) throw error;
      if (isDiskFull(error)) {
        throw new DesktopError(
          'DISK_FULL',
          'Auf der Festplatte ist kein Platz mehr. Gib Speicher frei, dann wird der Download fortgesetzt.',
        );
      }
      const isDamaged = error instanceof ChecksumError;
      if (isDamaged) {
        damaged += 1;
        await fs.promises.rm(partial, { force: true });
      }
      // Kam zwischendurch etwas an, beginnt das Zählen von vorn.
      failures = (await partialBytes(target)) > start ? 1 : failures + 1;
      const pause = damaged > 1 ? undefined : retryAfterMs[failures - 1];
      if (pause === undefined) {
        throw new DesktopError(
          'DOWNLOAD',
          isDamaged
            ? 'Die Datei wurde beschädigt übertragen. Versuch es später noch einmal.'
            : 'Die Verbindung ist abgerissen. Der bisherige Download bleibt gespeichert.',
          503,
          { cause: error },
        );
      }
      await wait(pause, signal);
      signal.throwIfAborted();
    }
  }
}
