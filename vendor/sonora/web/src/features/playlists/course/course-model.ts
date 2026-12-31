import type { MusicalKey, Track, TrackAudioFeatures } from '@sonora/core';
import {
  computeHarmonicTransitionCost,
  toCamelotPosition,
} from '../harmonic-sort.js';

export type CourseMeasure = 'tempo' | 'energy' | 'mood';

/** Ein Titel im Verlauf der Playlist. */
export interface CourseStop {
  track: Track;
  startMs: number;
  /** Geschätzt, solange die echte Länge noch fehlt. */
  lengthMs: number;
  bpm: number | null;
  energy: number | null;
  mood: number | null;
  keyName: string | null;
}

export interface Course {
  stops: CourseStop[];
  totalMs: number;
  /** So viele Titel hat Sonora schon angehört. */
  analyzedCount: number;
}

export type FeatureMap = Readonly<
  Record<string, TrackAudioFeatures | undefined>
>;

const TYPICAL_LENGTH_MS = 210_000;

const KEY_NAMES: Readonly<Record<MusicalKey, string>> = {
  C: 'C',
  'C#': 'Cis',
  D: 'D',
  'D#': 'Es',
  E: 'E',
  F: 'F',
  'F#': 'Fis',
  G: 'G',
  'G#': 'As',
  A: 'A',
  'A#': 'B',
  B: 'H',
};

export function buildCourse(
  tracks: readonly Track[],
  features: FeatureMap,
): Course {
  let startMs = 0;
  let analyzedCount = 0;
  const stops = tracks.map((track): CourseStop => {
    const known = features[track.id];
    const found = known?.status === 'completed' ? known : null;
    if (found) analyzedCount += 1;
    const lengthMs =
      track.durationMs > 1000 ? track.durationMs : TYPICAL_LENGTH_MS;
    const stop = {
      track,
      startMs,
      lengthMs,
      bpm: found?.bpm && found.bpm > 0 ? Math.round(found.bpm) : null,
      energy: found?.energy ?? null,
      mood: found?.valence ?? null,
      keyName:
        found?.musicalKey && found.musicalScale
          ? `${KEY_NAMES[found.musicalKey]}-${found.musicalScale === 'minor' ? 'Moll' : 'Dur'}`
          : null,
    };
    startMs += lengthMs;
    return stop;
  });
  return { stops, totalMs: startMs, analyzedCount };
}

export function measureOf(
  stop: CourseStop,
  measure: CourseMeasure,
): number | null {
  if (measure === 'tempo') return stop.bpm;
  return measure === 'energy' ? stop.energy : stop.mood;
}

/** Schmaler wird der Ausschnitt nie, sonst wirken kleine Unterschiede riesig. */
const MIN_SPAN: Readonly<Record<CourseMeasure, number>> = {
  tempo: 50,
  energy: 0.4,
  mood: 0.4,
};

export interface Skyline {
  /** Höhe jedes Titels von 0 bis 1; `null` ohne Messwert. */
  heights: (number | null)[];
  low: number;
  high: number;
}

export function buildSkyline(
  stops: readonly CourseStop[],
  measure: CourseMeasure,
): Skyline | null {
  const values = stops.map((stop) => measureOf(stop, measure));
  const known = values.filter((value) => value !== null);
  if (known.length < 2) return null;
  const min = Math.min(...known);
  const max = Math.max(...known);
  const spare = Math.max(0, MIN_SPAN[measure] - (max - min)) / 2;
  const low = min - spare;
  const span = max + spare - low;
  return {
    heights: values.map((value) =>
      value === null ? null : (value - low) / span,
    ),
    low,
    high: low + span,
  };
}

/** Füllt Lücken aus den Nachbarn und glättet, je länger die Liste ist. */
export function trendOf(heights: readonly (number | null)[]): number[] {
  const reach = Math.max(0, Math.round(heights.length / 14) - 1);
  let last = heights.find((height) => height !== null) ?? 0;
  const filled = heights.map((height) => (last = height ?? last));
  return filled.map((_, index) => {
    let sum = 0;
    let weights = 0;
    for (let step = -reach * 2; step <= reach * 2; step += 1) {
      const value = filled[index + step];
      if (value === undefined) continue;
      const weight = Math.exp(-(step * step) / (2 * Math.max(1, reach) ** 2));
      sum += value * weight;
      weights += weight;
    }
    return sum / weights;
  });
}

