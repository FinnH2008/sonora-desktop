import { z } from 'zod';

/** Alles über das Einlesen einer CD, was beide Seiten wissen. */

export const RIP_FORMATS = ['flac', 'mp3', 'm4a'] as const;
export type RipFormat = (typeof RIP_FORMATS)[number];

/** Nur für MP3 wählbar: FLAC ist verlustfrei, AAC läuft mit 256 kbit/s. */
export const MP3_QUALITIES = ['320', 'v0', '192'] as const;
export type Mp3Quality = (typeof MP3_QUALITIES)[number];

export const RipSettingsSchema = z.object({
  format: z.enum(RIP_FORMATS),
  mp3: z.enum(MP3_QUALITIES),
  /** Jede Stelle doppelt lesen: langsamer, dafür geprüft. */
  isCareful: z.boolean(),
  /** `null`: der erste Musikordner, sonst „Musik“ von Windows. */
  folder: z.string().nullable(),
  ejectAfter: z.boolean(),
});
export type RipSettings = z.infer<typeof RipSettingsSchema>;

export const DEFAULT_RIP_SETTINGS: RipSettings = {
  format: 'flac',
  mp3: '320',
  isCareful: false,
  folder: null,
  ejectAfter: true,
};

export const RipAlbumSchema = z.object({
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().max(200),
  year: z.string().trim().max(4),
  /** Kennung bei MusicBrainz; `null`: von Hand oder von der CD. */
  releaseId: z.uuid().nullable(),
  tracks: z
    .array(
      z.object({
        number: z.number().int().min(1).max(99),
        title: z.string().trim().max(200),
        artist: z.string().trim().max(200),
        seconds: z.number().nonnegative(),
      }),
    )
    .min(1)
    .max(99),
});
export type RipAlbum = z.infer<typeof RipAlbumSchema>;

export type RipPhase =
  'idle' | 'looking' | 'ready' | 'ripping' | 'done' | 'failed';

export interface RipState {
  phase: RipPhase;
  /** Vorschläge für die Namen, der beste zuerst; nie leer, sobald bereit. */
  albums: RipAlbum[];
  /** Woher die Namen stammen. */
  source: 'musicbrainz' | 'cdtext' | 'none';
  /** 0 bis 1 über alle gewählten Titel. */
  progress: number;
  /** Nummer des Titels, der gerade gelesen wird. */
  track: number | null;
  done: number[];
  problem: string | null;
  /** Wo die Dateien liegen, sobald fertig. */
  folder: string | null;
}

export const IDLE_RIP: RipState = {
  phase: 'idle',
  albums: [],
  source: 'none',
  progress: 0,
  track: null,
  done: [],
  problem: null,
  folder: null,
};

export const RIP_NOTICE =
  'Kopiere nur eigene CDs ohne Kopierschutz und nur für deinen privaten Gebrauch. Einen Kopierschutz zu umgehen ist verboten, und Sonora tut das auch nicht. Gib die Dateien nicht an Fremde weiter. Für das, was du einliest, bist du selbst verantwortlich; Sonora und seine Entwickler haften dafür nicht. Das ist keine Rechtsberatung.';

/** Was die Oberfläche über das Einlesen weiß. */
export interface RipView {
  job: RipState;
  settings: RipSettings;
  /** Wurde der Hinweis zum Kopieren bestätigt? */
  isAgreed: boolean;
  /** Wohin gerade geschrieben würde. */
  folder: string;
}
