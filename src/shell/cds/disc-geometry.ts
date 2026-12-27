import type { DiscFormat, DiscTrack } from '../../shared/disc.js';
import { trackSize } from '../../shared/disc.js';

/** Maße einer echten CD in Millimetern, vom Mittelpunkt aus. */
export const HOLE = 7.5;
export const HUB = 22;
export const DATA_START = 25;
export const DATA_END = 58;
export const EDGE = 60;

export interface Ring {
  from: number;
  to: number;
  color: string;
}

/**
 * Eine CD wird von innen nach außen beschrieben, mit überall gleich dichter
 * Spur. Außen passt deshalb auf jeden Millimeter mehr als innen.
 */
export function radiusAt(share: number): number {
  const inner = DATA_START ** 2;
  return Math.sqrt(
    inner + (DATA_END ** 2 - inner) * Math.max(0, Math.min(1, share)),
  );
}

export function shareAt(radius: number): number {
  const inner = DATA_START ** 2;
  return (radius ** 2 - inner) / (DATA_END ** 2 - inner);
}

/** Welcher Titel wo auf der CD liegt. */
export function layOutRings(
  tracks: readonly DiscTrack[],
  format: DiscFormat,
  capacity: number,
  colorOf: (track: DiscTrack) => string,
): Ring[] {
  let used = 0;
  return tracks.map((track) => {
    const from = radiusAt(used / capacity);
    used += trackSize(track, format);
    return { from, to: radiusAt(used / capacity), color: colorOf(track) };
  });
}

/** Der Ring unter dem Zeiger, sonst -1. */
export function ringAt(rings: readonly Ring[], radius: number): number {
  return rings.findIndex(({ from, to }) => radius >= from && radius < to);
}
