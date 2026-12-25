import type { Occasion } from './occasions.js';
import { shuffleBySeed, spreadOut, uniqueSongs } from './track-mix.js';

/** So viele Titel reichen für einen ganzen Abend. */
export const OCCASION_TRACKS = 120;
/** Auf ein Weihnachtslied kommen höchstens so viele andere Titel. */
const FILLERS_PER_MATCH = 5;
/** So viele Mischungen lang kommen erst die Titel dran, die noch fehlten. */
const ROUNDS_WITH_MEMORY = 8;
/** Passt nur zur Not und bringt deshalb einen Rang weniger. */
const GOOD_FIT = 2;

export interface OccasionCandidate {
  id: string;
  title: string;
  artistId: string | null;
  /** Nur beim Auffüllen: 3 passt am besten, 1 zur Not. */
  fit?: number;
}

export interface OccasionMixOptions {
  /** Tag als `2026-12-24`; jeden Tag kommt eine neue Mischung. */
  day: string;
  /** Die wievielte Mischung des Tages. */
  mix: number;
}

/**
 * Wählt `limit` Titel: von vielen Künstlern je einen, bevor einer zweimal
 * drankommt, und zuerst die, die in den letzten Mischungen noch fehlten.
 */
function pickFresh<T extends OccasionCandidate>(
  rows: readonly T[],
  limit: number,
  { day, mix }: OccasionMixOptions,
): T[] {
  if (rows.length <= limit) return [...rows];
  const timesPlayed = new Map<string, number>();
  let picked: T[] = [];
  for (let round = mix - (mix % ROUNDS_WITH_MEMORY); round <= mix; round += 1) {
    const turns = new Map<string | null, number>();
    picked = shuffleBySeed(rows, `${day}:${String(round)}`)
      .map((row) => ({ row, played: timesPlayed.get(row.id) ?? 0 }))
      .sort((a, b) => a.played - b.played)
      .map(({ row, played }) => {
        const turn = turns.get(row.artistId) ?? 0;
        turns.set(row.artistId, turn + 1);
        const isWeak = (row.fit ?? GOOD_FIT) < GOOD_FIT;
        return { row, rank: played * 2 + turn + (isWeak ? 1 : 0) };
      })
      .sort((a, b) => a.rank - b.rank)
      .slice(0, limit)
      .map(({ row }) => row);
    for (const { id } of picked) {
      timesPlayed.set(id, (timesPlayed.get(id) ?? 0) + 1);
    }
  }
  return picked;
}

const byArtist = (row: OccasionCandidate) => row.artistId;

/** Verteilt `extras` gleichmäßig zwischen `songs`; ein Lied vom Fest beginnt. */
function weave<T>(songs: readonly T[], extras: readonly T[]): T[] {
  const place = (list: readonly T[], offset: number) =>
    list.map((row, index) => ({ row, at: (index + offset) / list.length }));
  return [...place(songs, 0), ...place(extras, 0.5)]
    .sort((x, y) => x.at - y.at)
    .map(({ row }) => row);
}

function chooseSongs<T extends OccasionCandidate>(
  occasion: Occasion,
  matches: readonly T[],
  fillers: readonly T[],
) {
  const taken = new Set<string>();
  const songs = uniqueSongs(matches, (row) => row, taken);
  const matchCount = Math.min(songs.length, OCCASION_TRACKS);
  const missing = OCCASION_TRACKS - matchCount;
  const rest = missing > 0 ? uniqueSongs(fillers, (row) => row, taken) : [];
  const fillerCount = Math.min(
    missing,
    rest.length,
    occasion.isParty ? missing : matchCount * FILLERS_PER_MATCH,
  );
  return { songs, matchCount, rest, fillerCount };
}

/** Wie lang die Playlist wird, ohne sie zu mischen. */
export function countOccasion(
  occasion: Occasion,
  matches: readonly OccasionCandidate[],
  fillers: readonly OccasionCandidate[],
): { trackCount: number; matchCount: number } {
  const { matchCount, fillerCount } = chooseSongs(occasion, matches, fillers);
  return { trackCount: matchCount + fillerCount, matchCount };
}

/**
 * Musik für ein Fest: alles, was davon handelt, und dazu so viel Passendes,
 * dass es für einen Abend reicht. Dasselbe Lied kommt nur einmal vor.
 */
export function mixOccasion<T extends OccasionCandidate>(
  occasion: Occasion,
  matches: readonly T[],
  fillers: readonly T[],
  options: OccasionMixOptions,
): { tracks: T[]; matchCount: number } {
  const { songs, matchCount, rest, fillerCount } = chooseSongs(
    occasion,
    matches,
    fillers,
  );
  const seed = `${options.day}:${String(options.mix)}`;
  const arrange = (rows: readonly T[], count: number) =>
    spreadOut(shuffleBySeed(pickFresh(rows, count, options), seed), byArtist);
  return {
    tracks: weave(arrange(songs, matchCount), arrange(rest, fillerCount)),
    matchCount,
  };
}
