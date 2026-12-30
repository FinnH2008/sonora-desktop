import { createHash } from 'node:crypto';
import { z } from 'zod';
import { SECTORS_PER_SECOND } from '../../shared/disc.js';

/** Was der Helfer vom Inhaltsverzeichnis meldet. */
export const TocSchema = z.object({
  drive: z.string(),
  tracks: z.array(
    z.object({
      number: z.number().int(),
      start: z.number().int().nonnegative(),
      audio: z.boolean(),
    }),
  ),
  leadOut: z.number().int().positive(),
  text: z.string(),
});
export type Toc = z.infer<typeof TocSchema>;

export interface AudioTrack {
  number: number;
  start: number;
  sectors: number;
}

/** Zwischen Ton und Daten einer gemischten CD liegt so viel Leerlauf. */
const SESSION_GAP = 11_400;
/** MusicBrainz zählt ab dem Anfang der Scheibe, Windows ab dem ersten Titel. */
const OFFSET = 150;

/** Die Tonspuren samt Länge; Datenspuren bleiben außen vor. */
export function audioTracks({ tracks, leadOut }: Toc): AudioTrack[] {
  return tracks.flatMap((track, index) => {
    if (!track.audio) return [];
    const next = tracks[index + 1];
    const end = !next
      ? leadOut
      : next.audio
        ? next.start
        : next.start - SESSION_GAP;
    return [
      { number: track.number, start: track.start, sectors: end - track.start },
    ];
  });
}

export function secondsOf({ sectors }: AudioTrack): number {
  return Math.round(sectors / SECTORS_PER_SECOND);
}

/** Die Zahlen, aus denen MusicBrainz die Scheibe wiedererkennt. */
function layout(tracks: readonly AudioTrack[]) {
  const first = tracks[0]?.number ?? 1;
  const last = tracks.at(-1);
  const end = last ? last.start + last.sectors : 0;
  return {
    first,
    last: last?.number ?? first,
    leadOut: end + OFFSET,
    offsets: tracks.map(({ start }) => start + OFFSET),
  };
}

/** Die Kennung der Scheibe nach der Regel von MusicBrainz. */
export function discId(tracks: readonly AudioTrack[]): string {
  const { first, last, leadOut, offsets } = layout(tracks);
  const hex = (value: number, width: number) =>
    value.toString(16).toUpperCase().padStart(width, '0');
  let text = hex(first, 2) + hex(last, 2) + hex(leadOut, 8);
  for (let number = 1; number <= 99; number += 1) {
    const offset =
      number >= first && number <= last ? (offsets[number - first] ?? 0) : 0;
    text += hex(offset, 8);
  }
  return createHash('sha1')
    .update(text)
    .digest('base64')
    .replaceAll('+', '.')
    .replaceAll('/', '_')
    .replaceAll('=', '-');
}

/** Für die unscharfe Suche, falls die Kennung noch niemand eingetragen hat. */
export function tocQuery(tracks: readonly AudioTrack[]): string {
  const { first, last, leadOut, offsets } = layout(tracks);
  return [first, last, leadOut, ...offsets].join('+');
}

export interface CdText {
  title: string;
  artist: string;
  tracks: { title: string; artist: string }[];
}

const TITLE = 0x80;
const PERFORMER = 0x81;
const PACK = 18;

/** Liest Titel und Künstler aus den Päckchen des ersten Sprachblocks. */
export function readCdText(base64: string): CdText {
  const data = Buffer.from(base64, 'base64');
  const names = { [TITLE]: new Map<number, string>(), [PERFORMER]: new Map() };
  for (const type of [TITLE, PERFORMER] as const) {
    const parts: Buffer[] = [];
    let from = 0;
    for (let at = 0; at + PACK <= data.length; at += PACK) {
      // Byte 3, obere Hälfte: Doppelbyte-Zeichen und Sprachblock.
      if (data[at] !== type || (data[at + 3] ?? 0) >> 4 !== 0) continue;
      if (parts.length === 0) from = data[at + 1] ?? 0;
      parts.push(data.subarray(at + 4, at + 16));
    }
    const texts = Buffer.concat(parts).toString('latin1').split('\0');
    let before = '';
    for (const [index, text] of texts.entries()) {
      // Ein Tabulator heißt: wie beim Titel davor.
      before = text === '\t' ? before : text;
      if (before) names[type].set(from + index, before.trim());
    }
  }
  const last = Math.max(0, ...names[TITLE].keys(), ...names[PERFORMER].keys());
  return {
    title: names[TITLE].get(0) ?? '',
    artist: names[PERFORMER].get(0) ?? '',
    tracks: Array.from({ length: last }, (_, index) => ({
      title: names[TITLE].get(index + 1) ?? '',
      artist: names[PERFORMER].get(index + 1) ?? '',
    })),
  };
}
