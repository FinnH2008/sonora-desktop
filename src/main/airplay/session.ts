import type { TrackInfo } from './dmap.js';
import type { AudioSink } from './stream.js';

export interface Artwork {
  mime: string;
  data: Buffer;
}

/** Eine laufende Verbindung zu einem Lautsprecher, gleich welcher Art. */
export interface SpeakerSession extends AudioSink {
  /** 0 bis 1. */
  setVolume: (volume: number) => Promise<void>;
  describe: (
    track: TrackInfo,
    artwork: Artwork | null,
    timestamp: number,
  ) => Promise<void>;
  close: () => Promise<void>;
}

export interface SpeakerTarget {
  host: string;
  port: number;
  password: string | null;
  volume: number;
  start: { sequence: number; timestamp: number };
  /** Der Lautsprecher hat aufgelegt. */
  onClose: () => void;
}

/** AirPlay zählt in Dezibel: 0 ist laut, -30 fast still, -144 stumm. */
export function toDecibel(volume: number): string {
  return (volume <= 0 ? -144 : -30 * (1 - Math.min(1, volume))).toFixed(6);
}