/** Weiche Linie durch die Punkte, x und y in Prozent der Fläche. */
export function linePath(points: readonly { x: number; y: number }[]): string {
  return points
    .map(({ x, y }, index) => {
      const before = points[index - 1];
      const here = `${x.toFixed(2)} ${y.toFixed(2)}`;
      if (!before) return `M${here}`;
      const middle = ((before.x + x) / 2).toFixed(2);
      return `C${middle} ${before.y.toFixed(2)} ${middle} ${y.toFixed(2)} ${here}`;
    })
    .join(' ');
}

const RAMP = [
  [0, 92, 52, 104],
  [0.45, 214, 66, 72],
  [0.75, 255, 122, 61],
  [1, 255, 205, 122],
] as const;

/** Glut: dunkles Violett unten, helles Gold oben. */
export function emberColor(height: number): string {
  const at = Math.min(1, Math.max(0, height));
  const next = RAMP.find(([stop]) => stop >= at) ?? RAMP[3];
  const before = RAMP[Math.max(0, RAMP.indexOf(next) - 1)] ?? RAMP[0];
  const share =
    next[0] === before[0] ? 0 : (at - before[0]) / (next[0] - before[0]);
  const mix = (from: number, to: number) =>
    String(Math.round(from + (to - from) * share));
  return `rgb(${mix(before[1], next[1])} ${mix(before[2], next[2])} ${mix(before[3], next[3])})`;
}

/** Runde Tempowerte für die Hilfslinien. */
export function tempoLines({ low, high }: Skyline): number[] {
  const step = [10, 20, 40, 80].find((size) => (high - low) / size <= 4) ?? 100;
  const lines: number[] = [];
  for (let bpm = Math.ceil(low / step) * step; bpm <= high; bpm += step) {
    if (bpm > 0) lines.push(bpm);
  }
  return lines;
}

