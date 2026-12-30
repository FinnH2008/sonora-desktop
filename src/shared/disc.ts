import type { Track } from '@sonora/core';
import { z } from 'zod';

/** Alles über eine CD, was Hauptprozess und Oberfläche gemeinsam wissen. */

/** `audio` spielt jeder Player, auf `mp3` passt ein Vielfaches. */
export const DISC_FORMATS = ['audio', 'mp3'] as const;
export type DiscFormat = (typeof DISC_FORMATS)[number];

export const SLEEVE_STYLES = [
  'mosaic',
  'rings',
  'cover',
  'strips',
  'type',
  'glow',
] as const;
export type SleeveStyle = (typeof SLEEVE_STYLES)[number];

const DiscTrackSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  artist: z.string(),
  album: z.string(),
  durationMs: z.number().nonnegative(),
  /** So groß wird der Titel auf einer MP3-CD. */
  mp3Bytes: z.number().nonnegative(),
  /** Adresse des Covers innerhalb der App. */
  cover: z.string().startsWith('/').nullable(),
});
export type DiscTrack = z.infer<typeof DiscTrackSchema>;

export const DiscPlanSchema = z.object({
  /** Kennung im Regal; `null`, solange die CD dort nicht steht. */
  id: z.string().nullable(),
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().max(200),
  format: z.enum(DISC_FORMATS),
  style: z.enum(SLEEVE_STYLES),
  /** Alle Titel gleich laut, sinnvoll bei gemischter Musik. */
  isLevelled: z.boolean(),
  tracks: z.array(DiscTrackSchema).max(2000),
});
export type DiscPlan = z.infer<typeof DiscPlanSchema>;

/** Eine CD im Regal. */
export interface Disc extends DiscPlan {
  id: string;
  /** Wo die Titel herkommen: ein Server oder dieser Rechner. */
  home: string;
  createdAt: string;
  /** Wann sie gebrannt wurde, die jüngste zuletzt. Leer: noch nie. */
  burns: string[];
}

export const SECTORS_PER_SECOND = 75;
/** Kürzere Titel erlaubt die CD-Norm nicht. */
export const MIN_TRACK_SECTORS = 4 * SECTORS_PER_SECOND;
/** Was auf einen gewöhnlichen Rohling mit 80 Minuten sicher passt. */
export const USUAL_SECTORS = 359_625;
const DATA_SECTOR_BYTES = 2048;
/** Platz für das Verzeichnis und den Abschluss einer Daten-CD. */
const DATA_RESERVE_BYTES = 4_000_000;
export const MP3_KBPS = 256;
const COVER_SIZE = 512;

export function toDiscTrack(track: Track): DiscTrack {
  const seconds = track.durationMs / 1000;
  return {
    id: track.id,
    title: track.title,
    artist: track.artistName ?? '',
    album: track.albumTitle ?? '',
    durationMs: track.durationMs,
    mp3Bytes:
      track.codec === 'mp3'
        ? track.fileSizeBytes
        : Math.round((seconds * MP3_KBPS * 1000) / 8),
    cover: track.coverArtPath
      ? `/api/v1/cover/${encodeURIComponent(track.albumId ?? track.id)}?size=${String(COVER_SIZE)}`
      : null,
  };
}

/** Ein Entwurf für eine CD; gemischte Musik bekommt Mosaik und Lautheit. */
export function draftDisc(
  title: string,
  subtitle: string,
  tracks: readonly Track[],
): DiscPlan {
  const isMixed = new Set(tracks.map(({ albumId }) => albumId)).size > 1;
  return {
    id: null,
    title: title.slice(0, 120),
    subtitle: subtitle.slice(0, 200),
    format: 'audio',
    style: isMixed ? 'mosaic' : 'cover',
    isLevelled: isMixed,
    tracks: tracks.map(toDiscTrack),
  };
}

const MAX_TRACKS: Record<DiscFormat, number> = { audio: 99, mp3: 255 };

