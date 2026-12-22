import { createHash, hkdfSync } from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import {
  channelCipher,
  TRANSIENT_CODE,
  unseal,
  USER,
} from '../src/main/airplay/pairing.js';
import {
  decodePlist,
  encodePlist,
  type PlistValue,
} from '../src/main/airplay/plist.js';
import type { ChannelCipher } from '../src/main/airplay/rtsp.js';
import {
  GENERATOR,
  power,
  PRIME,
  PRIME_BYTES,
  sha512,
  toBytes,
  toNumber,
} from '../src/main/airplay/srp.js';
import { decodeTlv, encodeTlv, TLV } from '../src/main/airplay/tlv.js';

/** Die Gegenseite der Kopplung, wie ein HomePod sie rechnet. */
function srpServer() {
  const pad = (value: bigint) => toBytes(value, PRIME_BYTES);
  const salt = Buffer.from('00112233445566778899aabbccddeeff', 'hex');
  const x = toNumber(sha512(salt, sha512(`${USER}:${TRANSIENT_CODE}`)));
  const verifier = power(GENERATOR, x);
  const k = toNumber(sha512(toBytes(PRIME), pad(GENERATOR)));
  const secret = 0x1234_5678_9abc_def0_1234n;
  const own = (k * verifier + power(GENERATOR, secret)) % PRIME;
  return {
    challenge: encodeTlv([
      [TLV.state, Buffer.from([2])],
      [TLV.salt, salt],
      [TLV.publicKey, toBytes(own)],
    ]),
    finish: (body: Buffer) => {
      const fields = decodeTlv(body);
      const client = fields.get(TLV.publicKey) ?? Buffer.alloc(0);
      const proof = fields.get(TLV.proof) ?? Buffer.alloc(0);
      const a = toNumber(client);
      const u = toNumber(sha512(pad(a), pad(own)));
      const key = sha512(toBytes(power(a * power(verifier, u), secret)));
      return {
        key,
        reply: encodeTlv([
          [TLV.state, Buffer.from([4])],
          [TLV.proof, sha512(client, proof, key)],
        ]),
      };
    },
  };
}

function bindUdp(host: string): Promise<dgram.Socket> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    socket.bind(0, host, () => {
      resolve(socket);
    });
  });
}

function at(value: PlistValue | null | undefined, ...path: string[]) {
  let found: unknown = value;
  for (const key of path) found = (found as Record<string, unknown>)[key];
  return found;
}

/** Ein AirPlay-Lautsprecher im Speicher, der alles mitschreibt. */
export class FakeSpeaker {
  readonly requests: string[] = [];
  readonly bodies = new Map<string, Buffer>();
  /** Ton in der Reihenfolge der Ankunft, wieder als 16-Bit-Werte. */
  readonly packets: { sequence: number; timestamp: number; pcm: Buffer }[] = [];
  readonly syncs: Buffer[] = [];
  port = 0;
  /** Ohne Kopplung, wie Geräte mit eingeschränktem Zugriff. */
  refusesPairing = false;
  private readonly server: net.Server;
  private readonly sockets = new Set<net.Socket>();
  private audioKey: Buffer | null = null;

  private constructor(
    private readonly password: string | null,
    readonly audio: dgram.Socket,
    readonly control: dgram.Socket,
    readonly timing: dgram.Socket,
  ) {
    audio.on('message', (message) => {
      this.receive(message);
    });
    control.on('message', (message) => {
      if (message[1] === 0xd4) this.syncs.push(message);
      if (message[1] === 0xd6) this.receive(message.subarray(4));
    });
    this.server = net.createServer((socket) => {
      this.serve(socket);
    });
  }

  static async start(
    password: string | null = null,
    host = '127.0.0.1',
  ): Promise<FakeSpeaker> {
    const speaker = new FakeSpeaker(
      password,
      await bindUdp(host),
      await bindUdp(host),
      await bindUdp(host),
    );
    await new Promise<void>((resolve) => {
      speaker.server.listen(0, host, resolve);
    });
    speaker.port = (speaker.server.address() as net.AddressInfo).port;
    return speaker;
  }

  /** Der Stecker ist gezogen. */
  hangUp(): void {
    for (const socket of this.sockets) socket.destroy();
  }

  stop(): void {
    this.hangUp();
    this.server.close();
    for (const socket of [this.audio, this.control, this.timing]) {
      socket.close();
    }
  }

