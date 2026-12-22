export interface TrackInfo {
  title: string;
  artist: string;
  album: string;
}

function tag(name: string, value: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.write(name, 0, 'latin1');
  head.writeUInt32BE(value.length, 4);
  return Buffer.concat([head, value]);
}

/** Titelangaben, wie Lautsprecher mit Anzeige sie erwarten. */
export function encodeTrackInfo({ title, artist, album }: TrackInfo): Buffer {
  return tag(
    'mlit',
    Buffer.concat([
      tag('mikd', Buffer.from([2])),
      tag('minm', Buffer.from(title)),
      tag('asar', Buffer.from(artist)),
      tag('asal', Buffer.from(album)),
    ]),
  );
}
