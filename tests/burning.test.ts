import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeCdText, toLatin } from '../src/main/burning/cd-text.js';
import { fileName } from '../src/main/burning/prepare.js';
import { BurnStudio } from '../src/main/burning/studio.js';
import {
  type DiscPlan,
  type DiscTrack,
  splitTracks,
  USUAL_SECTORS,
} from '../src/shared/disc.js';
import { FakeBurner } from './fake-burner.js';

const SECTOR = 2352;

/** Stereo mit 44,1 kHz, so wie es auf einer CD liegt. */
function sine(frames: number, volume = 9000, from = 0): Buffer {
  const sound = Buffer.alloc(frames * 4);
  for (let index = 0; index < frames; index += 1) {
    const value = Math.round(Math.sin((index + from) / 17) * volume);
    sound.writeInt16LE(value, index * 4);
    sound.writeInt16LE(-value, index * 4 + 2);
  }
  return sound;
}

function wav(sound: Buffer): Buffer {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(36 + sound.length, 4);
  head.write('WAVEfmt ', 8, 'latin1');
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(2, 22);
  head.writeUInt32LE(44_100, 24);
  head.writeUInt32LE(176_400, 28);
  head.writeUInt16LE(4, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36, 'latin1');
  head.writeUInt32LE(sound.length, 40);
  return Buffer.concat([head, sound]);
}

let directory: string;
let burner: FakeBurner;
let studio: BurnStudio;
let home: string;
/** Die Musik in Sonora: Kennung zu Ton. */
let music: Map<string, Buffer>;
let done: string[];

function track(id: string): Record<string, unknown> {
  return {
    id,
    title: `Titel ${id}`,
    artistName: 'Die Übung',
    albumTitle: 'Erstes',
    albumId: 'a1',
    codec: 'wav',
    fileSizeBytes: 1000,
    durationMs: Math.round(((music.get(id)?.length ?? 0) / 176_400) * 1000),
    coverArtPath: '/x',
  };
}

async function read(address: string): Promise<Response> {
  const url = new URL(address, 'http://app');
  const id = url.pathname.split('/').at(-1) ?? '';
  const all = [...music.keys()].map(track);
  if (url.pathname.startsWith('/api/stream/')) {
    const sound = music.get(id);
    return sound
      ? new Response(new Uint8Array(wav(sound)), {
          headers: { 'content-type': 'audio/wav' },
        })
      : new Response(null, { status: 404 });
  }
  if (url.pathname.startsWith('/api/v1/cover/')) {
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: { 'content-type': 'image/webp' },
    });
  }
  if (url.pathname.startsWith('/api/v1/tracks/')) {
    return Response.json({}, { status: music.has(id) ? 200 : 404 });
  }
  if (url.pathname === '/api/v1/search') {
    const query = url.searchParams.get('q');
    return Response.json({ tracks: all.filter((t) => t.title === query) });
  }
  if (url.pathname.startsWith('/api/v1/albums/')) {
    return Response.json({
      album: { title: 'Erstes' },
      artists: [{ artistName: 'Die Übung' }],
      tracks: all,
    });
  }
  return Response.json({
    playlist: { name: 'Unterwegs' },
    entries: all.map((entry, index) => ({
      track: { ...entry, albumId: `a${String(index)}` },
    })),
  });
}

function open(): BurnStudio {
  return new BurnStudio({
    directory,
    launchBurner: burner.launch,
    ffmpeg: 'ffmpeg',
    read,
    getHome: () => home,
    onChange: () => undefined,
    onDone: (title) => {
      done.push(title);
    },
  });
}

async function untilPhase(phase: string) {
  await vi.waitFor(
    () => {
      expect(studio.state.job?.phase).toBe(phase);
    },
    { timeout: 10_000, interval: 10 },
  );
}

async function burn(plan: DiscPlan, mayErase = false) {
  studio.burn(plan, { mayErase });
  await vi.waitFor(
    () => {
      const { job } = studio.state;
      expect(['done', 'failed']).toContain(job?.phase);
    },
    { timeout: 15_000, interval: 10 },
  );
  return studio.state.job;
}

