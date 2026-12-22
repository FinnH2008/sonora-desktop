import dgram from 'node:dgram';
import os from 'node:os';

const GROUP = '224.0.0.251';
const PORT = 5353;
const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33 } as const;
const SERVICES = ['_raop._tcp.local', '_airplay._tcp.local'];
/** So oft fragt eine Suche nach, denn im WLAN geht gern etwas verloren. */
const ASK_AFTER_MS = [0, 700, 2000];

export interface ServiceRecord {
  /** Voller Name, etwa `A1B2C3D4E5F6@Küche._raop._tcp.local`. */
  name: string;
  host: string;
  port: number;
  address: string;
  txt: Record<string, string>;
}

type DnsRecord =
  | { type: 'A'; name: string; address: string }
  | { type: 'PTR'; name: string; target: string }
  | { type: 'TXT'; name: string; txt: Record<string, string> }
  | { type: 'SRV'; name: string; port: number; target: string };

export function encodeQuery(
  questions: { name: string; type: number }[],
): Buffer {
  const header = Buffer.alloc(12);
  header.writeUInt16BE(questions.length, 4);
  return Buffer.concat([
    header,
    ...questions.flatMap(({ name, type }) => {
      const parts = splitName(name).map((label) => {
        const bytes = Buffer.from(label);
        return Buffer.concat([Buffer.from([bytes.length]), bytes]);
      });
      // Oberstes Bit der Klasse: Antwort bitte direkt an uns.
      return [...parts, Buffer.from([0, 0, type, 0x80, 1])];
    }),
  ]);
}

/** Der Gerätename darf Punkte enthalten, der Dienst dahinter nicht. */
function splitName(name: string): string[] {
  const service = /^(.*)\.(_[^.]+)\.(_tcp|_udp)\.(local)$/.exec(name);
  return service ? service.slice(1) : name.split('.');
}

function readName(data: Buffer, start: number): { name: string; end: number } {
  const labels: string[] = [];
  let at = start;
  let end = -1;
  for (let jumps = 0; jumps < 32;) {
    const length = data.readUInt8(at);
    if (length === 0) {
      return { name: labels.join('.'), end: end < 0 ? at + 1 : end };
    }
    if (length >= 0xc0) {
      if (end < 0) end = at + 2;
      at = data.readUInt16BE(at) & 0x3fff;
      jumps += 1;
      continue;
    }
    labels.push(data.toString('utf8', at + 1, at + 1 + length));
    at += 1 + length;
  }
  throw new RangeError('Verweise im Kreis');
}

function readTxt(data: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  for (let at = 0; at < data.length;) {
    const length = data.readUInt8(at);
    const entry = data.toString('utf8', at + 1, at + 1 + length);
    const split = entry.indexOf('=');
    if (split > 0) result[entry.slice(0, split)] = entry.slice(split + 1);
    at += 1 + length;
  }
  return result;
}

/** Liest eine Antwort; Unbekanntes und Beschädigtes fällt weg. */
export function decodeRecords(data: Buffer): DnsRecord[] {
  const records: DnsRecord[] = [];
  try {
    if ((data.readUInt16BE(2) & 0x8000) === 0) return [];
    let at = 12;
    for (let i = data.readUInt16BE(4); i > 0; i -= 1) {
      at = readName(data, at).end + 4;
    }
    const count =
      data.readUInt16BE(6) + data.readUInt16BE(8) + data.readUInt16BE(10);
    for (let i = 0; i < count; i += 1) {
      const { name, end } = readName(data, at);
      const type = data.readUInt16BE(end);
      const length = data.readUInt16BE(end + 8);
      const from = end + 10;
      at = from + length;
      if (type === TYPE.A && length === 4) {
        records.push({
          type: 'A',
          name,
          address: [...data.subarray(from, at)].join('.'),
        });
      } else if (type === TYPE.PTR) {
        records.push({
          type: 'PTR',
          name,
          target: readName(data, from).name,
        });
      } else if (type === TYPE.TXT) {
        records.push({
          type: 'TXT',
          name,
          txt: readTxt(data.subarray(from, at)),
        });
      } else if (type === TYPE.SRV) {
        records.push({
          type: 'SRV',
          name,
          port: data.readUInt16BE(from + 4),
          target: readName(data, from + 6).name,
        });
      }
    }
  } catch {
    // Abgeschnitten oder fremd: Was bis hierher gelesen ist, gilt.
  }
  return records;
}

/** Fragt einmal ins Heimnetz und meldet jedes Gerät, sobald alles da ist. */
export async function browse(
  onService: (record: ServiceRecord) => void,
  {
    durationMs = 4000,
    addresses = Object.values(os.networkInterfaces())
      .flatMap((entries) => entries ?? [])
      .filter(({ family, internal }) => family === 'IPv4' && !internal)
      .map(({ address }) => address),
  } = {},
): Promise<void> {
  const names = new Set<string>();
  const ports = new Map<string, { port: number; host: string }>();
  const texts = new Map<string, Record<string, string>>();
  const hosts = new Map<string, string>();
  const reported = new Set<string>();

  const missing = () => {
    const questions: { name: string; type: number }[] = [];
    for (const name of names) {
      const target = ports.get(name);
      if (!target) questions.push({ name, type: TYPE.SRV });
      else if (!hosts.has(target.host)) {
        questions.push({ name: target.host, type: TYPE.A });
      }
      if (!texts.has(name)) questions.push({ name, type: TYPE.TXT });
    }
    return questions;
  };
  const report = () => {
    for (const name of names) {
      const target = ports.get(name);
      const txt = texts.get(name);
      const address = target && hosts.get(target.host);
      if (!target || !txt || !address || reported.has(name)) continue;
      reported.add(name);
      onService({ name, ...target, address, txt });
    }
  };

  const sockets = addresses.map((address) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const ask = (questions: { name: string; type: number }[]) => {
      if (questions.length === 0) return;
      socket.send(encodeQuery(questions), PORT, GROUP, () => undefined);
    };
    let follow: NodeJS.Timeout | null = null;
    const timers: NodeJS.Timeout[] = [];
    socket.on('error', () => undefined);
    socket.on('message', (message) => {
      for (const record of decodeRecords(message)) {
        if (record.type === 'A') hosts.set(record.name, record.address);
        else if (record.type === 'TXT') texts.set(record.name, record.txt);
        else if (record.type === 'SRV') {
          ports.set(record.name, { port: record.port, host: record.target });
        } else if (SERVICES.includes(record.name)) names.add(record.target);
      }
      report();
      follow ??= setTimeout(() => {
        follow = null;
        ask(missing());
      }, 250);
    });
    socket.bind(0, address, () => {
      try {
        socket.setMulticastInterface(address);
        socket.setMulticastTTL(255);
      } catch {
        // Netz gerade weg: Die anderen Karten suchen weiter.
      }
      for (const delay of ASK_AFTER_MS) {
        timers.push(
          setTimeout(() => {
            ask([
              ...SERVICES.map((name) => ({ name, type: TYPE.PTR })),
              ...missing(),
            ]);
          }, delay),
        );
      }
    });
    return () => {
      if (follow) clearTimeout(follow);
      timers.forEach(clearTimeout);
      socket.close();
    };
  });
  await new Promise((resolve) => setTimeout(resolve, durationMs));
  for (const close of sockets) close();
}
