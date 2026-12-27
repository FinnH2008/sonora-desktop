import type { Disc } from '../../shared/disc.js';

/** Alles in Millimetern, wie die Hüllen selbst. */
const CASE_WIDTH = 142;
const SPINE = 10.4;
const SPINE_STEP = SPINE + 0.6;
/** So viel Platz macht das Regal links und rechts der Hülle in der Mitte. */
const ROOM = CASE_WIDTH / 2 + 20;
const FRONT_ANGLE = 15;

export interface CasePose {
  x: number;
  z: number;
  /** 90 Grad: nur der Rücken ist zu sehen. */
  turn: number;
}

/** Wo eine Hülle steht, `offset` Plätze neben der ausgewählten. */
export function casePose(offset: number): CasePose {
  const away = Math.min(1, Math.abs(offset));
  const eased = away * away * (3 - 2 * away);
  const side = Math.sign(offset);
  return {
    x: side * (eased * ROOM + Math.max(0, Math.abs(offset) - 1) * SPINE_STEP),
    z: 34 * (1 - eased) - (CASE_WIDTH / 2) * eased,
    turn: FRONT_ANGLE + (90 - FRONT_ANGLE) * eased,
  };
}

/** So viele Hüllen passen neben die mittlere, plus ein paar hinter den Rand. */
export function visibleBeside(width: number, unit: number): number {
  return Math.ceil(Math.max(0, width / 2 / unit - ROOM) / SPINE_STEP) + 8;
}

export function clampPlace(index: number, count: number): number {
  return Math.max(0, Math.min(count - 1, index));
}

/** Suche über Titel, Untertitel und alles, was auf den CDs ist. */
export function findDiscs(discs: readonly Disc[], query: string): Disc[] {
  const words = query.toLocaleLowerCase('de').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...discs];
  return discs.filter((disc) => {
    const text = [
      disc.title,
      disc.subtitle,
      ...disc.tracks.flatMap(({ title, artist }) => [title, artist]),
    ]
      .join(' ')
      .toLocaleLowerCase('de');
    return words.every((word) => text.includes(word));
  });
}