beforeEach(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-brennen-'));
  burner = new FakeBurner();
  home = 'https://musik.test';
  done = [];
  // Zwei Titel, die mitten in einem Sektor ineinander übergehen.
  music = new Map([
    ['t1', sine(300_000)],
    ['t2', sine(250_001, 9000, 300_000)],
  ]);
  studio = open();
  studio.watch(true);
  await Promise.resolve();
});

afterEach(() => {
  studio.close();
  fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
});

describe('Audio-CD', () => {
  it('brennt ein Album ohne einen einzigen Aussetzer', async () => {
    const plan = await studio.plan({ kind: 'album', id: 'a1' });
    expect(plan).toMatchObject({
      title: 'Erstes',
      subtitle: 'Die Übung',
      format: 'audio',
      isLevelled: false,
    });
    expect(await burn(plan)).toMatchObject({ phase: 'done', parts: 1 });

    const [sound] = burner.sounds;
    const whole = Buffer.concat([...music.values()]);
    expect(sound?.subarray(0, whole.length).equals(whole)).toBe(true);
    // Nur ganz am Ende füllt Stille den letzten Sektor.
    expect(sound?.subarray(whole.length).every((byte) => byte === 0)).toBe(
      true,
    );
    const order = burner.orders.find((entry) => entry.do === 'sound');
    expect(order).toMatchObject({ drive: 'd1', speed: 24 });
    const tracks = order?.do === 'sound' ? order.tracks : [];
    expect(tracks[0]).toBe(Math.round((300_000 * 4) / SECTOR));
    expect(tracks.reduce((a, b) => a + b, 0) * SECTOR).toBe(sound?.length);
    expect(burner.disc).toBe('empty');
    expect(done).toEqual(['Erstes']);
    expect(fs.existsSync(path.join(directory, 'arbeit'))).toBe(false);
  });

  it('macht gemischte Musik gleich laut', async () => {
    music = new Map([
      ['laut', sine(300_000, 30_000)],
      ['leise', sine(300_000, 3000)],
    ]);
    const plan = await studio.plan({ kind: 'playlist', id: 'p1' });
    expect(plan.isLevelled).toBe(true);
    await burn(plan);
    const sound = burner.sounds[0] ?? Buffer.alloc(0);
    const peak = (from: number) =>
      Math.max(
        ...Array.from({ length: 4000 }, (_, i) =>
          sound.readInt16LE(from + i * 4),
        ),
      );
    const loud = peak(400_000);
    const quiet = peak(1_600_000);
    expect(loud / quiet).toBeLessThan(5);
    expect(quiet).toBeGreaterThan(4000);
  });

  it('füllt sehr kurze Titel auf die kleinste erlaubte Länge auf', async () => {
    music = new Map([['kurz', sine(44_100)]]);
    await burn(await studio.plan({ kind: 'album', id: 'a1' }));
    const order = burner.orders.find((entry) => entry.do === 'sound');
    expect(order?.do === 'sound' && order.tracks[0]).toBe(301);
  });

  it('verteilt lange Musik auf mehrere CDs und wartet auf den nächsten Rohling', async () => {
    burner.sectors = 600;
    burner.insert('blank');
    studio.burn(await studio.plan({ kind: 'album', id: 'a1' }), {
      mayErase: false,
    });
    await untilPhase('waiting');
    expect(studio.state.job).toMatchObject({ part: 1, parts: 2 });
    burner.insert('blank');
    await untilPhase('done');
    expect(burner.sounds).toHaveLength(2);
    expect(done).toEqual(['Erstes 1', 'Erstes 2']);
    expect(studio.list()[0]?.burns).toHaveLength(1);
  });

  it('leert eine CD-RW nur mit Erlaubnis', async () => {
    const plan = await studio.plan({ kind: 'album', id: 'a1' });
    burner.insert('rewritable');
    expect(() => {
      studio.burn(plan, { mayErase: false });
    }).toThrow('Rohling');
    expect((await burn(plan, true))?.phase).toBe('done');
    expect(burner.orders.map((order) => order.do)).toEqual([
      'erase',
      'sound',
      'eject',
    ]);
  });
});

