import type {
  Album,
  AudioPresetsListResponse,
  FolderBrowseResponse,
  ListeningStatsResponse,
  Playlist,
  PlaylistDetailResponse,
  Track,
  TrackLyricsResponse,
} from '@sonora/core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Desktop } from '../src/main/desktop.js';
import { mergeFolders } from '../src/main/local-music.js';
import { parseLrc, readFileName } from '../src/main/local-tags.js';
import { SettingsStore } from '../src/main/settings.js';
import type { DesktopState } from '../src/shared/state.js';
import { PIXEL, writeSong } from './audio-fixture.js';

let root: string;
let music: string;
let picked: string | null;
let desktop: Desktop;

function start(): Desktop {
  const data = path.join(root, 'app');
  fs.mkdirSync(data, { recursive: true });
  return new Desktop(
    data,
    new SettingsStore(path.join(data, 'settings.json')),
    {
      version: '1.0.0',
      userName: 'Mia',
      fetch: () => Promise.reject(new Error('Ohne Server fragt niemand.')),
      seal: () => null,
      unseal: () => null,
      pickFolder: () => Promise.resolve(picked),
      shrinkImage: () => null,
      applySettings: () => undefined,
      onPlayer: () => undefined,
      onTheme: () => undefined,
      onState: () => undefined,
    },
  );
}

