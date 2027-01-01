/**
 * Das Nötigste vom Cast-Protokoll (CastV2): eine Nachricht ist ein kleiner
 * Protobuf-Satz mit sechs Feldern, davor ihre Länge in vier Bytes.
 */
export interface CastMessage {
  sourceId: string;
  destinationId: string;
  namespace: string;
  payload: string;
}

export const CAST_NS = {
  connection: 'urn:x-cast:com.google.cast.tp.connection',
  heartbeat: 'urn:x-cast:com.google.cast.tp.heartbeat',
  receiver: 'urn:x-cast:com.google.cast.receiver',
  media: 'urn:x-cast:com.google.cast.media',
} as const;

const MAX_FRAME_BYTES = 256 * 1024;

function varint(value: number): number[] {
  const out: number[] = [];
  let rest = value;
  while (rest > 0x7f) {
    out.push((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  out.push(rest);
  return out;
}

function textField(field: number, text: string): Buffer {
  const data = Buffer.from(text, 'utf8');
  return Buffer.concat([
    Buffer.from([(field << 3) | 2, ...varint(data.length)]),
    data,
  ]);
}

export function encodeCastFrame(message: CastMessage): Buffer {
  const body = Buffer.concat([
    Buffer.from([0x08, 0x00]),
    textField(2, message.sourceId),
    textField(3, message.destinationId),
    textField(4, message.namespace),
    Buffer.from([0x28, 0x00]),
    textField(6, message.payload),
  ]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, body]);
}

function readVarint(data: Buffer, at: number): [number, number] {
  let value = 0;
  let shift = 0;
  let pos = at;
  while (pos < data.length && shift <= 28) {
    const byte = data.readUInt8(pos);
    pos += 1;
    value += (byte & 0x7f) * 2 ** shift;
    if (byte < 0x80) return [value, pos];
    shift += 7;
  }
  return [0, data.length];
}

function decodeBody(data: Buffer): CastMessage {
  const message: CastMessage = {
    sourceId: '',
    destinationId: '',
    namespace: '',
    payload: '',
  };
  let pos = 0;
  while (pos < data.length) {
    const [key, afterKey] = readVarint(data, pos);
    const field = key >>> 3;
    const wire = key & 7;
    if (wire === 0) {
      pos = readVarint(data, afterKey)[1];
    } else if (wire === 2) {
      const [size, start] = readVarint(data, afterKey);
      const text = data.toString('utf8', start, start + size);
      if (field === 2) message.sourceId = text;
      else if (field === 3) message.destinationId = text;
      else if (field === 4) message.namespace = text;
      else if (field === 6) message.payload = text;
      pos = start + size;
    } else {
      break;
    }
  }
  return message;
}

/** Sammelt Bytes, bis ganze Nachrichten da sind. `null` = Unsinn, trennen. */
export function createFrameReader(): (chunk: Buffer) => CastMessage[] | null {
  let pending = Buffer.alloc(0);
  return (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    const messages: CastMessage[] = [];
    while (pending.length >= 4) {
      const size = pending.readUInt32BE(0);
      if (size > MAX_FRAME_BYTES) return null;
      if (pending.length < 4 + size) break;
      messages.push(decodeBody(pending.subarray(4, 4 + size)));
      pending = pending.subarray(4 + size);
    }
    return messages;
  };
}
