import { performance } from 'node:perf_hooks';

const NTP_OFFSET_SECONDS = 2_208_988_800;

/** Läuft gleichmäßig weiter, auch wenn jemand die Uhr des Rechners stellt. */
export function nowMs(): number {
  return performance.timeOrigin + performance.now();
}

export function writeNtp(target: Buffer, offset: number, ms: number): void {
  const seconds = Math.floor(ms / 1000);
  target.writeUInt32BE((seconds + NTP_OFFSET_SECONDS) >>> 0, offset);
  target.writeUInt32BE(
    Math.floor((ms / 1000 - seconds) * 0x1_0000_0000) >>> 0,
    offset + 4,
  );
}

/** Antwort auf die Frage eines Lautsprechers nach unserer Uhrzeit. */
export function answerTiming(
  request: Buffer,
  receivedMs: number,
): Buffer | null {
  if (request.length < 32 || (request[1] ?? 0) !== 0xd2) return null;
  const reply = Buffer.alloc(32);
  reply[0] = 0x80;
  reply[1] = 0xd3;
  request.copy(reply, 2, 2, 4);
  request.copy(reply, 8, 24, 32);
  writeNtp(reply, 16, receivedMs);
  writeNtp(reply, 24, nowMs());
  return reply;
}
