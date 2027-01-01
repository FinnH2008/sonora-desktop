import type {
  BackupsResponse,
  Playlist,
  PlaylistDetailResponse,
  SpokenHomeResponse,
  Track,
} from '@sonora/core';
import { execFileSync } from 'node:child_process';
import Fastify from 'fastify';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isInside } from '../src/engine/folders.js';
import { type Engine, startEngine } from '../src/engine/engine.js';
import { HomeNetwork, isOpenAtHome } from '../src/engine/home-network.js';
import { Desktop } from '../src/main/desktop.js';
import { type LaunchEngine, LocalEngine } from '../src/main/local-engine.js';
import { SettingsStore } from '../src/main/settings.js';
import { writeSong } from './audio-fixture.js';

const project = path.resolve(import.meta.dirname, '..');
let root: string;
let music: string;
let picked: string | null;
let desktop: Desktop;
let crash: () => Promise<void>;
let calls: string[];

/** Der echte Kern, nur ohne eigenen Prozess. */
const launchEngine: LaunchEngine = (options, onMessage, onExit) => {
  const engine: Promise<Engine> = startEngine(
    {
      ...options,
      guestPage: path.join(project, 'vendor/sonora/web/public'),
      migrations: path.join(project, 'vendor/sonora/db/migrations'),
    },
    (status) => {
      onMessage({ type: 'status', status });
    },
    () => {
      onMessage({ type: 'restarting' });
      void stop();
    },
  );
  engine.then(
    ({ origin, token }) => {
      onMessage({ type: 'ready', origin, token });
    },
    () => {
      onExit();
    },
  );
  const stop = async () => {
    await (await engine).close();
    onExit();
  };
  crash = stop;
  return {
    kill: () => undefined,
    post: (message) => {
      if (message.type === 'close') void stop();
      if (message.type !== 'call') return;
      const { id, name, argument = '' } = message;
      calls.push(name);
      void engine
        .then((running): Promise<unknown> => running.calls[name](argument))
        .then(
          (value) => {
            onMessage({ type: 'answer', id, value });
          },
          (error: unknown) => {
            onMessage({ type: 'problem', id, message: String(error) });
          },
        );
    },
  };
};