export function clockTime(date: Date): string {
  return date.toLocaleTimeString('de-DE', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

const CLOCK_STEPS_MIN = [5, 10, 15, 30, 60, 120, 240, 480, 960];

/** Glatte Uhrzeiten unter dem Verlauf, höchstens vier und nie am Rand. */
export function clockTicks(
  start: Date,
  totalMs: number,
): { at: number; label: string }[] {
  const step =
    (CLOCK_STEPS_MIN.find((min) => totalMs / (min * 60_000) <= 4.5) ?? 1440) *
    60_000;
  // Auf die Ortszeit runden: Zeitzonen liegen nicht immer auf vollen Stunden.
  const offset = start.getTimezoneOffset() * 60_000;
  const startMs = start.getTime();
  const ticks: { at: number; label: string }[] = [];
  let tick = Math.ceil((startMs - offset) / step) * step + offset;
  for (; tick < startMs + totalMs; tick += step) {
    const at = (tick - startMs) / totalMs;
    if (at > 0.18 && at < 0.77)
      ticks.push({ at, label: clockTime(new Date(tick)) });
  }
  return ticks;
}

/** Die auffälligsten Titel je Abschnitt: Ihre Cover stehen auf den Dächern. */
export function pickRoofs(
  course: Course,
  heights: readonly (number | null)[],
  count: number,
): number[] {
  const { stops, totalMs } = course;
  const albums = new Set<string>();
  const picked: number[] = [];
  for (let part = 0; part < count; part += 1) {
    let best: number | null = null;
    stops.forEach(({ track, startMs, lengthMs }, index) => {
      const middle = (startMs + lengthMs / 2) / totalMs;
      // Zwischen zwei Covern bleibt ein Viertel des Abschnitts frei.
      const place = middle * count - part;
      if (place < 0.125 || place > 0.875) return;
      if (!track.coverArtPath || albums.has(track.albumId ?? track.id)) return;
      if (best === null || (heights[index] ?? 0) > (heights[best] ?? 0)) {
        best = index;
      }
    });
    const track = best === null ? undefined : stops[best]?.track;
    if (best === null || !track) continue;
    albums.add(track.albumId ?? track.id);
    picked.push(best);
  }
  return picked;
}

/** Der Titel, der an dieser Stelle (0 bis 1) läuft. */
export function stopAt(course: Course, ratio: number): number {
  const at = ratio * course.totalMs;
  const index = course.stops.findIndex(
    ({ startMs, lengthMs }) => at < startMs + lengthMs,
  );
  return index < 0 ? course.stops.length - 1 : index;
}

const average = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

export function averageOf(
  stops: readonly CourseStop[],
  measure: CourseMeasure,
): number {
  return average(
    stops
      .map((stop) => measureOf(stop, measure))
      .filter((value) => value !== null),
  );
}

/** Sagt in einem Satz, wohin die Playlist führt. */
export function describeTempo(stops: readonly CourseStop[]): string {
  const known = stops.filter((stop) => stop.bpm !== null);
  const values = known.map((stop) => stop.bpm ?? 0);
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (known.length < 2) return '';
  if (max - min < 10) {
    return `Bleibt gleichmäßig zwischen ${String(min)} und ${String(max)} BPM.`;
  }
  const range = `${String(min)} bis ${String(max)} BPM.`;
  if (known.length < 6) return `Von ${range}`;
  const third = Math.floor(values.length / 3);
  const parts = [
    values.slice(0, third),
    values.slice(third, -third),
    values.slice(-third),
  ];
  const [start = 0, middle = 0, end = 0] = parts.map(average);
  // Springt das Tempo innerhalb der Drittel stark, zählt nur ein großer Sprung.
  const restless = average(
    parts.map((part) => {
      const mean = average(part);
      return average(part.map((value) => Math.abs(value - mean)));
    }),
  );
  const clear = Math.max(6, (max - min) * 0.14, restless * 0.8);
  if (middle - start > clear && middle - end > clear) {
    return `Steigert sich zur Mitte und klingt ruhig aus, ${range}`;
  }
  if (start - middle > clear && end - middle > clear) {
    return `Wird in der Mitte ruhiger und dann wieder schneller, ${range}`;
  }
  if (end - start > clear) return `Wird nach und nach schneller, ${range}`;
  if (start - end > clear) return `Kommt nach und nach zur Ruhe, ${range}`;
  return `Wechselt durchgehend das Tempo, ${range}`;
}

export interface Transition {
  from: number;
  to: number;
  isSmooth: boolean;
}

/** Bis hierhin klingt ein Übergang wie gemischt. */
const SMOOTH_COST = 1;

/** Übergänge zwischen Titeln, von denen beide schon analysiert sind. */
export function findTransitions(
  tracks: readonly Track[],
  features: FeatureMap,
): Transition[] {
  return tracks.slice(1).flatMap((track, index) => {
    const before = features[tracks[index]?.id ?? ''];
    const after = features[track.id];
    if (before?.status !== 'completed' || after?.status !== 'completed') {
      return [];
    }
    return [
      {
        from: index,
        to: index + 1,
        isSmooth: computeHarmonicTransitionCost(before, after) <= SMOOTH_COST,
      },
    ];
  });
}

/** Platz einer Tonart auf dem Quintenzirkel; Moll liegt innen. */
export function keySpot(
  features: TrackAudioFeatures | undefined,
): { x: number; y: number } | null {
  const key = toCamelotPosition(features?.musicalKey, features?.musicalScale);
  if (!key) return null;
  const angle = (key.hour / 12) * Math.PI * 2 - Math.PI / 2;
  const radius = key.letter === 'A' ? 29 : 43;
  return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
}

export interface CourseFilter {
  kind: 'decade' | 'artist';
  key: string;
  label: string;
}

export interface CourseGroup extends CourseFilter {
  /** Passt auch unter einen schmalen Stapel, z. B. „10er“. */
  shortLabel: string;
  tracks: Track[];
}

const decadeOf = (year: number) => Math.floor(year / 10) * 10;

function decadeLabel(decade: number): string {
  return decade >= 2000 || decade < 1920
    ? `${String(decade)}er`
    : `${String(decade % 100)}er`;
}

export function groupDecades(
  tracks: readonly Track[],
  years: Readonly<Record<string, number>>,
): CourseGroup[] {
  const decades = new Map<number, Track[]>();
  for (const track of tracks) {
    const year = years[track.id];
    if (!year) continue;
    const decade = decadeOf(year);
    decades.set(decade, [...(decades.get(decade) ?? []), track]);
  }
  return [...decades]
    .sort(([a], [b]) => a - b)
    .map(([decade, group]) => ({
      kind: 'decade',
      key: String(decade),
      label: decadeLabel(decade),
      shortLabel: `${String(decade % 100).padStart(2, '0')}er`,
      tracks: group,
    }));
}

export function groupArtists(tracks: readonly Track[]): CourseGroup[] {
  const artists = new Map<string, Track[]>();
  for (const track of tracks) {
    const key = track.primaryArtistId;
    if (key) artists.set(key, [...(artists.get(key) ?? []), track]);
  }
  return [...artists]
    .sort(([, a], [, b]) => b.length - a.length)
    .map(([key, group]) => {
      const label = group[0]?.artistName ?? 'Unbekannter Künstler';
      return { kind: 'artist', key, label, shortLabel: label, tracks: group };
    });
}
