import { containsPhrase } from './phrases.js';

/**
 * Stand der Klangmessung. Höher zählen, wenn sich die Messung ändert: Dann misst
 * Sonora jeden Titel im Hintergrund neu, und Wünsche vertrauen alten Werten nicht mehr.
 */
export const ANALYSIS_VERSION = 2;

/** Was ein Wunsch vom Klang verlangt, je von 0 bis 1; `null` heißt egal. */
export interface SoundTargets {
  energy?: number | null | undefined;
  danceability?: number | null | undefined;
  valence?: number | null | undefined;
  acousticness?: number | null | undefined;
}
export type SoundValues = SoundTargets;

/** Stimmung lässt sich am unsichersten messen und zählt deshalb am wenigsten. */
const WEIGHTS = {
  energy: 1.5,
  acousticness: 1.5,
  danceability: 1,
  valence: 0.6,
} as const;
const KEYS = ['energy', 'acousticness', 'danceability', 'valence'] as const;
/** So weit daneben zählt ein Wert gar nicht mehr. */
const TOO_FAR = 0.65;
/** So weit daneben passt der Titel nicht, egal was sonst für ihn spricht. */
const CLASH: Readonly<Partial<Record<(typeof KEYS)[number], number>>> = {
  energy: 0.45,
  acousticness: 0.45,
  danceability: 0.6,
};

const LOUD_GENRES = [
  'metal',
  'deathcore',
  'grindcore',
  'hardcore',
  'hardstyle',
  'hard rock',
  'heavy',
  'thrash',
  'djent',
  'screamo',
  'punk',
  'industrial',
  'rapcore',
  'techno',
  'trance',
  'dubstep',
  'drum and bass',
  'drum n bass',
  'edm',
] as const;

/** Musik, die niemand zum Kochen, Lernen oder Einschlafen meint. */
export function isLoudGenre(genre: string): boolean {
  return containsPhrase(genre, LOUD_GENRES);
}

/** Verlangt der Wunsch leise oder handgemachte Musik? */
export function wantsCalm(targets: SoundTargets): boolean {
  return (
    (targets.energy ?? 0.5) <= 0.25 || (targets.acousticness ?? 0.5) >= 0.75
  );
}

/** Abstand zum Ziel. „Ruhig“ darf auch noch ruhiger sein, „laut“ lauter. */
function missBy(target: number, value: number): number {
  if (target <= 0.25) return Math.max(0, value - target);
  if (target >= 0.75) return Math.max(0, target - value);
  return Math.abs(value - target);
}

/**
 * Wie gut gemessener Klang zum Wunsch passt: 1 ist perfekt. `clashes` heißt,
 * dass ein wichtiger Wert weit daneben liegt. `null`, wenn nichts verlangt oder
 * nichts gemessen ist.
 */
export function fitSound(
  targets: SoundTargets,
  values: SoundValues,
): { fit: number; clashes: boolean } | null {
  let sum = 0;
  let weights = 0;
  let clashes = false;
  for (const key of KEYS) {
    const target = targets[key];
    const value = values[key];
    if (typeof target !== 'number' || typeof value !== 'number') continue;
    const miss = missBy(target, value);
    const limit = CLASH[key];
    if (limit !== undefined && miss > limit) clashes = true;
    sum += Math.max(0, 1 - miss / TOO_FAR) * WEIGHTS[key];
    weights += WEIGHTS[key];
  }
  return weights === 0 ? null : { fit: sum / weights, clashes };
}
