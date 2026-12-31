import fs from 'node:fs';
import path from 'node:path';
import { audioTracks, readCdText, TocSchema } from '../ripping/disc-info.js';
import type { Burner } from './burner.js';
import { toLatin } from './cd-text.js';

const SECTOR = 2352;
/** Nach dem Brennen braucht das Laufwerk einen Moment, bis es die CD kennt. */
const ATTEMPTS = 8;
/** Auf so viele Sektoren genau müssen die Längen stimmen. */
const SLACK = 4;
/** Die Pause, die Titel für Titel gebrannte CDs dazwischen haben. */
const PAUSE = 150;
const SAMPLE = 8;
/** Laufwerke treffen eine Stelle nur ungefähr; so weit wird gesucht. */
const AROUND = 40;
const NEEDLE = 4096;

export interface SoundCheck {
  burner: Burner;
  drive: string;
  /** Der Ton, wie er gebrannt wurde, alle Titel am Stück. */
  pcm: string;
  sectors: number[];
  titles: string[];
  hasPauses: boolean;
  work: string;
  wait: number;
  signal: AbortSignal;
}

const COULD_NOT =
  'Die CD konnte nach dem Brennen nicht erneut gelesen werden. Sie wurde nicht geprüft.';

async function readToc(check: SoundCheck) {
  for (let attempt = 1; ; attempt += 1) {
    check.signal.throwIfAborted();
    try {
      const answer = await check.burner.run({
        do: 'toc',
        drive: check.drive,
      });
      return TocSchema.parse(answer.toc);
    } catch (error) {
      if (attempt === ATTEMPTS) throw error;
      await new Promise((resolve) => setTimeout(resolve, check.wait));
    }
  }
}

/** Kommt das gelesene Stück so im Original vor? */
async function isSame(
  source: fs.promises.FileHandle,
  sample: Buffer,
  from: number,
): Promise<boolean> {
  const at = Math.max(0, from - AROUND) * SECTOR;
  const window = Buffer.alloc((SAMPLE + 2 * AROUND) * SECTOR);
  const { bytesRead } = await source.read(window, 0, window.length, at);
  const middle = Math.floor((sample.length - NEEDLE) / 2);
  return window
    .subarray(0, bytesRead)
    .includes(sample.subarray(middle, middle + NEEDLE));
}

/** Liest die fertige CD zurück und sagt in Sätzen, was dabei herauskam. */
export async function checkSound(check: SoundCheck): Promise<string[]> {
  let toc;
  try {
    toc = await readToc(check);
  } catch (error) {
    check.signal.throwIfAborted();
    console.error('Prüfen:', error);
    return [COULD_NOT];
  }
  const found = audioTracks(toc);
  const notes: string[] = [];
  if (found.length !== check.sectors.length) {
    return [
      `Auf der CD liegen ${String(found.length)} statt ${String(check.sectors.length)} Titel. Brenn sie besser noch einmal.`,
    ];
  }
  const slack = check.hasPauses ? PAUSE + SLACK : SLACK;
  if (
    found.some(
      (track, index) =>
        Math.abs(track.sectors - (check.sectors[index] ?? 0)) > slack,
    )
  ) {
    notes.push('Die Längen der Titel stimmen nicht. Brenn sie noch einmal.');
  }

  const source = await fs.promises.open(check.pcm, 'r');
  const file = path.join(check.work, 'probe.pcm');
  let start = 0;
  let wrong = 0;
  try {
    for (const [index, track] of found.entries()) {
      const length = check.sectors[index] ?? 0;
      const middle = Math.floor(length / 2);
      await check.burner.run({
        do: 'rip',
        drive: check.drive,
        start: track.start + middle,
        sectors: SAMPLE,
        file,
        careful: false,
      });
      const sample = await fs.promises.readFile(file);
      if (!(await isSame(source, sample, start + middle))) wrong += 1;
      start += length;
    }
  } catch (error) {
    check.signal.throwIfAborted();
    console.error('Prüfen:', error);
    notes.push('Der Ton ließ sich nicht vollständig zurücklesen.');
  } finally {
    await source.close();
  }
  if (wrong > 0) {
    notes.push(
      wrong === 1
        ? 'Bei einem Titel weicht der Ton ab. Brenn die CD noch einmal.'
        : `Bei ${String(wrong)} Titeln weicht der Ton ab. Brenn die CD noch einmal.`,
    );
  }

  const text = readCdText(toc.text);
  const isNamed = check.titles.every(
    (title, index) =>
      (text.tracks[index]?.title ?? '') === toLatin(title).trim(),
  );
  if (!isNamed) {
    notes.push(
      text.tracks.some((track) => track.title)
        ? 'Die Titelnamen auf der CD stimmen nicht ganz.'
        : 'Auf der CD stehen keine Titelnamen (CD-Text).',
    );
  }
  return notes.length > 0
    ? notes
    : ['Geprüft: Titel, Längen, Ton und Namen stimmen.'];
}
