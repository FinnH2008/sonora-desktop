import { computeTitleHash } from '../../design-system/components.js';

/** Einbandstoffe: gedeckt wie in einer alten Bibliothek, keine Bonbonfarben. */
const CLOTHS = [
  { base: '#1f5a43', foil: '#f0dca8' },
  { base: '#6b2a30', foil: '#f2d9b4' },
  { base: '#27405f', foil: '#e6dcbe' },
  { base: '#8a5a22', foil: '#fff0cf' },
  { base: '#3d3a52', foil: '#dfd3ee' },
  { base: '#2f5d62', foil: '#f0e3c0' },
  { base: '#54402f', foil: '#eed9b8' },
  { base: '#74405a', foil: '#f7dfe0' },
  { base: '#4a5a2c', foil: '#f0e6b6' },
  { base: '#d8cdb4', foil: '#3b2f22' },
] as const;

export interface Cloth {
  base: string;
  foil: string;
}

/** Immer derselbe Einband für dasselbe Buch. */
export function clothFor(title: string): Cloth {
  return CLOTHS[computeTitleHash(title) % CLOTHS.length] ?? CLOTHS[0];
}

export interface SpineShape extends Cloth {
  widthPx: number;
  heightPx: number;
  /** Bänder am Rücken: keine, eins oben und unten, zwei. */
  bands: 0 | 1 | 2;
}

/** Dicke Bücher dauern lange: Die Breite folgt der Länge. */
export function spineFor(book: {
  title: string;
  durationSec: number;
}): SpineShape {
  const hash = computeTitleHash(`${book.title}·`);
  const hours = book.durationSec / 3600;
  return {
    ...clothFor(book.title),
    widthPx: Math.round(34 + Math.min(1, Math.sqrt(hours / 40)) * 34),
    heightPx: 172 + (hash % 5) * 9,
    bands: (hash % 3) as 0 | 1 | 2,
  };
}
