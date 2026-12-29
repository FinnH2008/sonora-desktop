import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { inflateRaw } from 'node:zlib';

const inflate = promisify(inflateRaw);

const END_OF_ARCHIVE = 0x06054b50;
const ENTRY = 0x02014b50;
const STORED = 0;
const DEFLATED = 8;

/** Packt ein ZIP aus. Nichts landet außerhalb des Ordners. */
export async function unzip(
  archive: string,
  folder: string,
  isWanted: (name: string) => boolean = () => true,
): Promise<void> {
  const data = await fs.promises.readFile(archive);
  let end = data.length - 22;
  while (end >= 0 && data.readUInt32LE(end) !== END_OF_ARCHIVE) end -= 1;
  if (end < 0) throw new TypeError('Kein ZIP');
  const root = path.resolve(folder);
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  for (let index = 0; index < count; index += 1) {
    if (data.readUInt32LE(at) !== ENTRY) throw new TypeError('ZIP beschädigt');
    const method = data.readUInt16LE(at + 10);
    const packed = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const offset = data.readUInt32LE(at + 42);
    const name = data.toString('utf8', at + 46, at + 46 + nameLength);
    at +=
      46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    if (name.endsWith('/') || !isWanted(name)) continue;
    const target = path.resolve(root, name);
    if (!target.startsWith(`${root}${path.sep}`)) {
      throw new TypeError(`Unerlaubter Name im ZIP: ${name}`);
    }
    const start =
      offset +
      30 +
      data.readUInt16LE(offset + 26) +
      data.readUInt16LE(offset + 28);
    const content = data.subarray(start, start + packed);
    if (method !== STORED && method !== DEFLATED) {
      throw new TypeError(`Unbekannte Packart ${String(method)}`);
    }
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(
      target,
      method === DEFLATED ? await inflate(content) : content,
    );
  }
}
