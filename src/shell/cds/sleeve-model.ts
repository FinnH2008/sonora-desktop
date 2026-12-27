import type { DiscTrack, SleeveStyle } from '../../shared/disc.js';

export const STYLE_NAMES: Record<SleeveStyle, string> = {
  mosaic: 'Mosaik',
  rings: 'Ringe',
  cover: 'Ein Cover',
  strips: 'Streifen',
  type: 'Schrift',
  glow: 'Leuchten',
};

export interface Tile {
  column: number;
  row: number;
  span: number;
}

/** Anzahl der Kacheln je Raster und Zahl der doppelt großen darin. */
const MOSAICS = [
  { count: 1, grid: 1, big: 0 },
  { count: 4, grid: 2, big: 0 },
  { count: 6, grid: 3, big: 1 },
  { count: 9, grid: 3, big: 0 },
  { count: 10, grid: 4, big: 2 },
  { count: 13, grid: 4, big: 1 },
  { count: 16, grid: 4, big: 0 },
  { count: 19, grid: 5, big: 2 },
  { count: 22, grid: 5, big: 1 },
  { count: 25, grid: 5, big: 0 },
  { count: 36, grid: 6, big: 0 },
] as const;

/** Ein Mosaik ohne Lücken, für so viele Cover wie möglich. */
export function layOutMosaic(covers: number): { grid: number; tiles: Tile[] } {
  const { grid, big } =
    MOSAICS.findLast(({ count }) => count <= covers) ?? MOSAICS[0];
  const taken = new Set<string>();
  const tiles: Tile[] = [];
  const place = (column: number, row: number, span: number) => {
    for (let x = 0; x < span; x += 1) {
      for (let y = 0; y < span; y += 1) {
        taken.add(`${String(column + x)}:${String(row + y)}`);
      }
    }
    tiles.push({ column, row, span });
  };
  // Das häufigste Cover oben links, das zweite gegenüber.
  if (big > 0) place(0, 0, 2);
  if (big > 1) place(grid - 2, grid - 2, 2);
  for (let row = 0; row < grid; row += 1) {
    for (let column = 0; column < grid; column += 1) {
      if (!taken.has(`${String(column)}:${String(row)}`)) place(column, row, 1);
    }
  }
  return { grid, tiles };
}

/** Alle verschiedenen Cover, die häufigsten zuerst. */
export function rankCovers(tracks: readonly DiscTrack[]): string[] {
  const counts = new Map<string, number>();
  for (const { cover } of tracks) {
    if (cover) counts.set(cover, (counts.get(cover) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([, a], [, b]) => b - a)
    .map(([cover]) => cover);
}

/** Ungefähre Breite eines Wortes in der fetten Schrift, in Schriftgrößen. */
function wordWidth(word: string): number {
  let width = 0;
  for (const letter of word) {
    if (/[mwMW@%]/.test(letter)) width += 0.92;
    else if (/[iljtfrI1.,'!:-]/.test(letter)) width += 0.38;
    else width += /[A-ZÄÖÜ]/.test(letter) ? 0.72 : 0.62;
  }
  return width;
}

/** So groß darf eine Überschrift sein, damit auch lange Wörter passen. */
export function titleSize(
  title: string,
  widest: number,
  width: number,
): number {
  const longestWord = Math.max(...title.split(/\s+/).map(wordWidth), 0.5);
  const byWord = width / longestWord;
  const byLength = Math.sqrt((width * width * 0.62) / (title.length * 0.62));
  return Math.max(5, Math.min(widest, byWord, byLength));
}

export interface TrackColumns {
  columns: number;
  /** Schriftgröße in mm. */
  size: number;
  /** Mehr passt nicht auf die Rückseite. */
  shown: number;
}

export function layOutTracks(count: number): TrackColumns {
  if (count <= 12) return { columns: 1, size: 3.5, shown: count };
  if (count <= 16) return { columns: 1, size: 3, shown: count };
  if (count <= 32) return { columns: 2, size: 3, shown: count };
  if (count <= 40) return { columns: 2, size: 2.5, shown: count };
  if (count <= 72) return { columns: 3, size: 2.1, shown: count };
  return { columns: 3, size: 1.75, shown: Math.min(count, 90) };
}

export function formatLength(durationMs: number): string {
  const seconds = Math.round(durationMs / 1000);
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, '0')}`;
}

/** Schwarz oder Weiß, je nachdem, was man auf der Farbe besser liest. */
export function inkOn(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const [red, green, blue] = [value >> 16, (value >> 8) & 255, value & 255].map(
    (part) => (part / 255) ** 2.2,
  );
  const light =
    0.2126 * (red ?? 0) + 0.7152 * (green ?? 0) + 0.0722 * (blue ?? 0);
  return light > 0.32 ? '#111113' : '#ffffff';
}