/** Wie viel Platz ein Titel braucht: Sektoren oder Bytes. */
export function trackSize(track: DiscTrack, format: DiscFormat): number {
  if (format === 'mp3') {
    return Math.ceil(track.mp3Bytes / DATA_SECTOR_BYTES) * DATA_SECTOR_BYTES;
  }
  return Math.max(
    MIN_TRACK_SECTORS,
    Math.ceil((track.durationMs / 1000) * SECTORS_PER_SECOND),
  );
}

export function discCapacity(format: DiscFormat, sectors: number): number {
  return format === 'mp3'
    ? sectors * DATA_SECTOR_BYTES - DATA_RESERVE_BYTES
    : sectors;
}

/**
 * Verteilt die Titel der Reihe nach auf so viele CDs wie nötig. Was allein
 * schon zu lang ist, passt nirgends und steht gesondert.
 */
export function splitTracks(
  tracks: readonly DiscTrack[],
  format: DiscFormat,
  sectors = USUAL_SECTORS,
): { parts: DiscTrack[][]; tooLong: DiscTrack[] } {
  const capacity = discCapacity(format, sectors);
  const parts: DiscTrack[][] = [];
  const tooLong: DiscTrack[] = [];
  let part: DiscTrack[] = [];
  let used = 0;
  for (const track of tracks) {
    const size = trackSize(track, format);
    if (size > capacity) {
      tooLong.push(track);
      continue;
    }
    if (used + size > capacity || part.length >= MAX_TRACKS[format]) {
      parts.push(part);
      part = [];
      used = 0;
    }
    part.push(track);
    used += size;
  }
  if (part.length > 0) parts.push(part);
  return { parts, tooLong };
}

/** Dieselbe Musik in derselben Form? Dann ist es dieselbe CD. */
export function isSameMusic(a: DiscPlan, b: DiscPlan): boolean {
  return (
    a.format === b.format &&
    a.isLevelled === b.isLevelled &&
    a.tracks.length === b.tracks.length &&
    a.tracks.every((track, index) => track.id === b.tracks[index]?.id)
  );
}

/** Was in einem Laufwerk liegt. */
export type DiscInDrive =
  | 'empty'
  | 'blank'
  | 'rewritable'
  | 'used'
  /** Eine DVD oder Blu-ray, damit kann kein CD-Spieler etwas anfangen. */
  | 'other'
  /** Das Laufwerk ist gerade mit sich beschäftigt. */
  | 'busy';

export interface DriveView {
  id: string;
  name: string;
  /** Etwa `E:`; leer, wenn Windows keinen Buchstaben vergeben hat. */
  letter: string;
  disc: DiscInDrive;
  /** Platz auf dem Rohling, sonst 0. */
  sectors: number;
  /** Kann er auf diesen Rohling Titelnamen schreiben? `null`: unbekannt. */
  names?: boolean | null;
}

export type BurnPhase =
  | 'loading'
  | 'erasing'
  | 'starting'
  | 'burning'
  | 'closing'
  | 'checking'
  /** Diese CD ist fertig, die nächste fehlt noch. */
  | 'waiting'
  | 'done'
  | 'failed';

export interface BurnJob {
  plan: DiscPlan;
  /** Die wievielte CD gerade entsteht, ab 0. */
  part: number;
  parts: number;
  phase: BurnPhase;
  /** 0 bis 1 innerhalb der Phase. */
  progress: number;
  /** Ein Satz, wenn es schiefging. */
  problem: string | null;
  /** Was nach dem Brennen zu sagen ist. */
  notes: string[];
}

/** Läuft gerade etwas, das man nicht einfach abbrechen sollte? */
export function isBurning(job: BurnJob | null): boolean {
  return (
    job !== null &&
    ['erasing', 'starting', 'burning', 'closing'].includes(job.phase)
  );
}

export interface BurnerState {
  /** Kann diese Fassung überhaupt brennen? */
  isSupported: boolean;
  /** `null`: noch nicht nachgesehen. */
  drives: DriveView[] | null;
  job: BurnJob | null;
  shelf: { count: number; revision: number };
}