  private receive(message: Buffer): void {
    const sequence = message.readUInt16BE(2);
    const timestamp = message.readUInt32BE(4);
    let payload = message.subarray(12);
    if (this.audioKey) {
      const nonce = Buffer.alloc(12);
      payload.copy(nonce, 4, payload.length - 8);
      payload = unseal(
        this.audioKey,
        nonce,
        payload.subarray(0, -8),
        message.subarray(4, 12),
      );
    }
    // 23 Bit Kopf, danach die Werte, großes Byte zuerst.
    const pcm = Buffer.alloc(352 * 4);
    for (let i = 0; i < pcm.length; i += 1) {
      const high = payload[2 + i] ?? 0;
      const low = payload[3 + i] ?? 0;
      pcm[i ^ 1] = ((high << 7) | (low >> 1)) & 0xff;
    }
    this.packets.push({ sequence, timestamp, pcm });
  }

  private serve(socket: net.Socket): void {
    this.sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => {
      this.sockets.delete(socket);
    });
    let text: Buffer = Buffer.alloc(0);
    let cipher: ChannelCipher | null = null;
    let next: ChannelCipher | null = null;
    let srp: ReturnType<typeof srpServer> | null = null;
    socket.on('data', (data) => {
      text = Buffer.concat([text, cipher ? cipher.decrypt(data) : data]);
      const split = text.indexOf('\r\n\r\n');
      if (split < 0) return;
      const head = text.toString('utf8', 0, split);
      const length = Number(/Content-Length: (\d+)/.exec(head)?.[1] ?? 0);
      if (text.length < split + 4 + length) return;
      const body = Buffer.from(text.subarray(split + 4, split + 4 + length));
      text = text.subarray(split + 4 + length);
      const [method = '', uri = ''] = head.split(' ');
      const name = uri.startsWith('/') ? `${method} ${uri}` : method;
      this.requests.push(name);
      this.bodies.set(
        /Content-Type: (\S+)/.exec(head)?.[1]?.concat(' ', name) ?? name,
        body,
      );

      let status = 200;
      let headers = '';
      let answer: Buffer = Buffer.alloc(0);
      if (this.password !== null && !this.isAllowed(head, method, uri)) {
        status = 401;
        headers = 'WWW-Authenticate: Digest realm="raop", nonce="n1"\r\n';
      } else if (uri === '/pair-setup') {
        if (this.refusesPairing) answer = Buffer.from([7, 1, 2]);
        else if (!srp) {
          srp = srpServer();
          answer = srp.challenge;
        } else {
          const { reply, key } = srp.finish(body);
          answer = reply;
          const derive = (info: string) =>
            Buffer.from(
              hkdfSync(
                'sha512',
                key,
                'Control-Salt',
                `Control-${info}-Encryption-Key`,
                32,
              ),
            );
          next = channelCipher(derive('Read'), derive('Write'));
        }
      } else if (method === 'SETUP') {
        const plist = decodePlist(body);
        if (!plist) {
          headers = `Session: 7\r\nTransport: RTP/AVP/UDP;unicast;server_port=${String(this.audio.address().port)};control_port=${String(this.control.address().port)};timing_port=${String(this.timing.address().port)}\r\n`;
        } else if (at(plist, 'timingPort')) {
          answer = encodePlist({
            eventPort: 0,
            timingPort: this.timing.address().port,
          });
        } else {
          this.audioKey = at(plist, 'streams', '0', 'shk') as Buffer;
          answer = encodePlist({
            streams: [
              {
                type: 96,
                dataPort: this.audio.address().port,
                controlPort: this.control.address().port,
              },
            ],
          });
        }
      }
      const reply = Buffer.concat([
        Buffer.from(
          `RTSP/1.0 ${String(status)} X\r\n${headers}Content-Length: ${String(answer.length)}\r\n\r\n`,
        ),
        answer,
      ]);
      socket.write(cipher ? cipher.encrypt(reply) : reply);
      if (next) {
        cipher = next;
        next = null;
      }
    });
  }

  private isAllowed(head: string, method: string, uri: string): boolean {
    const md5 = (value: string) =>
      createHash('md5').update(value).digest('hex');
    const own = md5(`iTunes:raop:${this.password ?? ''}`);
    return head.includes(
      `response="${md5(`${own}:n1:${md5(`${method}:${uri}`)}`)}"`,
    );
  }
}
