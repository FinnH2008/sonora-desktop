/** Kurze Felder aus Art, Länge und Inhalt, wie HomeKit sie austauscht. */
export const TLV = {
  method: 0,
  salt: 2,
  publicKey: 3,
  proof: 4,
  state: 6,
  error: 7,
  flags: 0x13,
} as const;
export function encodeTlv(entries: [number, Buffer][]): Buffer {
  return Buffer.concat(
    entries.flatMap(([type, value]) => {
      const parts: Buffer[] = [];
      for (let at = 0; at === 0 || at < value.length; at += 255) {
        const part = value.subarray(at, at + 255);
        parts.push(Buffer.from([type, part.length]), part);
      }
      return parts;
    }),
  );
}

export function decodeTlv(data: Buffer): Map<number, Buffer> {
  const result = new Map<number, Buffer>();
  let last = -1;
  for (let at = 0; at + 2 <= data.length;) {
    const type = data.readUInt8(at);
    const length = data.readUInt8(at + 1);
    const value = data.subarray(at + 2, at + 2 + length);
    const before = type === last ? result.get(type) : undefined;
    result.set(type, before ? Buffer.concat([before, value]) : value);
    last = length === 255 ? type : -1;
    at += 2 + length;
  }
  return result;
}
