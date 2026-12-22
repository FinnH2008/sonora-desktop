export const FRAMES_PER_PACKET = 352;
export const SAMPLE_RATE = 44_100;
export const BYTES_PER_FRAME = 4;
export const PACKET_BYTES = FRAMES_PER_PACKET * BYTES_PER_FRAME;

/**
 * Verpackt 352 Tonwerte als unkomprimiertes Apple Lossless. Das kostet keine
 * Rechenzeit, und jeder AirPlay-Empfänger versteht es.
 *
 * Der Kopf ist 23 Bit lang, deshalb liegt alles um ein Bit verschoben.
 */
export function encodeAlac(pcm: Buffer): Buffer {
  const out = Buffer.alloc(3 + PACKET_BYTES + 1);
  out[0] = 0x20; // Stereo
  out[2] = 0x02; // nicht komprimiert
  for (let i = 0; i < PACKET_BYTES; i += 1) {
    // Windows liefert das kleine Byte zuerst, ALAC will das große.
    const value = pcm[i ^ 1] ?? 0;
    out[2 + i] = (out[2 + i] ?? 0) | (value >> 7);
    out[3 + i] = (value << 1) & 0xff;
  }
  // Ende des Rahmens: drei gesetzte Bits.
  out[2 + PACKET_BYTES] = (out[2 + PACKET_BYTES] ?? 0) | 0x01;
  out[3 + PACKET_BYTES] = 0xc0;
  return out;
}
