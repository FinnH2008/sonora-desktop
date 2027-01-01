/**
 * Findet Cast-Geräte im Heimnetz über mDNS (`_googlecast._tcp.local`). Gefragt
 * wird mit dem Wunsch nach direkter Antwort, so braucht es keinen festen Port.
 */
import dgram from 'node:dgram';

export interface FoundCastDevice {
  address: string;
  port: number;
  name: string;
  model: string | null;
}

const MDNS_ADDRESS = '224.0.0.251';
const MDNS_PORT = 5353;
const SERVICE = '_googlecast._tcp.local';
const TYPE_TXT = 16;
const TYPE_SRV = 33;

export function buildCastQuery(): Buffer {
  const header = Buffer.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
  const labels = SERVICE.split('.').map((label) =>
    Buffer.concat([Buffer.from([label.length]), Buffer.from(label, 'ascii')]),
  );
  // Typ PTR, Klasse IN mit gesetztem Bit „bitte direkt antworten“.
  return Buffer.concat([header, ...labels, Buffer.from([0, 0, 12, 0x80, 1])]);
}

/** Überspringt einen (möglicherweise gekürzten) DNS-Namen. */
function skipName(data: Buffer, at: number): number {
  let pos = at;
  while (pos < data.length) {
    const size = data.readUInt8(pos);
    if (size === 0) return pos + 1;
    if ((size & 0xc0) === 0xc0) return pos + 2;
    pos += size + 1;
  }
  return data.length;
}

function readTxt(data: Buffer): Map<string, string> {
  const entries = new Map<string, string>();
  let pos = 0;
  while (pos < data.length) {
    const size = data.readUInt8(pos);
    const text = data.toString('utf8', pos + 1, pos + 1 + size);
    const cut = text.indexOf('=');
    if (cut > 0) entries.set(text.slice(0, cut), text.slice(cut + 1));
    pos += size + 1;
  }
  return entries;
}

/** Liest Name, Modell und Port aus einer Antwort, sonst `null`. */
export function parseCastAnswer(
  data: Buffer,
): Omit<FoundCastDevice, 'address'> | null {
  if (data.length < 12 || !data.includes('_googlecast')) return null;
  const questions = data.readUInt16BE(4);
  const records =
    data.readUInt16BE(6) + data.readUInt16BE(8) + data.readUInt16BE(10);
  let pos = 12;
  for (let i = 0; i < questions; i += 1) pos = skipName(data, pos) + 4;

  let port: number | null = null;
  let txt = new Map<string, string>();
  for (let i = 0; i < records && pos < data.length; i += 1) {
    pos = skipName(data, pos);
    if (pos + 10 > data.length) break;
    const type = data.readUInt16BE(pos);
    const size = data.readUInt16BE(pos + 8);
    const start = pos + 10;
    if (start + size > data.length) break;
    if (type === TYPE_SRV && size >= 6) port = data.readUInt16BE(start + 4);
    if (type === TYPE_TXT) txt = readTxt(data.subarray(start, start + size));
    pos = start + size;
  }
  if (port === null) return null;
  return {
    port,
    name: (txt.get('fn') ?? 'Chromecast').slice(0, 80),
    model: txt.get('md')?.slice(0, 80) ?? null,
  };
}

export function discoverCastDevices(
  interfaces: readonly string[],
  timeoutMs: number,
): Promise<FoundCastDevice[]> {
  const found = new Map<string, FoundCastDevice>();
  const searches = (interfaces.length > 0 ? interfaces : ['0.0.0.0']).map(
    (bind) =>
      new Promise<void>((resolve) => {
        const socket = dgram.createSocket({ type: 'udp4' });
        let done = false;
        const finish = (): void => {
          if (done) return;
          done = true;
          try {
            socket.close();
          } catch {
            // already closed
          }
          resolve();
        };
        socket.on('error', finish);
        socket.on('message', (data, from) => {
          const answer = parseCastAnswer(data);
          if (answer) {
            found.set(`${from.address}:${String(answer.port)}`, {
              address: from.address,
              ...answer,
            });
          }
        });
        socket.bind(0, bind, () => {
          try {
            if (bind !== '0.0.0.0') socket.setMulticastInterface(bind);
          } catch {
            // interface without multicast
          }
          socket.send(buildCastQuery(), MDNS_PORT, MDNS_ADDRESS, () => {
            // unreachable interfaces are fine
          });
          setTimeout(finish, timeoutMs).unref();
        });
      }),
  );
  return Promise.all(searches).then(() => Array.from(found.values()));
}
