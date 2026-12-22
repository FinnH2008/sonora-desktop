import {
  encodeAlac,
  FRAMES_PER_PACKET,
  PACKET_BYTES,
  SAMPLE_RATE,
} from './alac.js';
import { nowMs } from './clock.js';

/** So lange liegt der Ton beim Lautsprecher bereit; fängt WLAN-Aussetzer ab. */
export const LATENCY_FRAMES = 2 * SAMPLE_RATE;
const SYNC_EVERY_MS = 1000;
/** Weicht die Quelle weiter ab, war der Rechner im Ruhezustand oder hing. */
const MAX_SLIP_MS = 700;
/** Uhren laufen nie ganz gleich; so schnell ziehen wir höchstens nach. */
const MAX_CORRECTION_MS = 0.3;

export interface AudioPacket {
  sequence: number;
  timestamp: number;
  payload: Buffer;
}

export interface StreamPosition {
  /** Dieser Zeitstempel verlässt gerade den Rechner. */
  timestamp: number;
  atMs: number;
}

export interface AudioSink {
  sendAudio: (packet: AudioPacket) => void;
  sendSync: (position: StreamPosition) => void;
  flush: (next: { sequence: number; timestamp: number }) => void;
}

/**
 * Macht aus dem Ton der Oberfläche einen Strom für beliebig viele Lautsprecher.
 * Alle bekommen dieselben Zeitstempel und spielen deshalb gemeinsam.
 */
export class AirPlayStream {
  private readonly sinks = new Set<AudioSink>();
  private rest: Buffer = Buffer.alloc(0);
  private sequence = Math.floor(Math.random() * 0x8000);
  private timestamp = Math.floor(Math.random() * 0x4000_0000);
  /** Zeitpunkt, zu dem der Zeitstempel `origin` den Rechner verließ. */
  private anchorMs: number | null = null;
  private origin = 0;
  private lastSyncMs = 0;
  private mutedUntilMs = 0;

  constructor(private readonly now: () => number = nowMs) {}

  get next(): { sequence: number; timestamp: number } {
    return { sequence: this.sequence, timestamp: this.timestamp };
  }

  add(sink: AudioSink): void {
    this.sinks.add(sink);
    if (this.anchorMs !== null) sink.sendSync(this.position());
  }

  remove(sink: AudioSink): void {
    this.sinks.delete(sink);
  }

  /** Nimmt Ton an: 44,1 kHz, zwei Kanäle, 16 Bit, kleines Byte zuerst. */
  push(pcm: Buffer): void {
    const now = this.now();
    if (now < this.mutedUntilMs) pcm = Buffer.alloc(pcm.length);
    const lengthMs = (pcm.length / 4 / SAMPLE_RATE) * 1000;
    this.follow(now, lengthMs);

    const data = this.rest.length > 0 ? Buffer.concat([this.rest, pcm]) : pcm;
    let at = 0;
    for (; at + PACKET_BYTES <= data.length; at += PACKET_BYTES) {
      const packet = {
        ...this.next,
        payload: encodeAlac(data.subarray(at, at + PACKET_BYTES)),
      };
      for (const sink of this.sinks) sink.sendAudio(packet);
      this.sequence = (this.sequence + 1) & 0xffff;
      this.timestamp = (this.timestamp + FRAMES_PER_PACKET) >>> 0;
    }
    this.rest = Buffer.from(data.subarray(at));
  }

  /**
   * Pause oder neuer Titel: Was der Lautsprecher noch im Vorrat hat, soll nicht
   * weiterlaufen. Kurz danach kommen noch Reste aus der Aufnahme an.
   */
  flush(): void {
    this.mutedUntilMs = this.now() + 300;
    this.rest = Buffer.alloc(0);
    for (const sink of this.sinks) sink.flush(this.next);
    this.lastSyncMs = 0;
  }

  private position(): StreamPosition {
    const atMs = this.now();
    const passed = ((atMs - (this.anchorMs ?? atMs)) / 1000) * SAMPLE_RATE;
    return { timestamp: (this.origin + Math.round(passed)) >>> 0, atMs };
  }

  private follow(now: number, lengthMs: number): void {
    const buffered = this.timestamp + this.rest.length / 4;
    if (this.anchorMs !== null) {
      // So viel Ton müsste bis eben angekommen sein, so viel ist es wirklich.
      const sentMs = (((buffered - this.origin) >>> 0) / SAMPLE_RATE) * 1000;
      const slip = now - lengthMs - this.anchorMs - sentMs;
      if (Math.abs(slip) > MAX_SLIP_MS) {
        this.anchorMs = null;
        for (const sink of this.sinks) sink.flush(this.next);
      } else {
        this.anchorMs += Math.max(
          -MAX_CORRECTION_MS,
          Math.min(MAX_CORRECTION_MS, slip * 0.002),
        );
      }
    }
    if (this.anchorMs === null) {
      this.anchorMs = now - lengthMs;
      this.origin = Math.floor(buffered) >>> 0;
      this.lastSyncMs = 0;
    }
    if (now - this.lastSyncMs < SYNC_EVERY_MS) return;
    this.lastSyncMs = now;
    const position = this.position();
    for (const sink of this.sinks) sink.sendSync(position);
  }
}
