/** Titel und Künstler, die ein Autoradio beim Abspielen der CD anzeigt. */

const PACK_BYTES = 18;
const TEXT_BYTES = 12;
/** Die laufende Nummer eines Päckchens ist ein Byte; drei gehen für Größen weg. */
const MAX_PACKS = 252;
const TITLE = 0x80;
const PERFORMER = 0x81;
const SIZES = 0x8f;
const GERMAN = 0x08;
const LONGEST = 120;
const SHORTEST = 16;

export interface DiscText {
  title: string;
  artist: string;
  tracks: { title: string; artist: string }[];
}

/** CRC-16 mit dem Polynom 0x1021, am Ende umgedreht. */
function checksum(pack: Uint8Array): number {
  let sum = 0;
  for (const byte of pack.subarray(0, PACK_BYTES - 2)) {
    sum ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      sum = sum & 0x8000 ? (sum << 1) ^ 0x1021 : sum << 1;
    }
    sum &= 0xffff;
  }
  return sum ^ 0xffff;
}

const LOOKALIKES: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '‚': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '–': '-',
  '—': '-',
  '…': '...',
  Œ: 'OE',
  œ: 'oe',
  Ł: 'L',
  ł: 'l',
  '€': 'EUR',
};

/** Radios kennen nur westeuropäische Zeichen; der Rest bekommt Ersatz. */
export function toLatin(text: string): string {
  return Array.from(text.normalize('NFC'), (char) => {
    if (char.charCodeAt(0) < 0x20) return ' ';
    if (char.charCodeAt(0) <= 0xff) return char;
    const known = LOOKALIKES[char];
    if (known !== undefined) return known;
    const [base = ''] = char.normalize('NFD');
    return base.charCodeAt(0) < 0x80 ? base : '?';
  })
    .join('')
    .replace(/ {2,}/g, ' ')
    .trim();
}

/** Verteilt eine Reihe von Texten auf Päckchen. Der erste gilt der ganzen CD. */
function packTexts(type: number, texts: string[], limit: number) {
  const bytes: number[] = [];
  const origin: { track: number; position: number }[] = [];
  texts.forEach((text, track) => {
    const line = `${toLatin(text).slice(0, limit).trimEnd()}\0`;
    for (let position = 0; position < line.length; position += 1) {
      bytes.push(line.charCodeAt(position));
      origin.push({ track, position });
    }
  });
  const packs: Uint8Array[] = [];
  for (let at = 0; at < bytes.length; at += TEXT_BYTES) {
    const pack = new Uint8Array(PACK_BYTES);
    const start = origin[at];
    pack[0] = type;
    pack[1] = start?.track ?? 0;
    pack[3] = Math.min(15, start?.position ?? 0);
    pack.set(bytes.slice(at, at + TEXT_BYTES), 4);
    packs.push(pack);
  }
  return packs;
}

/** Alle Päckchen einer CD, bereit für den Vorspann. */
export function makeCdText(disc: DiscText): Uint8Array {
  const titles = [disc.title, ...disc.tracks.map(({ title }) => title)];
  const artists = [disc.artist, ...disc.tracks.map(({ artist }) => artist)];
  let title: Uint8Array[] = [];
  let performer: Uint8Array[] = [];
  for (let limit = LONGEST; limit >= SHORTEST; limit -= 4) {
    title = packTexts(TITLE, titles, limit);
    performer = packTexts(PERFORMER, artists, limit);
    if (title.length + performer.length <= MAX_PACKS) break;
  }
  if (title.length + performer.length > MAX_PACKS) performer = [];

  const sizes = new Uint8Array(3 * TEXT_BYTES);
  sizes[1] = 1;
  sizes[2] = disc.tracks.length;
  sizes[4] = title.length;
  sizes[5] = performer.length;
  sizes[4 + (SIZES & 0x0f)] = 3;
  sizes[20] = title.length + performer.length + 2;
  sizes[28] = GERMAN;
  const packs = [
    ...title,
    ...performer,
    ...[0, 1, 2].map((part) => {
      const pack = new Uint8Array(PACK_BYTES);
      pack[0] = SIZES;
      pack[1] = part;
      pack.set(sizes.subarray(part * TEXT_BYTES, (part + 1) * TEXT_BYTES), 4);
      return pack;
    }),
  ];
  const all = new Uint8Array(packs.length * PACK_BYTES);
  packs.forEach((pack, number) => {
    pack[2] = number;
    const sum = checksum(pack);
    pack[PACK_BYTES - 2] = sum >> 8;
    pack[PACK_BYTES - 1] = sum & 0xff;
    all.set(pack, number * PACK_BYTES);
  });
  return all;
}