describe('MP3-CD', () => {
  it('schreibt benannte Dateien mit Angaben', async () => {
    const plan = await studio.plan({ kind: 'album', id: 'a1' });
    await burn({ ...plan, format: 'mp3' });
    const [files = {}] = burner.folders;
    expect(Object.keys(files)).toEqual([
      '01 Die Übung - Titel t1.mp3',
      '02 Die Übung - Titel t2.mp3',
    ]);
    const file = path.join(directory, 'probe.mp3');
    fs.writeFileSync(file, files['02 Die Übung - Titel t2.mp3'] ?? '');
    const probe = execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_format', '-of', 'json', file],
      { encoding: 'utf8' },
    );
    expect((JSON.parse(probe) as { format: unknown }).format).toMatchObject({
      format_name: 'mp3',
      tags: { title: 'Titel t2', artist: 'Die Übung', track: '2' },
    });
  });

  it('macht aus jedem Titel einen erlaubten Dateinamen', () => {
    const name = (title: string) =>
      fileName({ title, artist: '' } as DiscTrack, 4, 120);
    expect(name('Was? Wo: "Hier" / Dort')).toBe('005 Was Wo Hier Dort.mp3');
    expect(name(`${'lang '.repeat(30)}...`).length).toBeLessThanOrEqual(64);
  });
});

describe('Wenn etwas nicht klappt', () => {
  it('nennt den Grund und behält die CD im Regal', async () => {
    burner.failure = 'C0AA0210';
    const job = await burn(await studio.plan({ kind: 'album', id: 'a1' }));
    expect(job?.phase).toBe('failed');
    expect(job?.problem).toContain('anderes Programm');
    expect(studio.list()[0]?.burns).toEqual([]);
  });

  it('bricht auf Wunsch ab und räumt auf', async () => {
    burner.isSlow = true;
    studio.burn(await studio.plan({ kind: 'album', id: 'a1' }), {
      mayErase: false,
    });
    await untilPhase('burning');
    expect(studio.isBusy).toBe(true);
    studio.cancel();
    await vi.waitFor(() => {
      expect(studio.state.job).toBeNull();
    });
    await vi.waitFor(() => {
      expect(fs.existsSync(path.join(directory, 'arbeit'))).toBe(false);
    });
  });

  it('sagt, welcher Titel fehlt', async () => {
    const plan = await studio.plan({ kind: 'album', id: 'a1' });
    music.delete('t2');
    const job = await burn(plan);
    expect(job?.problem).toContain('„Titel t2“ ist nicht mehr');
  });
});

