import { randomBytes, randomUUID } from 'node:crypto';
import net from 'node:net';
import { DesktopError } from '../errors.js';
import { FRAMES_PER_PACKET, SAMPLE_RATE } from './alac.js';
import { encodeTrackInfo } from './dmap.js';
import { controlCipher, eventCipher, pairTransient, seal } from './pairing.js';
import { decodePlist, encodePlist, type PlistValue } from './plist.js';
import { type RtspResponse, RtspClient } from './rtsp.js';
import {
  type SpeakerSession,
  type SpeakerTarget,
  toDecibel,
} from './session.js';
import { LATENCY_FRAMES } from './stream.js';
import { rtpHeader, SpeakerPorts, syncPacket } from './udp.js';

const FEEDBACK_MS = 2000;
const ALAC_44100_16_2 = 0x40000;
const PLIST = 'application/x-apple-binary-plist';

function field(value: PlistValue | null | undefined, name: string) {
  return typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !Buffer.isBuffer(value)
    ? value[name]
    : undefined;
}

function portOf(value: PlistValue | null | undefined, name: string): number {
  const port = field(value, name);
  return typeof port === 'number' ? port : 0;
}

/** Das Gerät meldet hier Tastendrücke; wir bestätigen sie nur. */
function answerEvents(host: string, port: number, key: Buffer): net.Socket {
  const socket = net.connect({ host, port });
  const cipher = eventCipher(key);
  let text: Buffer = Buffer.alloc(0);
  socket.on('error', () => undefined);
  socket.on('data', (data) => {
    try {
      text = Buffer.concat([text, cipher.decrypt(data)]);
      for (;;) {
        const split = text.indexOf('\r\n\r\n');
        if (split < 0) return;
        const head = text.toString('utf8', 0, split);
        const length = Number(/content-length:\s*(\d+)/i.exec(head)?.[1] ?? 0);
        const end = split + 4 + length;
        if (text.length < end) return;
        text = text.subarray(end);
        const sequence = /cseq:\s*(\d+)/i.exec(head)?.[1] ?? '0';
        socket.write(
          cipher.encrypt(
            Buffer.from(
              `RTSP/1.0 200 OK\r\nServer: AirTunes/550.10\r\nContent-Length: 0\r\nCSeq: ${sequence}\r\n\r\n`,
            ),
          ),
        );
      }
    } catch {
      socket.destroy();
    }
  });
  return socket;
}