async function ask<T>(route: string, method = 'GET', body?: unknown) {
  const response = await desktop.handle(
    new Request(`http://app${route}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: response.status, data: (await response.json()) as T };
}

async function read<T>(route: string): Promise<T> {
  const { status, data } = await ask<T>(route);
  expect(status, route).toBe(200);
  return data;
}

async function settle(): Promise<DesktopState> {
  return vi.waitFor(async () => {
    const state = await read<DesktopState>('/__desktop/state');
    expect(state.local?.scan.running).toBe(false);
    expect(state.local?.scan.lastAt).not.toBeNull();
    return state;
  }, 8000);
}

async function rescan(): Promise<DesktopState> {
  await ask('/__desktop/folders/rescan', 'POST', {});
  return settle();
}

const titles = async (query = '') =>
  (await read<{ items: Track[] }>(`/api/v1/tracks${query}`)).items.map(
    (track) => track.title,
  );
const albums = async () =>
  (await read<{ items: Album[] }>('/api/v1/albums')).items;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-lokal-'));
  music = path.join(root, 'Musik');
  picked = music;
  const nacht = (nr: number, title: string, more = {}) => {
    writeSong(
      path.join(
        music,
        'Lina/Nachtfahrt',
        `CD ${nr > 2 ? '2' : '1'}`,
        `0${String(nr)}.wav`,
      ),
      {
        TIT2: title,
        TPE1: 'Lina Marek',
        TPE2: 'Lina Marek',
        TALB: 'Nachtfahrt',
        TRCK: String(nr),
        TPOS: nr > 2 ? '2' : '1',
        TYER: '2021',
        TCON: 'Elektro',
        ...more,
      },
      { seconds: 40, picture: nr === 1 },
    );
  };
  nacht(1, 'Abfahrt');
  nacht(2, 'Tunnel');
  nacht(3, 'Ankunft', { TPE1: 'Ostwind' });
  writeSong(path.join(music, 'Sampler/a.wav'), {
    TIT2: 'Eins',
    TPE1: 'A',
    TALB: 'Mischung',
    TCON: 'Elektro',
  });
  writeSong(path.join(music, 'Sampler/b.wav'), {
    TIT2: 'Zwei',
    TPE1: 'B',
    TALB: 'Mischung',
  });
  fs.writeFileSync(path.join(music, 'Sampler/cover.png'), PIXEL);
  writeSong(path.join(music, '07 - Mira Tal - Lose Datei.wav'), {});
  fs.writeFileSync(path.join(music, 'alt.wma'), 'x');
  fs.writeFileSync(path.join(music, 'kaputt.mp3'), '');
  fs.writeFileSync(
    path.join(music, 'Lina/Nachtfahrt/CD 1/02.lrc'),
    '[ti:Tunnel]\n[00:12.50]Licht aus\n[00:01.00]Hinein',
  );
  desktop = start();
});

afterEach(async () => {
  await desktop.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

describe('Sonora ohne Server', () => {
  it('startet mit einem Musikordner und kennt danach die ganze Musik', async () => {
    await ask('/__desktop/folders/add', 'POST', {});
    const state = await settle();
    expect(state.server).toBeNull();
    expect(state.connection).toBe('online');
    expect(state.local?.folders).toEqual([
      { path: music, name: 'Musik', missing: false, trackCount: 6 },
    ]);
    expect(state.local?.scan.skipped).toBe(2);

    const session = await read<{
      authenticated: boolean;
      user: { username: string; roleName: string };
    }>('/api/auth/session');
    expect(session).toMatchObject({
      authenticated: true,
      user: { username: 'Mia', roleName: 'user' },
    });

    const [mix, night] = await albums();
    expect(night).toMatchObject({
      title: 'Nachtfahrt',
      releaseYear: 2021,
      isCompilation: false,
    });
    expect(mix).toMatchObject({
      title: 'Mischung',
      isCompilation: true,
      albumArtistId: null,
    });
    expect(await titles(`?albumId=${String(night?.id)}`)).toEqual([
      'Abfahrt',
      'Tunnel',
      'Ankunft',
    ]);
    expect(await titles('?q=lose')).toEqual(['Lose Datei']);

    // Eingebettetes Bild und Bilddatei im Ordner
    for (const album of [mix, night]) {
      const cover = await desktop.handle(
        new Request(`http://app/api/v1/cover/${String(album?.id)}?size=512`),
      );
      expect(cover.status).toBe(200);
      expect(Buffer.from(await cover.arrayBuffer())).toEqual(PIXEL);
    }
  });

  it('spielt und spult die Originaldatei', async () => {
    await ask('/__desktop/folders/add', 'POST', {});
    await settle();
    const { items } = await read<{ items: Track[] }>(
      '/api/v1/tracks?q=Abfahrt',
    );
    const response = await desktop.handle(
      new Request(`http://app/api/stream/${String(items[0]?.id)}`, {
        headers: { range: 'bytes=0-3' },
      }),
    );
    expect(response.status).toBe(206);
    expect(await response.text()).toBe('RIFF');
    const { lyrics } = await read<TrackLyricsResponse>(
      `/api/v1/tracks/${String((await read<{ items: Track[] }>('/api/v1/tracks?q=Tunnel')).items[0]?.id)}/lyrics`,
    );
    expect(lyrics).toMatchObject({
      isSynced: true,
      source: 'sidecar',
      lines: [
        { timeMs: 1000, text: 'Hinein' },
        { timeMs: 12500, text: 'Licht aus' },
      ],
    });
  });

  it('merkt sich beim nächsten Start alles und liest nur Neues', async () => {
    await ask('/__desktop/folders/add', 'POST', {});
    await settle();
    await desktop.close();
    writeSong(path.join(music, 'Lina/Neu/01.wav'), {
      TIT2: 'Frisch',
      TPE1: 'Lina Marek',
      TALB: 'Neu',
    });
    fs.rmSync(path.join(music, 'Sampler'), { recursive: true });
    desktop = start();
    expect((await titles()).length).toBe(6);
    const state = await settle();
    expect(state.local?.scan.total).toBe(2); // die neue und die kaputte Datei
    expect(await titles()).toEqual([
      'Abfahrt',
      'Ankunft',
      'Frisch',
      'Lose Datei',
      'Tunnel',
    ]);
    expect((await albums()).map((album) => album.title)).toEqual([
      'Nachtfahrt',
      'Neu',
    ]);
  });

  it('behält die Titel, wenn das Laufwerk gerade fehlt, und löscht nie Dateien', async () => {
    await ask('/__desktop/folders/add', 'POST', {});
    await settle();
    fs.renameSync(music, `${music}-weg`);
    const gone = await rescan();
    expect(gone.local?.folders[0]?.missing).toBe(true);
    expect((await titles()).length).toBe(6);
    fs.renameSync(`${music}-weg`, music);

    await ask('/__desktop/folders/remove', 'POST', { path: music });
    await rescan();
    expect(await titles()).toEqual([]);
    expect(fs.existsSync(path.join(music, 'Sampler/a.wav'))).toBe(true);
    expect(fs.existsSync(path.join(music, 'Lina/Nachtfahrt/CD 1/01.wav'))).toBe(
      true,
    );
  });

  it('bemerkt neue Musik von selbst', async () => {
    await ask('/__desktop/folders/add', 'POST', {});
    await settle();
    writeSong(path.join(music, 'Lina/Spaet/01.wav'), {
      TIT2: 'Von selbst',
      TALB: 'Spät',
    });
    await vi.waitFor(async () => {
      expect(await titles('?q=selbst')).toEqual(['Von selbst']);
    }, 9000);
  }, 12_000);

  it('führt Playlists, Favoriten, Verlauf, Rückblick und Filter selbst', async () => {
    await ask('/__desktop/folders/add', 'POST', {});
    await settle();
    const { items } = await read<{ items: Track[] }>('/api/v1/tracks');
    const [first, second] = items;
    const { data } = await ask<{ playlist: Playlist }>(
      '/api/v1/playlists',
      'POST',
      { name: 'Unterwegs' },
    );
    const base = `/api/v1/playlists/${data.playlist.id}`;
    for (const track of [first, second])
      await ask(`${base}/tracks`, 'POST', { trackId: track?.id });
    const before = await read<PlaylistDetailResponse>(base);
    await ask(`${base}/tracks/order`, 'PUT', {
      entryIds: before.entries.map(({ entry }) => entry.id).reverse(),
    });
    await ask(base, 'PATCH', { name: 'Heimweg' });
    const after = await read<PlaylistDetailResponse>(base);
    expect(after.playlist.name).toBe('Heimweg');
    expect(after.entries.map(({ track }) => track.id)).toEqual([
      second?.id,
      first?.id,
    ]);
    await ask(`${base}/tracks/${String(after.entries[0]?.entry.id)}`, 'DELETE');
    expect((await read<PlaylistDetailResponse>(base)).entries.length).toBe(1);

    await ask('/api/v1/favorites', 'POST', {
      entityType: 'track',
      entityId: first?.id,
    });
    expect(await titles('?favoritesOnly=true')).toEqual([first?.title]);

    for (let round = 0; round < 2; round += 1) {
      await ask('/api/v1/history', 'POST', {
        trackId: first?.id,
        completed: true,
        positionMs: 0,
      });
    }
    await ask('/api/v1/history/progress', 'POST', {
      trackId: first?.id,
      positionMs: 20_000,
    });
    expect(
      (await read<{ items: unknown[] }>('/api/v1/history')).items.length,
    ).toBe(2);
    expect(
      (await read<{ items: unknown[] }>('/api/v1/history/continue')).items
        .length,
    ).toBe(1);
    const stats = await read<ListeningStatsResponse>('/api/v1/stats?range=7d');
    expect(stats.overview).toMatchObject({
      totalPlays: 2,
      uniqueTracks: 1,
      totalListenMs: 80_000,
    });
    expect(stats.yearInReview.topGenre).toBe('Elektro');
    const hubs = await read<{ mostPlayedTracks: Track[] }>(
      '/api/v1/discover/hubs',
    );
    expect(hubs.mostPlayedTracks.map((track) => track.id)).toEqual([first?.id]);

    const { builtInPresets } = await read<AudioPresetsListResponse>(
      '/api/v1/audio-presets',
    );
    const made = await ask<{ preset: { id: string } }>(
      '/api/v1/audio-presets',
      'POST',
      { name: 'Meiner', definition: builtInPresets[1] },
    );
    expect(made.status).toBe(201);
    expect(
      (await read<AudioPresetsListResponse>('/api/v1/audio-presets'))
        .customPresets,
    ).toHaveLength(1);

    // Hier führt niemand eine Liste für den Server.
    expect((await read<DesktopState>('/__desktop/state')).unsent).toBe(0);
  });

  it('blättert durch Ordner und findet Verwandtes', async () => {
    await ask('/__desktop/folders/add', 'POST', {});
    await settle();
    const top = await read<FolderBrowseResponse>('/api/v1/folders');
    expect(
      top.directories.map(({ name, trackCount, subdirectoryCount }) => [
        name,
        trackCount,
        subdirectoryCount,
      ]),
    ).toEqual([
      ['Lina', 3, 1],
      ['Sampler', 2, 0],
    ]);
    expect(top.tracks.map((track) => track.title)).toEqual(['Lose Datei']);
    const deep = await read<FolderBrowseResponse>(
      '/api/v1/folders?path=Lina/Nachtfahrt/CD%202',
    );
    expect(deep).toMatchObject({
      parentPath: 'Lina/Nachtfahrt',
      tracks: [{ title: 'Ankunft' }],
    });

    const { items } = await read<{ items: Track[] }>(
      '/api/v1/tracks?q=Abfahrt',
    );
    const radio = await read<{ items: { track: Track }[] }>(
      `/api/v1/tracks/${String(items[0]?.id)}/radio`,
    );
    expect(radio.items.map(({ track }) => track.title).sort()).toEqual([
      'Ankunft',
      'Eins',
      'Tunnel',
    ]);
  });

  it('lässt sich abbrechen und wieder verlassen', async () => {
    picked = null;
    await ask('/__desktop/folders/add', 'POST', {});
    expect((await read<DesktopState>('/__desktop/state')).local).toBeNull();
    picked = music;
    await ask('/__desktop/folders/add', 'POST', {});
    // Mitten im Einlesen: Die Datenbank darf erst danach zugehen.
    await ask('/__desktop/disconnect', 'POST', {});
    const state = await read<DesktopState>('/__desktop/state');
    expect(state).toMatchObject({ local: null, server: null });
  });

  it('sagt klar, was einen Server braucht', async () => {
    await ask('/__desktop/folders/add', 'POST', {});
    await settle();
    const answer = await ask<{ error: { code: string } }>(
      '/api/v1/jams/create',
      'POST',
      {},
    );
    expect(answer).toMatchObject({
      status: 404,
      data: { error: { code: 'NEEDS_SERVER' } },
    });
  });
});

