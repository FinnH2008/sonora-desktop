import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemotePlayerIdSchema } from '@sonora/core';
import { Desktop } from '../src/main/desktop.js';
import { nameDevice } from '../src/main/device-name.js';
import { SettingsStore } from '../src/main/settings.js';
import type { DesktopState } from '../src/shared/state.js';
import { FakeSonora } from './fake-sonora.js';

let directory: string;
let server: FakeSonora;
let desktop: Desktop;

function start(): Desktop {
  return new Desktop(
    directory,
    new SettingsStore(path.join(directory, 'settings.json')),
    {
      version: '1.0.0',
      userName: 'Mia',
      deviceName: 'Arbeitszimmer',
      pickFolder: () => Promise.resolve(null),
      launchEngine: () => {
        throw new Error('Hier gibt es einen Server.');
      },
      fetch: server.fetch,
      seal: (secret) => Buffer.from(secret).toString('base64'),
      unseal: (sealed) => Buffer.from(sealed, 'base64').toString(),
      applySettings: () => undefined,
      onPlayer: () => undefined,
      onTheme: () => undefined,
      onState: () => undefined,
      update: null,
      toggleMini: () => undefined,
      showMain: () => undefined,
      launchBurner: null,
      musicDirectory: '/nirgends',
      lookup: { musicBrainz: 'http://mb', coverArt: 'http://art' },
      ai: null,
      ffmpeg: 'ffmpeg',
      onDisc: () => undefined,
      printSleeve: () => Promise.resolve(),
    },
  );
}

function ask(route: string, init: RequestInit = {}): Promise<Response> {
  return desktop.handle(new Request(`http://app${route}`, init));
}

async function read<T = Record<string, unknown>>(route: string): Promise<T> {
  const response = await ask(route);
  expect(response.status, route).toBe(200);
  return (await response.json()) as T;
}

function post(route: string, body: unknown, method = 'POST') {
  return ask(route, { method, body: JSON.stringify(body) });
}

async function signIn() {
  await post('/__desktop/connect', { address: 'musik.test' });
  return post('/api/auth/login', { username: 'mia', password: 'x' });
}

async function take(kind: string, id: string): Promise<number> {
  const response = await post('/__desktop/collections/add', {
    kind,
    id,
    wait: true,
  });
  return ((await response.json()) as { saved: number }).saved;
}

async function goOffline() {
  server.down = true;
  await post('/__desktop/retry', {});
  expect(desktop.state.connection).toBe('lost');
}

beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-desktop-'));
  server = new FakeSonora();
  desktop = start();
});

afterEach(async () => {
  await desktop.close();
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
});

describe('Anmelden', () => {
  it('behält den Schlüssel im Hauptprozess', async () => {
    const response = await signIn();
    expect(response.headers.get('x-sonora-session')).toBeNull();
    expect(await response.json()).toEqual({ user: server.user });
    const session = await read('/api/auth/session');
    expect(session.authenticated).toBe(true);
    const file = fs.readFileSync(path.join(directory, 'settings.json'), 'utf8');
    expect(file).not.toContain(server.token);
  });

  it('bleibt nach einem Neustart angemeldet', async () => {
    await signIn();
    await desktop.close();
    desktop = start();
    expect((await read('/api/auth/session')).authenticated).toBe(true);
  });

  it('nennt das Problem, wenn dort niemand antwortet', async () => {
    server.down = true;
    const response = await post('/__desktop/connect', { address: 'weg.test' });
    expect(response.status).toBe(400);
    expect(await response.text()).toContain('antwortet niemand');
  });
});