/** Das neuere AirPlay von HomePod, Apple TV und vielen Fernsehern. */
export async function openAirPlay2(
  target: SpeakerTarget,
): Promise<SpeakerSession> {
  let closed = false;
  let ports: SpeakerPorts | null = null;
  let events: net.Socket | null = null;
  let feedback: NodeJS.Timeout | null = null;
  const release = () => {
    if (closed) return;
    closed = true;
    if (feedback) clearInterval(feedback);
    events?.destroy();
    ports?.close();
  };
  const rtsp = await RtspClient.connect(
    target.host,
    target.port,
    target.password,
    () => {
      const wasOpen = !closed;
      release();
      if (wasOpen) target.onClose();
    },
  );
  const uri = `rtsp://${rtsp.localAddress}/${String(randomBytes(4).readUInt32BE())}`;

  const ask = async (
    method: string,
    headers: Record<string, string> = {},
    body: Buffer | null = null,
    path = uri,
  ): Promise<RtspResponse> => {
    const response = await rtsp.request(method, path, headers, body);
    if (response.status !== 200) {
      throw new DesktopError(
        response.status === 453 ? 'SPEAKER_BUSY' : 'SPEAKER_REFUSED',
        response.status === 453
          ? 'Der Lautsprecher spielt gerade für jemand anderen.'
          : `Der Lautsprecher hat abgelehnt (${method} ${String(response.status)}).`,
        502,
      );
    }
    return response;
  };

  try {
    const key = await pairTransient(rtsp, target.password);
    rtsp.secure(controlCipher(key));

    const opened = await SpeakerPorts.open(
      rtsp.remoteAddress,
      rtsp.localAddress,
    );
    ports = opened;
    const deviceId = rtsp.instance.slice(0, 12).replace(/..(?=.)/g, '$&:');
    const first = decodePlist(
      (
        await ask(
          'SETUP',
          { 'Content-Type': PLIST },
          encodePlist({
            deviceID: deviceId,
            macAddress: deviceId,
            sessionUUID: randomUUID().toUpperCase(),
            timingPort: opened.timingPort,
            timingProtocol: 'NTP',
            name: 'Sonora',
          }),
        )
      ).body,
    );
    const eventPort = portOf(first, 'eventPort');
    if (eventPort > 0) {
      events = answerEvents(rtsp.remoteAddress, eventPort, key);
    }
    await ask('RECORD');

    const audioKey = randomBytes(32);
    const second = decodePlist(
      (
        await ask(
          'SETUP',
          { 'Content-Type': PLIST },
          encodePlist({
            streams: [
              {
                type: 96,
                audioFormat: ALAC_44100_16_2,
                audioMode: 'default',
                controlPort: opened.controlPort,
                ct: 2,
                isMedia: true,
                latencyMax: LATENCY_FRAMES,
                latencyMin: 11_025,
                shk: audioKey,
                spf: FRAMES_PER_PACKET,
                sr: SAMPLE_RATE,
                supportsDynamicStreamID: false,
                streamConnectionID: randomBytes(4).readUInt32BE(),
              },
            ],
          }),
        )
      ).body,
    );
    const streams = field(second, 'streams');
    const stream = Array.isArray(streams) ? streams[0] : undefined;
    const audio = portOf(stream, 'dataPort');
    if (audio === 0) {
      throw new DesktopError(
        'SPEAKER_REFUSED',
        'Der Lautsprecher nimmt keinen Ton an.',
        502,
      );
    }
    opened.connect({
      audio,
      control: portOf(stream, 'controlPort'),
      timing: portOf(first, 'timingPort'),
    });

    const source = randomBytes(4).readUInt32BE();
    let isFirst = true;
    let sent = 0n;
    const parameters = (type: string, body: Buffer, timestamp?: number) =>
      ask(
        'SET_PARAMETER',
        {
          'Content-Type': type,
          ...(timestamp === undefined
            ? {}
            : { 'RTP-Info': `rtptime=${String(timestamp)}` }),
        },
        body,
      );
    const setVolume = async (volume: number) => {
      await parameters(
        'text/parameters',
        Buffer.from(`volume: ${toDecibel(volume)}\r\n`),
      );
    };
    await setVolume(target.volume);
    feedback = setInterval(() => {
      ask('POST', {}, null, '/feedback').catch(() => undefined);
    }, FEEDBACK_MS);

    return {
      setVolume,
      sendAudio: (packet) => {
        const header = rtpHeader(isFirst, packet, source);
        isFirst = false;
        const nonce = Buffer.alloc(12);
        nonce.writeBigUInt64LE(sent, 4);
        sent += 1n;
        opened.sendAudio(
          packet.sequence,
          Buffer.concat([
            header,
            seal(audioKey, nonce, packet.payload, header.subarray(4)),
            nonce.subarray(4),
          ]),
        );
      },
      sendSync: (position) => {
        opened.sendControl(syncPacket(position, isFirst));
      },
      flush: ({ sequence, timestamp }) => {
        isFirst = true;
        opened.forget();
        ask('FLUSH', {
          'RTP-Info': `seq=${String(sequence)};rtptime=${String(timestamp)}`,
        }).catch(() => undefined);
      },
      describe: async (track, artwork, timestamp) => {
        await parameters(
          'application/x-dmap-tagged',
          encodeTrackInfo(track),
          timestamp,
        ).catch(() => undefined);
        if (artwork) {
          await parameters(artwork.mime, artwork.data, timestamp).catch(
            () => undefined,
          );
        }
      },
      close: async () => {
        if (closed) return;
        await Promise.race([
          ask('TEARDOWN', { 'Content-Type': PLIST }, encodePlist({})).catch(
            () => undefined,
          ),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]);
        release();
        rtsp.close();
      },
    };
  } catch (error) {
    release();
    rtsp.close();
    throw error instanceof DesktopError
      ? error
      : new DesktopError(
          'SPEAKER_GONE',
          'Die Verbindung zum Lautsprecher ist abgebrochen.',
          502,
          { cause: error },
        );
  }
}
