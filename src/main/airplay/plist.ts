/** Das Binärformat von Apple für Einstellungen, so weit AirPlay es braucht. */
export type PlistValue =
  | string
  | number
  | bigint
  | boolean
  | Buffer
  | PlistValue[]
  | { [key: string]: PlistValue };

const MAGIC = 'bplist00';

function sizeMarker(kind: number, length: number): Buffer {
  if (length < 15) return Buffer.from([kind | length]);
  if (length < 256) return Buffer.from([kind | 15, 0x10, length]);
  return Buffer.from([kind | 15, 0x11, length >> 8, length & 0xff]);
}

function integer(value: number | bigint): Buffer {
  const big = BigInt(value);
  if (big >= 0n && big < 256n) return Buffer.from([0x10, Number(big)]);
  if (big >= 0n && big < 65_536n) {
    const out = Buffer.from([0x11, 0, 0]);
    out.writeUInt16BE(Number(big), 1);
    return out;
  }
  if (big >= 0n && big < 0x1_0000_0000n) {
    const out = Buffer.from([0x12, 0, 0, 0, 0]);
    out.writeUInt32BE(Number(big), 1);
    return out;
  }
  const out = Buffer.alloc(9);
  out[0] = 0x13;
  out.writeBigInt64BE(BigInt.asIntN(64, big), 1);
  return out;
}

export function encodePlist(root: PlistValue): Buffer {
  const objects: Buffer[] = [];
  const reference = (index: number) => {
    const out = Buffer.alloc(2);
    out.writeUInt16BE(index);
    return out;
  };
  const add = (value: PlistValue): Buffer => {
    const index = objects.length;
    objects.push(Buffer.alloc(0));
    let bytes: Buffer;
    if (typeof value === 'string') {
      const isAscii = /^[\x20-\x7e]*$/.test(value);
      bytes = isAscii
        ? Buffer.concat([sizeMarker(0x50, value.length), Buffer.from(value)])
        : Buffer.concat([
            sizeMarker(0x60, value.length),
            Buffer.from(value, 'utf16le').swap16(),
          ]);
    } else if (typeof value === 'number' || typeof value === 'bigint') {
      bytes = integer(value);
    } else if (typeof value === 'boolean') {
      bytes = Buffer.from([value ? 9 : 8]);
    } else if (Buffer.isBuffer(value)) {
      bytes = Buffer.concat([sizeMarker(0x40, value.length), value]);
    } else if (Array.isArray(value)) {
      bytes = Buffer.concat([
        sizeMarker(0xa0, value.length),
        ...value.map(add),
      ]);
    } else {
      const entries = Object.entries(value);
      bytes = Buffer.concat([
        sizeMarker(0xd0, entries.length),
        ...entries.map(([key]) => add(key)),
        ...entries.map(([, entry]) => add(entry)),
      ]);
    }
    objects[index] = bytes;
    return reference(index);
  };
  add(root);

  const offsets = Buffer.alloc(objects.length * 4);
  let at = MAGIC.length;
  objects.forEach((bytes, index) => {
    offsets.writeUInt32BE(at, index * 4);
    at += bytes.length;
  });
  const trailer = Buffer.alloc(32);
  trailer[6] = 4;
  trailer[7] = 2;
  trailer.writeBigUInt64BE(BigInt(objects.length), 8);
  trailer.writeBigUInt64BE(BigInt(at), 24);
  return Buffer.concat([Buffer.from(MAGIC), ...objects, offsets, trailer]);
}

export function decodePlist(data: Buffer): PlistValue | null {
  if (data.length < 40 || data.toString('latin1', 0, 8) !== MAGIC) return null;
  const trailer = data.subarray(data.length - 32);
  const offsetSize = trailer.readUInt8(6);
  const refSize = trailer.readUInt8(7);
  const table = Number(trailer.readBigUInt64BE(24));

  const read = (index: number, depth: number): PlistValue => {
    if (depth > 16) throw new RangeError('Zu tief verschachtelt');
    let at = data.readUIntBE(table + index * offsetSize, offsetSize);
    const marker = data.readUInt8(at);
    at += 1;
    const kind = marker & 0xf0;
    let length = marker & 0x0f;
    if (kind === 0x10) {
      const bytes = 1 << length;
      if (bytes < 8) return data.readUIntBE(at, bytes);
      const value = data.readBigInt64BE(at + bytes - 8);
      const small = Number(value);
      return Number.isSafeInteger(small) ? small : value;
    }
    if (kind === 0x20) {
      return length === 2 ? data.readFloatBE(at) : data.readDoubleBE(at);
    }
    if (kind === 0x00) return marker === 9;
    if (length === 15) {
      const bytes = 1 << (data.readUInt8(at) & 0x0f);
      length = data.readUIntBE(at + 1, Math.min(bytes, 6));
      at += 1 + bytes;
    }
    const child = (position: number) =>
      read(data.readUIntBE(at + position * refSize, refSize), depth + 1);
    switch (kind) {
      case 0x40:
        return Buffer.from(data.subarray(at, at + length));
      case 0x50:
        return data.toString('latin1', at, at + length);
      case 0x60:
        return Buffer.from(data.subarray(at, at + length * 2))
          .swap16()
          .toString('utf16le');
      case 0xa0:
        return Array.from({ length }, (_, i) => child(i));
      case 0xd0:
        return Object.fromEntries(
          Array.from({ length }, (_, i) => [
            String(child(i)),
            child(length + i),
          ]),
        );
      default:
        throw new RangeError('Unbekannter Eintrag');
    }
  };
  try {
    return read(Number(trailer.readBigUInt64BE(16)), 0);
  } catch {
    return null;
  }
}