describe('Lautsprecher für das Handy', () => {
  it('bietet sich erst nach der Anmeldung an und bleibt derselbe', async () => {
    expect(desktop.state.speakerOffer).toBeNull();
    await signIn();
    const offer = desktop.state.speakerOffer;
    expect(offer?.name).toBe('Arbeitszimmer');
    expect(RemotePlayerIdSchema.safeParse(offer?.id).success).toBe(true);
    await desktop.close();
    expect(server.requests.at(-1)).toMatchObject({
      method: 'DELETE',
      path: `/api/v1/remote-players/${offer?.id ?? ''}`,
    });
    desktop = start();
    expect(desktop.state.speakerOffer).toEqual(offer);
  });

  it('verschwindet auf Wunsch und ohne Verbindung', async () => {
    await signIn();
    await post('/__desktop/settings', { asSpeaker: false });
    expect(desktop.state.speakerOffer).toBeNull();
    await post('/__desktop/settings', { asSpeaker: true });
    expect(desktop.state.speakerOffer).not.toBeNull();
    await goOffline();
    expect(desktop.state.speakerOffer).toBeNull();
  });

  it('klingt nicht nach einem Namen, den sich Windows ausgedacht hat', () => {
    expect(nameDevice('Arbeitszimmer', 'Mia')).toBe('Arbeitszimmer');
    expect(nameDevice('mia-pc.fritz.box', 'Mia')).toBe('mia-pc');
    expect(nameDevice('DESKTOP-4F2K19Q', 'Mia')).toBe('PC von Mia');
    expect(nameDevice('LAPTOP-QX81', 'Mia')).toBe('Laptop von Mia');
    expect(nameDevice('localhost', '')).toBe('PC');
    expect(nameDevice('x'.repeat(90), 'Mia')).toHaveLength(60);
  });
});

describe('Server wechseln', () => {
  beforeEach(signIn);

  it('merkt sich Server und Anmeldung', async () => {
    await take('album', 'a1');
    await post('/__desktop/disconnect', {});
    expect(desktop.state.server).toBeNull();
    const [known] = desktop.state.knownServers;
    expect(known).toEqual({
      origin: 'https://musik.test',
      name: 'Sonora',
      userName: 'mia',
    });
    // Auch wenn der Server aus ist, kommt man an seinen Koffer.
    server.down = true;
    await post('/__desktop/connect', { address: 'https://musik.test' });
    expect(desktop.state.knownServers).toEqual([]);
    expect(desktop.state.userName).toBe('mia');
    expect(desktop.state.collections).toHaveLength(1);
  });

  it('kommt auch aus der Anmeldung wieder heraus', async () => {
    await post('/api/auth/logout', {});
    expect(desktop.state.server).not.toBeNull();
    await post('/__desktop/disconnect', {});
    expect(desktop.state.server).toBeNull();
    expect(desktop.state.knownServers[0]?.userName).toBeNull();
    await post('/__desktop/connect', { address: 'https://musik.test' });
    expect((await read('/api/auth/session')).authenticated).toBe(false);
  });

  it('entfernt einen Server samt Anmeldung und Koffer', async () => {
    await take('album', 'a1');
    const accounts = path.join(directory, 'accounts');
    expect(fs.readdirSync(accounts)).toHaveLength(1);
    await post('/__desktop/servers/remove', { origin: 'https://musik.test' });
    expect(desktop.state.server).toBeNull();
    expect(desktop.state.knownServers).toEqual([]);
    expect(fs.readdirSync(accounts)).toEqual([]);
    expect(server.requests.at(-1)?.path).toBe('/api/auth/logout');
  });

  it('entfernt auch einen früheren Server', async () => {
    await post('/__desktop/disconnect', {});
    await post('/__desktop/servers/remove', { origin: 'https://musik.test' });
    expect(desktop.state.knownServers).toEqual([]);
  });
});

