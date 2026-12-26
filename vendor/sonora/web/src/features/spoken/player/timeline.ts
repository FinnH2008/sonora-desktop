import type { AudiobookPart, SpokenChapter } from '@sonora/core';
import type { SleepTimer } from './spoken-player.js';

const MINUTE = 60_000;

/** Letzter Eintrag, der an dieser Stelle schon begonnen hat; sonst der erste. */
function indexAt(
  entries: readonly { startSec: number }[],
  sec: number,
): number {
  let low = 0;
  let high = entries.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if ((entries[middle]?.startSec ?? 0) <= sec) low = middle;
    else high = middle - 1;
  }
  return Math.max(0, low);
}

export const partAt = (parts: readonly AudiobookPart[], sec: number): number =>
  indexAt(parts, sec);

export interface ChapterSpan extends SpokenChapter {
  index: number;
  endSec: number;
}

/** Das Kapitel an dieser Stelle; `null`, wenn es keine gibt. */
export function chapterAt(
  chapters: readonly SpokenChapter[],
  sec: number,
  durationSec: number,
): ChapterSpan | null {
  // Ein Rundungsfehler beim Anspringen soll nicht das vorige Kapitel zeigen.
  const index = indexAt(chapters, sec + 0.05);
  const chapter = chapters[index];
  return chapter
    ? {
        ...chapter,
        index,
        endSec: chapters[index + 1]?.startSec ?? durationSec,
      }
    : null;
}

/** Nach einer Pause ein Stück zurück, damit der Faden wieder da ist. */
export function rewindAfterPause(pausedMs: number): number {
  if (pausedMs < MINUTE) return 0;
  if (pausedMs < 60 * MINUTE) return 5;
  return 15;
}

/** Abspann und Verlagsangaben hört kaum jemand zu Ende. */
export function isAsGoodAsFinished(sec: number, durationSec: number): boolean {
  if (durationSec <= 0) return false;
  return durationSec - sec <= Math.min(30, durationSec * 0.02);
}

const MIN_LIGHT = 0.3;

/** Mit laufendem Schlaf-Timer wird es im Raum langsam dunkler. */
export function lampLight(sleep: SleepTimer | null, now: number): number {
  if (sleep?.kind !== 'time') return sleep ? 0.6 : 1;
  const left = (sleep.until - now) / (sleep.until - sleep.startedAt);
  return MIN_LIGHT + (0.85 - MIN_LIGHT) * Math.min(1, Math.max(0, left));
}
