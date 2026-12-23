import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeWhenUnread, twoLanes } from '../src/main/web-fetch.js';

const SONG_BYTES = 40_000_000;
let server: http.Server;
let origin: string;
let open = 0;

beforeEach(async () => {
  open = 0;
  server = http.createServer((_request, response) => {
    open += 1;
    response.on('close', () => {
      open -= 1;
    });
    response.writeHead(206, {
      'content-type': 'audio/flac',
      'content-length': SONG_BYTES,
    });
    // Der Rest bleibt liegen, wie bei einem Lied, das gerade läuft.
    response.write(Buffer.alloc(65_536));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
});

/** Wie Electron: Wer den Inhalt nicht mehr liest, beendet noch nichts. */
const likeElectron = async (url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  const reader = response.body?.getReader();
  const body = new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      const part = await reader?.read();
      if (part?.value) controller.enqueue(part.value);
      else controller.close();
    },
  });
  return new Response(body, response);
};

it('gibt die Verbindung frei, sobald niemand mehr zuhört', async () => {
  const quiet = closeWhenUnread(likeElectron);
  for (let song = 0; song < 8; song += 1) {
    const response = await quiet(`${origin}/api/stream/${String(song)}`);
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('audio/flac');
    const reader = response.body?.getReader();
    await reader?.read();
    await reader?.cancel();
  }
  await vi.waitFor(() => {
    expect(open).toBe(0);
  });
});

it('bricht weiter ab, wenn der Aufrufer es will', async () => {
  const stop = new AbortController();
  const response = await closeWhenUnread(likeElectron)(origin, {
    signal: stop.signal,
  });
  await response.body?.getReader().read();
  stop.abort();
  await vi.waitFor(() => {
    expect(open).toBe(0);
  });
});

it('trennt Ton und Neuigkeiten von allem anderen', async () => {
  const lane = (name: string) => () => Promise.resolve(new Response(name));
  const choose = twoLanes(lane('normal'), lane('lang'));
  const ask = async (path: string) =>
    (await choose(`http://sonora${path}`)).text();
  expect(await ask('/api/stream/t1?format=raw')).toBe('lang');
  expect(await ask('/api/v1/radio-stations/r1/stream')).toBe('lang');
  expect(await ask('/api/v1/jams/j1/events')).toBe('lang');
  expect(await ask('/api/v1/cover/c1')).toBe('normal');
  expect(await ask('/api/v1/tracks/events-song')).toBe('normal');
});
