import dgram from 'node:dgram';
import { answerTiming, nowMs, writeNtp } from './clock.js';
import { LATENCY_FRAMES, type StreamPosition } from './stream.js';

/** So viele Pakete lassen sich nachliefern, gut vier Sekunden. */
const HISTORY = 512;
const HOLE_EVERY_MS = 15_000;

export function rtpHeader(
  marker: boolean,
  { sequence, timestamp }: { sequence: number; timestamp: number },
  source: number,
): Buffer {
  const header = Buffer.alloc(12);
  header[0] = 0x80;
  header[1] = marker ? 0xe0 : 0x60;
  header.writeUInt16BE(sequence, 2);
  header.writeUInt32BE(timestamp, 4);
  header.writeUInt32BE(source, 8);
  return header;
}

export function syncPacket(
  { timestamp, atMs }: StreamPosition,
  isFirst: boolean,
): Buffer {
  const packet = Buffer.alloc(20);
  packet[0] = isFirst ? 0x90 : 0x80;
  packet[1] = 0xd4;
  packet[3] = 0x07;
  packet.writeUInt32BE((timestamp - LATENCY_FRAMES) >>> 0, 4);
  writeNtp(packet, 8, atMs);
  packet.writeUInt32BE(timestamp, 16);
  return packet;
}

function bind(localAddress: string): Promise<dgram.Socket> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket(
      localAddress.includes(':') ? 'udp6' : 'udp4',
    );
    socket.once('error', reject);
    socket.bind(0, localAddress, () => {
      socket.off('error', reject);
      socket.on('error', () => undefined);
      resolve(socket);
    });
  });
}

/** Die drei Leitungen neben dem Steuerkanal: Ton, Takt und Uhrzeit. */
export class SpeakerPorts {
  private readonly history = new Map<number, Buffer>();
  private remote: { audio: number; control: number; timing: number } | null =
    null;
  private holes: NodeJS.Timeout | null = null;
  private closed = false;

  private constructor(
    private readonly host: string,
    private readonly audio: dgram.Socket,
    private readonly control: dgram.Socket,
    private readonly timing: dgram.Socket,
  ) {
    control.on('message', (message) => {
      this.resend(message);
    });
    timing.on('message', (message, from) => {
      const answer = answerTiming(message, nowMs());
      if (answer) this.send(timing, answer, from.port);
    });
  }

  static async open(host: string, localAddress: string): Promise<SpeakerPorts> {
    const [audio, control, timing] = await Promise.all([
      bind(localAddress),
      bind(localAddress),
      bind(localAddress),
    ]);
    return new SpeakerPorts(host, audio, control, timing);
  }

  get controlPort(): number {
    return this.control.address().port;
  }

  get timingPort(): number {
    return this.timing.address().port;
  }

  connect(remote: { audio: number; control: number; timing: number }): void {
    this.remote = remote;
    // Die Firewall von Windows lässt Antworten nur herein, wenn wir auf dieser
    // Leitung zuerst gesprochen haben. Vier Bytes ohne Inhalt genügen.
    const knock = () => {
      const hello = Buffer.from([0x80, 0, 0, 0]);
      if (remote.timing > 0) this.send(this.timing, hello, remote.timing);
      if (remote.control > 0) this.send(this.control, hello, remote.control);
    };
    knock();
    this.holes = setInterval(knock, HOLE_EVERY_MS);
    this.holes.unref();
  }

  sendAudio(sequence: number, packet: Buffer): void {
    if (!this.remote) return;
    this.history.set(sequence, packet);
    this.history.delete((sequence - HISTORY) & 0xffff);
    this.send(this.audio, packet, this.remote.audio);
  }

  sendControl(packet: Buffer): void {
    if (this.remote) this.send(this.control, packet, this.remote.control);
  }

  forget(): void {
    this.history.clear();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.holes) clearInterval(this.holes);
    for (const socket of [this.audio, this.control, this.timing]) {
      socket.close();
    }
  }

  /** Ein Paket ging verloren, und der Lautsprecher fragt danach. */
  private resend(message: Buffer): void {
    if (message.length < 8 || message[1] !== 0xd5) return;
    const first = message.readUInt16BE(4);
    const count = Math.min(message.readUInt16BE(6), HISTORY);
    for (let i = 0; i < count; i += 1) {
      const packet = this.history.get((first + i) & 0xffff);
      if (!packet) continue;
      this.sendControl(
        Buffer.concat([Buffer.from([0x80, 0xd6, 0, 1]), packet]),
      );
    }
  }

  private send(socket: dgram.Socket, data: Buffer, port: number): void {
    if (!this.closed) socket.send(data, port, this.host, () => undefined);
  }
}
