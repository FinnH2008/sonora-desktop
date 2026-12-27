import { useEffect, useMemo, useState } from 'react';
import {
  type ExtractedCoverPalette,
  extractPaletteFromImageUrl,
  getFallbackCoverPalette,
} from '../../../vendor/sonora/web/src/features/player/cover-colors.js';
import type { DiscPlan, DiscTrack } from '../../shared/disc.js';
import { rankCovers } from './sleeve-model.js';

const palettes = new Map<string, ExtractedCoverPalette>();
const loading = new Map<string, Promise<void>>();

/** Für die Farben reicht das kleine Bild. */
function small(cover: string): string {
  return cover.replace(/size=(?:512|original)/, 'size=128');
}

function load(cover: string): Promise<void> {
  const known = loading.get(cover);
  if (known) return known;
  const work = extractPaletteFromImageUrl(small(cover), cover).then(
    (palette) => {
      palettes.set(cover, palette);
    },
  );
  loading.set(cover, work);
  return work;
}

/** Die Farben mehrerer Cover; solange sie laden, ruhige Ersatztöne. */
function usePalettes(covers: readonly string[]): number {
  const [version, setVersion] = useState(0);
  const key = covers.join('|');
  useEffect(() => {
    const missing = key.split('|').filter((url) => url && !palettes.has(url));
    if (missing.length === 0) return;
    let isGone = false;
    void Promise.allSettled(missing.map(load)).then(() => {
      if (!isGone) setVersion((value) => value + 1);
    });
    return () => {
      isGone = true;
    };
  }, [key]);
  return version;
}

/** Auf der dunklen Scheibe braucht jede Farbe etwas Leuchtkraft. */
function brighten(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  const parts = [value >> 16, (value >> 8) & 255, value & 255];
  const strongest = Math.max(...parts, 1);
  const lift = Math.max(1, 205 / strongest);
  return `#${parts
    .map((part) =>
      Math.min(255, Math.round(part * lift + (lift - 1) * 9))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

export interface DiscArt {
  covers: string[];
  /** Die Grundfarben der Hülle, die kräftigste zuerst. */
  colors: string[];
  washes: string[];
  colorOf: (track: DiscTrack) => string;
}

export function useDiscArt(plan: Pick<DiscPlan, 'title' | 'tracks'>): DiscArt {
  const { title, tracks } = plan;
  const covers = useMemo(() => rankCovers(tracks), [tracks]);
  const version = usePalettes(covers);
  return useMemo(() => {
    const paletteOf = (cover: string | null, seed: string) =>
      (cover ? palettes.get(cover) : undefined) ??
      getFallbackCoverPalette(cover ?? seed);
    const own = (covers.length > 0 ? covers : [null])
      .slice(0, 6)
      .map((cover) => paletteOf(cover, title));
    return {
      covers,
      colors: own.map(({ accentHex }) => accentHex),
      washes: own.flatMap(({ mesh1Hex, mesh2Hex }) => [mesh1Hex, mesh2Hex]),
      colorOf: ({ cover, album, title: name }) =>
        brighten(paletteOf(cover, album || name).accentHex),
    };
    // `version` zählt hoch, sobald neue Farben da sind.
  }, [covers, title, version]);
}