/** Songtexte kommen erst, wenn alle Titel da sind. */
async function waitForLyrics(count: number): Promise<void> {
  await vi.waitFor(() => {
    const asked = server.requests.filter((r) => r.path.includes('/lyrics'));
    expect(asked.length).toBeGreaterThanOrEqual(count);
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
}

describe('Mitnehmen', () => {
  beforeEach(signIn);

  it('lädt erst die Musik und dann die Songtexte', async () => {
    await take('album', 'a1');
    await waitForLyrics(2);
    const paths = server.requests.map((r) => r.path);
    const lastAudio = paths.findLastIndex((p) => p.includes('/api/stream/'));
    const firstLyrics = paths.findIndex((p) => p.includes('/lyrics'));
    expect(firstLyrics).toBeGreaterThan(lastAudio);
  });

  it('nimmt einen neuen Titel der Playlist gleich mit', async () => {
    await take('playlist', 'p1');
    server.playlistTrackIds = ['t1', 't3', 't4'];
    await post('/api/v1/playlists/p1/tracks', { trackIds: ['t4'] });
    await vi.waitFor(
      () => {
        expect(desktop.state.collections[0]?.done).toBe(3);
      },
      { timeout: 4000 },
    );
  });

  it('spielt ein Album ohne Server, auch nach einem Neustart', async () => {
    expect(await take('album', 'a1')).toBe(2);
    await waitForLyrics(2);
    await goOffline();
    await desktop.close();
    desktop = start();
    await desktop.link.probe();

    expect((await read('/api/auth/session')).user).toEqual(server.user);

    const albums = await read<{ items: { id: string; quality?: string }[] }>(
      '/api/v1/albums',
    );
    expect(albums.items.map((album) => album.id)).toEqual(['a1']);
    expect(['lossless', 'hires']).toContain(albums.items[0]?.quality);
    const detail = await read<{ tracks: { id: string }[] }>(
      '/api/v1/albums/a1',
    );
    expect(detail.tracks.map((track) => track.id)).toEqual(['t1', 't2']);
    const audio = await ask('/api/stream/t1?format=opus');
    expect(new Uint8Array(await audio.arrayBuffer())).toEqual(
      server.audio('t1'),
    );
    const part = await ask('/api/stream/t1', {
      headers: { range: 'bytes=4-7' },
    });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('t1-t');
    expect((await ask('/api/v1/cover/t1?size=128')).status).toBe(200);
    const lyrics = await read<{ lyrics: { rawLyrics: string } }>(
      '/api/v1/tracks/t1/lyrics',
    );
    expect(lyrics.lyrics.rawLyrics).toBe('la la');
  });

  it('findet offline nur, was da ist, ohne auf Umlaute zu achten', async () => {
    await take('track', 't3');
    await goOffline();
    const found = await read<{ tracks: { id: string }[] }>(
      '/api/v1/search?q=ubung titel',
    );
    expect(found.tracks.map((track) => track.id)).toEqual(['t3']);
    expect((await ask('/api/v1/albums/a1')).status).toBe(503);
  });

  it('hat offline die passenden Lieder für ein Fest', async () => {
    await take('track', 't3');
    await take('track', 't4');
    await goOffline();
    const list = await read<{
      occasions: { id: string; trackCount: number; matchCount: number }[];
    }>('/api/v1/occasions');
    expect(list.occasions[0]).toMatchObject({
      id: 'weihnachten',
      trackCount: 1,
      matchCount: 1,
    });
    const detail = await read<{ tracks: { id: string }[] }>(
      '/api/v1/occasions/weihnachten',
    );
    expect(detail.tracks.map((track) => track.id)).toEqual(['t4']);
  });

  it('füllt offline die Party auf und mischt sie auf Wunsch neu', async () => {
    server.genre = 'Dance';
    for (const id of ['t1', 't2', 't3', 't4']) await take('track', id);
    await goOffline();
    const party = (query = '') =>
      read<{
        occasion: { trackCount: number; matchCount: number };
        tracks: { id: string }[];
      }>(`/api/v1/occasions/silvester${query}`);
    const first = await party();
    // „Stille Nacht“ hat auf der Silvesterparty nichts verloren.
    expect(first.tracks.map(({ id }) => id).sort()).toEqual(['t1', 't2', 't3']);
    expect(first.occasion).toMatchObject({ trackCount: 3, matchCount: 0 });
    expect(await party()).toEqual(first);
    const orders = new Set<string>();
    for (let mix = 0; mix < 8; mix += 1) {
      const { tracks } = await party(`?mix=${String(mix)}`);
      orders.add(tracks.map(({ id }) => id).join());
    }
    expect(orders.size).toBeGreaterThan(1);
    expect((await party('?only=matches')).tracks).toEqual([]);
  });

  it('kennt offline die Erscheinungsjahre für die Playlist-Ansicht', async () => {
    await take('track', 't1');
    await take('track', 't3');
    await goOffline();
    const answer = await post('/api/v1/tracks/features/batch', {
      trackIds: ['t1', 't3', 'fehlt'],
    });
    expect(await answer.json()).toMatchObject({
      years: { t1: 1999, t3: 2021 },
    });
  });

  it('zeigt offline keinen Download der KI, der stehen geblieben ist', async () => {
    await take('track', 't3');
    const path = '/api/v1/ai-playlists/status';
    expect(await read(path)).toMatchObject({ download: { percent: 43 } });
    await goOffline();
    expect(await read(path)).toMatchObject({ enabled: true, download: null });
  });

  it('behält Titel, die noch in einer anderen Sammlung stecken', async () => {
    await take('album', 'a1');
    await take('playlist', 'p1');
    await post('/__desktop/collections/remove', { kind: 'album', id: 'a1' });
    const { ids } = await read<{ ids: string[] }>('/__desktop/offline-tracks');
    expect(ids.sort()).toEqual(['t1', 't3']);
  });

  it('gleicht eine Playlist ab, sobald der Server wieder da ist', async () => {
    await take('playlist', 'p1');
    await goOffline();
    server.playlistTrackIds = ['t3', 't2'];
    server.down = false;
    await post('/__desktop/retry', {});
    await vi.waitFor(async () => {
      const { ids } = await read<{ ids: string[] }>(
        '/__desktop/offline-tracks',
      );
      expect(ids.sort()).toEqual(['t2', 't3']);
    });
  });

  it('meldet Titel, die nach mehreren Versuchen nicht kommen', async () => {
    server.failing.add('t2');
    expect(await take('album', 'a1')).toBe(1);
    expect(desktop.state.collections[0]).toMatchObject({ done: 1, failed: 1 });
    server.failing.clear();
    await post('/__desktop/transfer/resume', {});
    await vi.waitFor(() => {
      expect(desktop.state.collections[0]?.done).toBe(2);
    });
  });

  it('lädt nach einer Unterbrechung weiter', async () => {
    const state = await post('/__desktop/collections/add', {
      kind: 'album',
      id: 'a2',
    });
    expect(state.status).toBe(200);
    await post('/__desktop/transfer/pause', {});
    await desktop.close();
    desktop = start();
    await vi.waitFor(() => {
      expect(desktop.state.collections[0]?.done).toBe(2);
    });
    // AIFF kann die App nicht abspielen, also kommt es umgewandelt.
    expect(
      server.requests.some((r) =>
        r.path.startsWith('/api/stream/t4?format=aac'),
      ),
    ).toBe(true);
  });

  it('zeigt einem anderen Konto die Musik des ersten nicht', async () => {
    await take('album', 'a1');
    server.user = { id: 'u2', username: 'ben', roleName: 'user' };
    await post('/api/auth/login', { username: 'ben', password: 'x' });
    expect(desktop.state.collections).toEqual([]);
    server.user = { id: 'u1', username: 'mia', roleName: 'user' };
    await post('/api/auth/login', { username: 'mia', password: 'x' });
    expect(desktop.state.storage.trackCount).toBe(2);
  });
});

describe('Unterwegs geändert', () => {
  it('trägt Favoriten und gehörte Titel beim Server nach', async () => {
    await signIn();
    await take('album', 'a1');
    await goOffline();
    await post('/api/v1/favorites', { entityType: 'track', entityId: 't1' });
    const { tracks } = await read<{ tracks: { id: string }[] }>(
      '/api/v1/favorites',
    );
    expect(tracks.map((track) => track.id)).toEqual(['t1']);
    await post('/api/v1/history', { trackId: 't1' });
    for (const positionMs of [100, 200]) {
      await post('/api/v1/history/progress', { trackId: 't1', positionMs });
    }
    expect(desktop.state.unsent).toBe(3);

    server.down = false;
    await post('/__desktop/retry', {});
    await vi.waitFor(() => {
      expect(desktop.state.unsent).toBe(0);
    });
    const writes = server.requests.filter(
      (r) => r.method === 'POST' && r.path.startsWith('/api/v1/'),
    );
    expect(writes.map((r) => r.path)).toEqual([
      '/api/v1/favorites',
      '/api/v1/history',
      '/api/v1/history/progress',
    ]);
    expect(writes[2]?.body).toContain('200');
  });

  it('fragt den Server im Offline-Modus nicht', async () => {
    await signIn();
    const response = await post('/__desktop/offline', { chosen: true });
    expect(((await response.json()) as DesktopState).connection).toBe('chosen');
    const before = server.requests.length;
    expect((await ask('/api/v1/stats')).status).toBe(503);
    expect(server.requests.length).toBe(before);
  });
});
