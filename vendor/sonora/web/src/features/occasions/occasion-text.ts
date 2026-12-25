import type { OccasionId, OccasionSummary } from '@sonora/core';

interface OccasionWords {
  one: string;
  many: string;
  /** Womit der Abend aufgefüllt wird. */
  filler: string;
}

const WORDS: Readonly<Record<OccasionId, OccasionWords>> = {
  weihnachten: {
    one: 'Weihnachtslied',
    many: 'Weihnachtslieder',
    filler: 'gemütliche Titel',
  },
  silvester: {
    one: 'Silvesterlied',
    many: 'Silvesterlieder',
    filler: 'Titel zum Tanzen',
  },
  geburtstag: {
    one: 'Geburtstagslied',
    many: 'Geburtstagslieder',
    filler: 'Titel zum Tanzen',
  },
  karneval: {
    one: 'Karnevalslied',
    many: 'Karnevalslieder',
    filler: 'Titel zum Tanzen',
  },
  valentinstag: {
    one: 'Liebeslied',
    many: 'Liebeslieder',
    filler: 'zärtliche Titel',
  },
  halloween: {
    one: 'Gruselhit',
    many: 'Gruselhits',
    filler: 'düstere Titel',
  },
};

export function occasionSongs(id: OccasionId): string {
  return WORDS[id].many;
}

/** „40 Weihnachtslieder und 80 gemütliche Titel.“ */
export function describeOccasionMix(occasion: OccasionSummary): string {
  const { id, trackCount, matchCount, description } = occasion;
  if (matchCount === undefined || trackCount === 0) return description;
  const { one, many, filler } = WORDS[id];
  const matches = `${String(matchCount)} ${matchCount === 1 ? one : many}`;
  const rest = trackCount - matchCount;
  if (rest <= 0) return `${matches}.`;
  const fillers = `${String(rest)} ${filler}`;
  return matchCount === 0 ? `${fillers}.` : `${matches} und ${fillers}.`;
}

/** Bis wann die Musik reicht, auf die Viertelstunde: „2:45 Uhr“. */
export function lastsUntil(durationMs: number, now: Date): string {
  const quarter = 15 * 60_000;
  const end = new Date(
    Math.round((now.getTime() + durationMs) / quarter) * quarter,
  );
  return `${String(end.getHours())}:${String(end.getMinutes()).padStart(2, '0')} Uhr`;
}