function start(): Desktop {
  const data = path.join(root, 'app');
  fs.mkdirSync(data, { recursive: true });
  return new Desktop(
    data,
    new SettingsStore(path.join(data, 'settings.json')),
    {
      version: '1.0.0',
      userName: 'Mia',
      deviceName: 'Arbeitszimmer',
      fetch,
      seal: () => null,
      unseal: () => null,
      pickFolder: () => Promise.resolve(picked),
      launchEngine,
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

async function read<T>(route: string): Promise<T> {
  const response = await ask(route);
  expect(response.status, route).toBe(200);
  return (await response.json()) as T;
}

async function send<T>(route: string, body: unknown, method = 'POST') {
  const response = await ask(route, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(response.ok, `${route} ${String(response.status)}`).toBe(true);
  return (await response.json()) as T;
}

async function tracks(): Promise<Track[]> {
  return (await read<{ items: Track[] }>('/api/v1/tracks?limit=100')).items;
}

async function untilTracks(count: number): Promise<Track[]> {
  await vi.waitFor(
    () => {
      const { storage, local } = desktop.state;
      expect(storage.trackCount).toBe(count);
      expect(local?.scan.running).toBe(false);
    },
    { timeout: 15_000, interval: 50 },
  );
  return tracks();
}

function song(file: string, title: string, album = 'Erstes Album'): void {
  writeSong(path.join(music, file), {
    TIT2: title,
    TPE1: 'Die Übung',
    TALB: album,
  });
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-lokal-'));
  music = path.join(root, 'Müsik');
  song('Übung/01 Eins.wav', 'Eins');
  song('Übung/02 Zwei.wav', 'Zwei');
  picked = music;
  calls = [];
  desktop = start();
});

afterEach(async () => {
  await desktop.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('ohne Server', () => {
  it('liest einen Ordner ein und spielt daraus', async () => {
    await send('/__desktop/folders/add', {});
    const [first] = await untilTracks(2);
    expect(desktop.state.local?.folders).toEqual([
      {
        path: fs.realpathSync(music),
        name: 'Müsik',
        missing: false,
        trackCount: 2,
      },
    ]);
    expect(desktop.state.collections[0]).toMatchObject({
      title: 'Erstes Album',
      subtitle: 'Die Übung',
      total: 2,
    });

    const part = await ask(`/api/stream/${first?.id ?? ''}?format=raw`, {
      headers: { range: 'bytes=0-3' },
    });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('RIFF');

    const session = await read<Record<string, unknown>>('/api/auth/session');
    expect(session).toMatchObject({ user: { username: 'Mia' } });
    expect(session.sessionToken).toBeUndefined();
  });

  it('kann fast alles, was ein Server kann', async () => {
    await send('/__desktop/folders/add', {});
    const [first] = await untilTracks(2);
    const trackId = first?.id ?? '';

    const { playlist } = await send<{ playlist: Playlist }>(
      '/api/v1/playlists',
      { name: 'Morgens' },
    );
    await send(`/api/v1/playlists/${playlist.id}/tracks`, { trackId });
    expect(
      (await read<PlaylistDetailResponse>(`/api/v1/playlists/${playlist.id}`))
        .entries,
    ).toHaveLength(1);
    const m3u = await ask(`/api/v1/playlists/${playlist.id}/export.m3u8`);
    expect(await m3u.text()).toContain('#EXTM3U');

    for (const route of [
      '/api/v1/galaxy',
      '/api/v1/occasions',
      '/api/v1/collections',
      '/api/v1/alarms',
      '/api/v1/jams',
      '/api/v1/discover/hubs',
      '/api/v1/stats',
      '/api/v1/admin/settings',
      '/api/v1/admin/dlna/status',
      '/api/v1/scrobbling/status',
      '/api/v1/radio-stations',
      '/api/v1/ai-playlists/status',
      '/api/v1/admin/analysis/status',
    ]) {
      await read(route);
    }
  });

  it('liest auch aus Büchern vor, getrennt von der Musik', async () => {
    song('Hörbücher/Momo/01.wav', 'Kapitel 1', 'Momo');
    song('Hörbücher/Momo/02.wav', 'Kapitel 2', 'Momo');
    await send('/__desktop/folders/add', {});
    await untilTracks(4);
    const home = () => read<SpokenHomeResponse>('/api/v1/spoken/home');
    expect(await home()).toMatchObject({
      books: [],
      folder: { isReadable: false },
    });

    picked = path.join(music, 'Hörbücher');
    const answer = await send<{ path: string }>('/__desktop/folders/pick', {});
    await send('/api/v1/spoken/folder', answer, 'PUT');
    const book = await vi.waitFor(async () => {
      const [first] = (await home()).books;
      if (!first) throw new Error('Noch kein Buch');
      return first;
    });
    expect(book).toMatchObject({ title: 'Momo', isOnShelf: true });
    expect(await untilTracks(2)).toHaveLength(2);
    const part = await ask(`/api/v1/spoken/books/${book.id}/parts/1/audio`, {
      headers: { range: 'bytes=0-3' },
    });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('RIFF');
  });

  it('merkt sich alles über einen Neustart', async () => {
    await send('/__desktop/folders/add', {});
    const [first] = await untilTracks(2);
    await send('/api/v1/playlists', { name: 'Bleibt' });
    await desktop.close();
    desktop = start();
    const again = await untilTracks(2);
    expect(again.map(({ id }) => id)).toContain(first?.id);
    const { playlists } = await read<{ playlists: Playlist[] }>(
      '/api/v1/playlists',
    );
    expect(playlists.map(({ name }) => name)).toContain('Bleibt');
  });

  it('nimmt neue Dateien von selbst auf', async () => {
    await send('/__desktop/folders/add', {});
    await untilTracks(2);
    song('Übung/03 Drei.wav', 'Drei');
    await send('/__desktop/folders/rescan', {});
    expect((await untilTracks(3)).map(({ title }) => title)).toContain('Drei');
  });

  it('behält Titel, wenn der übergeordnete Ordner dazukommt', async () => {
    picked = path.join(music, 'Übung');
    await send('/__desktop/folders/add', {});
    const before = await untilTracks(2);
    song('Neu/01 Vier.wav', 'Vier', 'Zweites Album');
    picked = music;
    await send('/__desktop/folders/add', {});
    const after = await untilTracks(3);
    expect(desktop.state.local?.folders).toHaveLength(1);
    for (const { id } of before) {
      expect(after.map((track) => track.id)).toContain(id);
    }
    // Ein Ordner, der schon drinsteckt, ändert nichts.
    picked = path.join(music, 'Neu');
    await send('/__desktop/folders/add', {});
    expect(desktop.state.local?.folders).toHaveLength(1);
  });

  it('vergisst einen entfernten Ordner auch nach dem Neustart', async () => {
    await send('/__desktop/folders/add', {});
    await untilTracks(2);
    await send('/__desktop/folders/remove', { path: fs.realpathSync(music) });
    expect(desktop.state.storage.trackCount).toBe(0);
    expect(fs.existsSync(path.join(music, 'Übung/01 Eins.wav'))).toBe(true);
    await desktop.close();
    desktop = start();
    await untilTracks(0);
    expect(desktop.state.local?.folders).toEqual([]);
  });

  it('wandelt Formate um, die das Fenster nicht spielt', async () => {
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-i',
      path.join(music, 'Übung/01 Eins.wav'),
      '-c:a',
      'alac',
      '-metadata',
      'title=Apfel',
      path.join(music, 'Apfel.m4a'),
    ]);
    await send('/__desktop/folders/add', {});
    const apple = (await untilTracks(3)).find(({ title }) => title === 'Apfel');
    expect(apple?.container).toBe('ALAC');
    const response = await ask(`/api/stream/${apple?.id ?? ''}?format=raw`);
    expect(response.headers.get('content-type')).toBe('audio/mpeg');
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(500);
  });

  it('fängt sich, wenn der Kern abstürzt', async () => {
    await send('/__desktop/folders/add', {});
    await untilTracks(2);
    await crash();
    await vi.waitFor(async () => {
      expect(await tracks()).toHaveLength(2);
    }, 10_000);
  });
});

describe('Sicherung', () => {
  it('holt ohne Server einen früheren Stand zurück', async () => {
    await send('/__desktop/folders/add', {});
    await untilTracks(2);
    await send('/api/v1/playlists', { name: 'Von früher' });
    await send('/api/v1/admin/backups', {});
    const saved = await vi.waitFor(async () => {
      const list = await read<BackupsResponse>('/api/v1/admin/backups');
      expect(list.job).toBeNull();
      expect(list.lastError).toBeNull();
      expect(list.canRestore).toBe(true);
      const manual = list.backups.find(({ reason }) => reason === 'manual');
      expect(manual?.sizeBytes).toBeGreaterThan(1000);
      return { id: manual?.id ?? '', bootId: list.bootId };
    }, 10_000);
    const names = async () =>
      (
        await read<{ playlists: Playlist[] }>('/api/v1/playlists')
      ).playlists.map(({ name }) => name);
    await send('/api/v1/playlists', { name: 'Danach' });
    expect(await names()).toContain('Danach');

    await send(
      `/api/v1/admin/backups/${encodeURIComponent(saved.id)}/restore`,
      {},
    );
    await vi.waitFor(async () => {
      const list = await read<BackupsResponse>('/api/v1/admin/backups');
      expect(list.bootId).not.toBe(saved.bootId);
      expect(list.backups.map(({ reason }) => reason)).toContain('restore');
    }, 10_000);
    expect(await names()).toContain('Von früher');
    expect(await names()).not.toContain('Danach');
    expect(await tracks()).toHaveLength(2);
  });
});

describe('Kern', () => {
  it('versucht es bei Fehlstarts neu und gibt dann ehrlich auf', async () => {
    vi.useFakeTimers();
    let starts = 0;
    let isFixed = false;
    const engine = new LocalEngine(
      (_options, onMessage, onExit) => {
        starts += 1;
        queueMicrotask(() => {
          if (isFixed)
            onMessage({ type: 'ready', origin: 'http://x', token: 't' });
          else onExit();
        });
        return {
          post: () => {
            onExit();
          },
          kill: () => undefined,
        };
      },
      () => Promise.resolve(new Response('da')),
      {
        directory: root,
        userName: 'Mia',
        folders: [],
        onChange: () => undefined,
        onReady: () => undefined,
      },
    );
    const early = engine.request('/', {});
    early.catch(() => undefined);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(starts).toBe(6);
    expect(engine.status.local.broken).toBe(true);
    await expect(early).rejects.toThrow('nicht öffnen');

    isFixed = true;
    engine.retry();
    expect(await (await engine.request('/', {})).text()).toBe('da');
    expect(engine.status.local.broken).toBe(false);
    vi.useRealTimers();
    await engine.close();
  });
});

describe('Heimnetz', () => {
  it('zeigt von außen nur Party und Lautsprecher-Musik', () => {
    for (const url of [
      '/?party=ABC',
      '/api/v1/party/ABC/state',
      '/dlna/x',
      '/cast/media/x',
    ]) {
      expect(isOpenAtHome(url), url).toBe(true);
    }
    for (const url of [
      '/',
      '/api/v1/tracks',
      '/api/auth/session',
      '/rest/ping',
      '/dlna/../api/v1/tracks',
    ]) {
      expect(isOpenAtHome(url), url).toBe(false);
    }
  });

  it('reicht nur das Erlaubte an den Kern weiter', async () => {
    const app = Fastify();
    app.get('/*', () => 'da');
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    // Eine zweite Adresse dieses Rechners steht für das WLAN.
    const home = new HomeNetwork(app, () => ['127.0.0.2']);
    const knock = async (route: string) =>
      (await fetch(`http://127.0.0.2:${String(port)}${route}`)).status;
    await expect(knock('/?party=ABC')).rejects.toThrow();
    await home.open();
    expect(await knock('/?party=ABC')).toBe(200);
    expect(await knock('/api/v1/tracks')).toBe(403);
    home.close();
    await expect(knock('/?party=ABC')).rejects.toThrow();
    await app.close();
  });

  it('geht erst auf, wenn es jemand braucht', async () => {
    await send('/__desktop/folders/add', {});
    await untilTracks(2);
    await read('/api/v1/jams');
    expect(calls).not.toContain('openHome');
    await send('/api/v1/jams', { name: 'Party' });
    expect(calls).toContain('openHome');
  });
});

describe('Ordner', () => {
  it('erkennt, was ineinander steckt', () => {
    expect(isInside('/a/b', '/a/b')).toBe(true);
    expect(isInside('/a/b', '/a/b/c')).toBe(true);
    expect(isInside('/a/b', '/a/bc')).toBe(false);
    expect(isInside('/a/b', '/a')).toBe(false);
    expect(isInside('/a', '/a/..x')).toBe(true);
  });
});
