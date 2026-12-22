import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { DesktopError } from '../errors.js';
import type { ChannelCipher, RtspClient } from './rtsp.js';
import {
  GENERATOR,
  power,
  PRIME,
  PRIME_BYTES,
  sha512,
  toBytes,
  toNumber,
} from './srp.js';
import { decodeTlv, encodeTlv, TLV } from './tlv.js';

export const USER = 'Pair-Setup';
/** Ohne Code auf einer Anzeige verwenden alle Geräte diesen. */
export const TRANSIENT_CODE = '3939';

const TRANSIENT = 0x10;

/** Unser Teil der Kopplung. Nur mit richtigem Code kommen beide auf denselben Schlüssel. */
export function srpClient(
  code: string,
  salt: Buffer,
  serverKey: Buffer,
  secret = toNumber(randomBytes(32)),
): { publicKey: Buffer; proof: Buffer; expected: Buffer; key: Buffer } {
  const server = toNumber(serverKey);
  if (server % PRIME === 0n) throw new RangeError('Ungültiger Schlüssel');
  const own = power(GENERATOR, secret);
  const pad = (value: bigint) => toBytes(value, PRIME_BYTES);
  const k = toNumber(sha512(toBytes(PRIME), pad(GENERATOR)));
  const u = toNumber(sha512(pad(own), pad(server)));
  const x = toNumber(sha512(salt, sha512(`${USER}:${code}`)));
  const base = (((server - k * power(GENERATOR, x)) % PRIME) + PRIME) % PRIME;
  const shared = power(base, secret + u * x);
  const key = sha512(toBytes(shared));
  const group = sha512(toBytes(PRIME));
  const generator = sha512(toBytes(GENERATOR));
  const publicKey = toBytes(own);
  const proof = sha512(
    group.map((byte, i) => byte ^ (generator[i] ?? 0)) as Buffer,
    sha512(USER),
    toBytes(toNumber(salt)),
    publicKey,
    toBytes(server),
    key,
  );
  return { publicKey, proof, expected: sha512(publicKey, proof, key), key };
}

/** Koppelt sich für diese eine Sitzung; nichts davon wird gespeichert. */
export async function pairTransient(
  rtsp: RtspClient,
  password: string | null,
): Promise<Buffer> {
  const ask = async (entries: [number, Buffer][]) => {
    const response = await rtsp.request(
      'POST',
      '/pair-setup',
      { 'Content-Type': 'application/octet-stream', 'X-Apple-HKP': '4' },
      encodeTlv(entries),
    );
    const answer = decodeTlv(response.body);
    if (response.status !== 200 || answer.has(TLV.error)) {
      throw new DesktopError(
        'SPEAKER_PAIRING',
        'Das Gerät lässt niemanden ohne Kopplung zu. Erlaube in der Home-App den Zugriff für „Alle im selben Netzwerk“.',
        403,
      );
    }
    return answer;
  };
  const first = await ask([
    [TLV.state, Buffer.from([1])],
    [TLV.method, Buffer.from([0])],
    [TLV.flags, Buffer.from([TRANSIENT])],
  ]);
  const { publicKey, proof, expected, key } = srpClient(
    password ?? TRANSIENT_CODE,
    first.get(TLV.salt) ?? Buffer.alloc(0),
    first.get(TLV.publicKey) ?? Buffer.alloc(0),
  );
  const second = await ask([
    [TLV.state, Buffer.from([3])],
    [TLV.publicKey, publicKey],
    [TLV.proof, proof],
  ]);
  const answer = second.get(TLV.proof);
  if (
    answer?.length !== expected.length ||
    !timingSafeEqual(answer, expected)
  ) {
    throw new DesktopError(
      'SPEAKER_PAIRING',
      'Das Gerät hat sich nicht ausweisen können.',
      403,
    );
  }
  return key;
}

function deriveKey(secret: Buffer, salt: string, info: string): Buffer {
  return Buffer.from(hkdfSync('sha512', secret, salt, info, 32));
}

const TAG_BYTES = 16;
const MAX_BLOCK = 1024;

function counterNonce(counter: bigint): Buffer {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64LE(counter, 4);
  return nonce;
}

/**
 * Electron bringt ChaCha20-Poly1305 anders als Node nicht mit, deshalb rechnet
 * hier eine eigene Bibliothek.
 */
export function seal(
  key: Buffer,
  nonce: Buffer,
  data: Buffer,
  aad: Buffer,
): Buffer {
  return Buffer.from(chacha20poly1305(key, nonce, aad).encrypt(data));
}

export function unseal(
  key: Buffer,
  nonce: Buffer,
  data: Buffer,
  aad: Buffer,
): Buffer {
  return Buffer.from(chacha20poly1305(key, nonce, aad).decrypt(data));
}

/** Verschlüsselt in Blöcken; jeder Block zählt seinen eigenen Zähler hoch. */
export function channelCipher(
  writeKey: Buffer,
  readKey: Buffer,
): ChannelCipher {
  let written = 0n;
  let readCount = 0n;
  let rest: Buffer = Buffer.alloc(0);
  return {
    encrypt: (data) => {
      const blocks: Buffer[] = [];
      for (let at = 0; at < data.length; at += MAX_BLOCK) {
        const block = data.subarray(at, at + MAX_BLOCK);
        const length = Buffer.alloc(2);
        length.writeUInt16LE(block.length);
        blocks.push(
          length,
          seal(writeKey, counterNonce(written), block, length),
        );
        written += 1n;
      }
      return Buffer.concat(blocks);
    },
    decrypt: (data) => {
      rest = Buffer.concat([rest, data]);
      const blocks: Buffer[] = [];
      while (rest.length >= 2) {
        const end = 2 + rest.readUInt16LE(0) + TAG_BYTES;
        if (rest.length < end) break;
        blocks.push(
          unseal(
            readKey,
            counterNonce(readCount),
            rest.subarray(2, end),
            rest.subarray(0, 2),
          ),
        );
        readCount += 1n;
        rest = rest.subarray(end);
      }
      return Buffer.concat(blocks);
    },
  };
}

export function controlCipher(key: Buffer): ChannelCipher {
  return channelCipher(
    deriveKey(key, 'Control-Salt', 'Control-Write-Encryption-Key'),
    deriveKey(key, 'Control-Salt', 'Control-Read-Encryption-Key'),
  );
}

/** Der Rückkanal: Hier fragt das Gerät, und die Richtungen sind vertauscht. */
export function eventCipher(key: Buffer): ChannelCipher {
  return channelCipher(
    deriveKey(key, 'Events-Salt', 'Events-Read-Encryption-Key'),
    deriveKey(key, 'Events-Salt', 'Events-Write-Encryption-Key'),
  );
}