describe('Angaben aus Dateien', () => {
  it('liest Dateinamen', () => {
    expect(readFileName('/m/03 - Wer - Was.mp3')).toEqual({
      trackNumber: 3,
      artist: 'Wer',
      title: 'Was',
    });
    expect(readFileName('/m/99 Luftballons.mp3')).toEqual({
      trackNumber: 99,
      artist: null,
      title: 'Luftballons',
    });
    expect(readFileName('/m/Nur Titel.mp3')).toEqual({
      trackNumber: null,
      artist: null,
      title: 'Nur Titel',
    });
  });

  it('liest Liedtext mit Versatz und mehreren Marken', () => {
    expect(parseLrc('[offset:500]\n[00:02.0][00:05.123]Wieder').lines).toEqual([
      { timeMs: 1500, text: 'Wieder' },
      { timeMs: 4623, text: 'Wieder' },
    ]);
    expect(parseLrc('Erste\n\nZweite')).toMatchObject({
      isSynced: false,
      lines: [{ text: 'Erste' }, { text: 'Zweite' }],
    });
  });

  it('führt überlappende Ordner zusammen', () => {
    const at = (...parts: string[]) => path.resolve('/', ...parts);
    expect(mergeFolders([at('m')], at('m', 'a'))).toEqual([at('m')]);
    expect(mergeFolders([at('m', 'a')], at('m'))).toEqual([at('m')]);
    expect(mergeFolders([at('m')], at('mm'))).toEqual([at('m'), at('mm')]);
  });
});
