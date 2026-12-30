import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Burner, type LaunchBurner } from '../src/main/burning/burner.js';
import { makeCdText } from '../src/main/burning/cd-text.js';
import { checkSound } from '../src/main/burning/check.js';
import {
  audioTracks,
  discId,
  readCdText,
  tocQuery,
} from '../src/main/ripping/disc-info.js';
import { safeName } from '../src/main/ripping/files.js';
import { Ripper } from '../src/main/ripping/ripper.js';
import { DEFAULT_RIP_SETTINGS, type RipSettings } from '../src/shared/rip.js';

const RELEASE = '11111111-2222-4333-8444-555555555555';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-rip-'));
const drive = path.resolve(import.meta.dirname, 'burner/fake-drive.mjs');

/** Das Test-Laufwerk, angeschlossen wie der echte Helfer. */
const launch: LaunchBurner = (onMessage, onExit) => {
  const child = spawn(process.execPath, [drive], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  child.on('exit', onExit);
  createInterface({ input: child.stdout }).on('line', (line) => {
    onMessage(JSON.parse(line) as Parameters<typeof onMessage>[0]);
  });
  return {
    send: (order) => child.stdin.write(`${JSON.stringify(order)}\n`),
    end: () => child.stdin.end(),
  };
};

let isKnown = true;
let server: http.Server;
let base = '';

beforeAll(async () => {
  server = http.createServer((request, response) => {
    if (request.url?.startsWith('/ws/2/discid/') && isKnown) {
      response.setHeader('content-type', 'application/json');
      response.end(
        JSON.stringify({
          releases: [
            {
              id: RELEASE,
              title: 'Sommer / am See?',
              date: '2001-06-01',
              'artist-credit': [{ name: 'Die Übung' }],
              media: [
                {
                  tracks: ['Eins', 'Zwei', 'Drei'].map((title) => ({ title })),
                },
              ],
            },
          ],
        }),
      );
      return;
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  base = `http://127.0.0.1:${String(typeof address === 'object' ? address?.port : 0)}`;
});

afterAll(() => {
  server.close();
  fs.rmSync(work, { recursive: true, force: true });
});

function makeRipper(settings: Partial<RipSettings> = {}) {
  const engine = new Burner(launch, () => undefined);
  const root = fs.mkdtempSync(path.join(work, 'musik-'));
  const done: string[] = [];
  const ripper = new Ripper({
    work: path.join(work, 'roh'),
    engine,
    ffmpeg: 'ffmpeg',
    sources: { fetch, musicBrainz: base, coverArt: base },
    getSettings: () => ({ ...DEFAULT_RIP_SETTINGS, ...settings }),
    getDefaultFolder: () => root,
    onChange: () => undefined,
    onDone: (_, folder) => done.push(folder),
  });
  return { ripper, engine, root, done };
}

const settled = async (ripper: Ripper) => {
  while (ripper.state.phase === 'ripping') {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

const probe = (file: string) =>
  execFileSync('ffprobe', ['-v', 'error', '-show_format', file], {
    encoding: 'utf8',
  });

describe('Inhaltsverzeichnis', () => {
  const toc = {
    drive: 'E:',
    tracks: [0, 15213, 32164, 46442, 63264, 80339].map((start, index) => ({
      number: index + 1,
      start,
      audio: true,
    })),
    leadOut: 95312,
    text: '',
  };

  it('bildet die Kennung wie MusicBrainz', () => {
    expect(discId(audioTracks(toc))).toBe('49HHV7Eb8UKF3aQiNmu1GR8vKTY-');
    expect(tocQuery(audioTracks(toc))).toBe(
      '1+6+95462+150+15363+32314+46592+63414+80489',
    );
  });

  it('lässt die Datenspur einer gemischten CD weg', () => {
    const tracks = audioTracks({
      ...toc,
      tracks: [
        { number: 1, start: 0, audio: true },
        { number: 2, start: 30_000, audio: false },
      ],
      leadOut: 40_000,
    });
    expect(tracks).toEqual([{ number: 1, start: 0, sectors: 18_600 }]);
  });

  it('liest CD-Text, wie Sonora ihn schreibt', () => {
    const packs = makeCdText({
      title: 'Größe',
      artist: 'Ich',
      tracks: [
        { title: 'Ein ziemlich langer erster Titel', artist: 'Ich' },
        { title: 'Zwei', artist: 'Du' },
      ],
    });
    expect(readCdText(Buffer.from(packs).toString('base64'))).toEqual({
      title: 'Größe',
      artist: 'Ich',
      tracks: [
        { title: 'Ein ziemlich langer erster Titel', artist: 'Ich' },
        { title: 'Zwei', artist: 'Du' },
      ],
    });
  });

  it('macht Namen, die Windows annimmt', () => {
    expect(safeName('AC/DC: "Live"?', 'x')).toBe('AC DC Live');
    expect(safeName('..', 'Unbekannt')).toBe('Unbekannt');
    expect(safeName('CON', 'x')).toBe('CON_');
    expect(safeName('Ende. ', 'x')).toBe('Ende');
  });
});

describe('CD einlesen', () => {
  it('holt die Namen und schreibt fertige Dateien mit Angaben', async () => {
    isKnown = true;
    const { ripper, engine, root, done } = makeRipper();
    await ripper.look();
    expect(ripper.state.source).toBe('musicbrainz');
    const [album] = ripper.state.albums;
    if (!album) throw new Error('kein Album');
    ripper.start(album, [1, 3]);
    await settled(ripper);
    expect(ripper.state).toMatchObject({ phase: 'done', done: [1, 3] });
    const folder = path.join(root, 'Die Übung', 'Sommer am See');
    expect(done).toEqual([folder]);
    expect(fs.readdirSync(folder).sort()).toEqual([
      '01 Eins.flac',
      '03 Drei.flac',
    ]);
    const tags = probe(path.join(folder, '03 Drei.flac'));
    expect(tags).toContain('Die Übung');
    expect(tags).toMatch(/track=3\/3/i);
    engine.close();
  });

  it('nimmt ohne Treffer Nummern und schreibt MP3', async () => {
    isKnown = false;
    const { ripper, engine, root } = makeRipper({
      format: 'mp3',
      mp3: 'v0',
    });
    await ripper.look();
    expect(ripper.state.source).toBe('none');
    const [album] = ripper.state.albums;
    if (!album) throw new Error('kein Album');
    ripper.start(album, [2]);
    await settled(ripper);
    expect(ripper.state.phase).toBe('done');
    expect(
      fs.readdirSync(path.join(root, 'Unbekannt', 'Unbekanntes Album')),
    ).toEqual(['02 Titel 2.mp3']);
    engine.close();
  });

  it('räumt nach dem Abbrechen auf', async () => {
    isKnown = false;
    const { ripper, engine, root } = makeRipper();
    await ripper.look();
    const [album] = ripper.state.albums;
    if (!album) throw new Error('kein Album');
    ripper.start(album, [1, 2, 3]);
    ripper.cancel();
    await settled(ripper);
    expect(ripper.state).toMatchObject({ phase: 'ready', done: [] });
    expect(fs.readdirSync(path.join(root, 'Unbekannt'))).toEqual([]);
    engine.close();
  });
});

describe('Prüfen nach dem Brennen', () => {
  async function burnAndCheck(burntTitle: string, change = 0) {
    const engine = new Burner(launch, () => undefined);
    // Das Test-Laufwerk merkt sich die CD nur, solange es läuft.
    engine.watch(true);
    const sectors = [300, 320];
    const pcm = Buffer.alloc(620 * 2352);
    for (let at = 0; at < pcm.length; at += 4)
      pcm.writeUInt32LE((at * 7919) % 4294967291, at);
    const file = path.join(work, 'ton.pcm');
    const text = path.join(work, 'text.bin');
    fs.writeFileSync(file, pcm);
    fs.writeFileSync(
      text,
      makeCdText({
        title: 'CD',
        artist: '',
        tracks: [
          { title: burntTitle, artist: '' },
          { title: 'Zwei', artist: '' },
        ],
      }),
    );
    await engine.run({
      do: 'sound',
      drive: 'probe',
      pcm: file,
      tracks: sectors,
      text,
      speed: 24,
    });
    if (change) {
      pcm.fill(change, 400 * 2352);
      fs.writeFileSync(file, pcm);
    }
    const notes = await checkSound({
      burner: engine,
      drive: 'E:',
      pcm: file,
      sectors,
      titles: ['Eins', 'Zwei'],
      hasPauses: false,
      work,
      wait: 1,
      signal: new AbortController().signal,
    });
    engine.close();
    return notes;
  }

  it('bestätigt eine gute CD', async () => {
    expect(await burnAndCheck('Eins')).toEqual([
      'Geprüft: Titel, Längen, Ton und Namen stimmen.',
    ]);
  });

  it('meldet falsche Namen und abweichenden Ton', async () => {
    expect(await burnAndCheck('Anders', 9)).toEqual([
      'Bei einem Titel weicht der Ton ab. Brenn die CD noch einmal.',
      'Die Titelnamen auf der CD stimmen nicht ganz.',
    ]);
  });
});