describe('Regal', () => {
  it('merkt sich CDs samt Bildern über einen Neustart', async () => {
    await burn(await studio.plan({ kind: 'album', id: 'a1' }));
    studio.close();
    studio = open();
    const [disc] = studio.list();
    expect(disc).toMatchObject({ title: 'Erstes', home });
    expect(disc?.burns).toHaveLength(1);
    const cover = disc?.tracks[0]?.cover ?? '';
    expect(cover).toMatch(/^\/__desktop\/cds\/cover\/[0-9a-f]+\.webp$/);
    const file = studio.coverFile(cover.split('/').at(-1) ?? '') ?? '';
    expect(fs.existsSync(file)).toBe(true);
    studio.remove(disc?.id ?? '');
    expect(studio.list()).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
    expect(studio.coverFile('../regal.json')).toBeNull();
  });

  it('zählt ein zweites Mal dieselbe CD, andere Musik wird eine neue', async () => {
    await burn(await studio.plan({ kind: 'album', id: 'a1' }));
    const [disc] = studio.list();
    if (!disc) throw new Error('Das Regal ist leer.');
    studio.watch(true);
    burner.insert('blank');
    expect(await burn({ ...disc, title: 'Neuer Name' })).toMatchObject({
      phase: 'done',
      problem: null,
    });
    expect(studio.list()).toHaveLength(1);
    expect(studio.list()[0]).toMatchObject({ title: 'Neuer Name' });
    expect(studio.list()[0]?.burns).toHaveLength(2);
    await studio.save({ ...disc, tracks: disc.tracks.slice(1) });
    expect(studio.list()).toHaveLength(2);
    expect(studio.list()[0]?.burns).toEqual([]);
  });

  it('findet Titel wieder, die umgezogen sind', async () => {
    const disc = await studio.save(
      await studio.plan({ kind: 'album', id: 'a1' }),
    );
    home = 'local';
    const moved = [...music].map(
      ([id, sound]) => [`neu-${id}`, sound] as const,
    );
    const titles = new Map(moved.map(([id]) => [id, id.slice(4)]));
    music = new Map(moved);
    const posts: unknown[] = [];
    // Die Titel heißen noch gleich, nur ihre Kennung ist neu.
    const search = vi.fn((address: string) => {
      const url = new URL(address, 'http://app');
      if (url.pathname !== '/api/v1/search') return read(address);
      const query = url.searchParams.get('q');
      return Promise.resolve(
        Response.json({
          tracks: [...titles]
            .map(([id, old]) => ({ ...track(id), title: `Titel ${old}` }))
            .filter(({ title }) => title === query),
        }),
      );
    });
    studio.close();
    studio = new BurnStudio({
      directory,
      launchBurner: burner.launch,
      ffmpeg: 'ffmpeg',
      read: search,
      getHome: () => home,
      onChange: () => undefined,
      onDone: () => undefined,
    });
    const result = await studio.makePlaylist(disc, (address, body) => {
      posts.push([address, body]);
      return Promise.resolve({ playlist: { id: 'p9' } });
    });
    expect(result).toEqual({ id: 'p9', missing: [] });
    expect(posts).toEqual([
      ['/api/v1/playlists', { name: 'Erstes' }],
      ['/api/v1/playlists/p9/tracks', { trackId: 'neu-t1' }],
      ['/api/v1/playlists/p9/tracks', { trackId: 'neu-t2' }],
    ]);
  });
});

describe('Aufteilen', () => {
  const make = (minutes: number): DiscTrack => ({
    id: String(minutes),
    title: '',
    artist: '',
    album: '',
    durationMs: minutes * 60_000,
    mp3Bytes: minutes * 60 * 32_000,
    cover: null,
  });

  it('füllt eine CD nach der anderen', () => {
    const tracks = [30, 40, 20, 79].map(make);
    const { parts, tooLong } = splitTracks(tracks, 'audio');
    expect(parts.map((part) => part.map(({ id }) => id))).toEqual([
      ['30', '40'],
      ['20'],
      ['79'],
    ]);
    expect(tooLong).toEqual([]);
    expect(splitTracks(tracks, 'mp3').parts).toHaveLength(1);
  });

  it('kennt die Grenze von 99 Titeln und zu lange Stücke', () => {
    const many = Array.from({ length: 100 }, () => make(0.5));
    expect(splitTracks(many, 'audio').parts).toHaveLength(2);
    expect(splitTracks([make(90)], 'audio')).toMatchObject({
      parts: [],
      tooLong: [{ id: '90' }],
    });
    expect(USUAL_SECTORS / 75 / 60).toBeCloseTo(79.9, 0);
  });
});

describe('CD-Text', () => {
  it('passt auch bei 99 langen Titeln in den Vorspann', () => {
    const packs = makeCdText({
      title: 'Sehr viel Musik',
      artist: 'Verschiedene',
      tracks: Array.from({ length: 99 }, (_, index) => ({
        title: `Ein ausgesprochen langer Titel Nummer ${String(index)}`,
        artist: 'Ein ebenso langer Name für eine Band',
      })),
    });
    expect(packs.length % 18).toBe(0);
    expect(packs.length / 18).toBeLessThanOrEqual(255);
    expect(packs.at(-18)).toBe(0x8f);
  });

  it('ersetzt, was ein Radio nicht anzeigen kann', () => {
    expect(toLatin('„Größe“ – Łódź …')).toBe('"Größe" - Lódz ...');
    expect(toLatin('日本')).toBe('??');
  });
});
