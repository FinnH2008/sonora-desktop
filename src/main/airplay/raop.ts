import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { DesktopError } from '../errors.js';
import { FRAMES_PER_PACKET, SAMPLE_RATE } from './alac.js';
import { encodeTrackInfo } from './dmap.js';
import { type RtspResponse, RtspClient } from './rtsp.js';
import {
  type SpeakerSession,
  type SpeakerTarget,
  toDecibel,
} from './session.js';
import { rtpHeader, SpeakerPorts, syncPacket } from './udp.js';

const KEEP_ALIVE_MS = 20_000;

function readPort(transport: string, name: string): number {
  return Number(new RegExp(`${name}=(\\d+)`).exec(transport)?.[1] ?? 0);
}

/**
 * Das klassische AirPlay, wie AirPort Express, Verstärker und viele Boxen es
 * sprechen.
 */
export async function openRaop(
  target: SpeakerTarget & { needsAuthSetup: boolean },
): Promise<SpeakerSession> {
  let closed = false;
  let ports: SpeakerPorts | null = null;
  let keepAlive: NodeJS.Timeout | null = null;
  const release = () => {
    if (closed) return;
    closed = true;
    if (keepAlive) clearInterval(keepAlive);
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
  const session: Record<string, string> = {};

  const ask = async (
    method: string,
    headers: Record<string, string> = {},
    body: Buffer | null = null,
    path = uri,
  ): Promise<RtspResponse> => {
    const response = await rtsp.request(
      method,
      path,
      { ...session, ...headers },
      body,
    );
    if (response.status === 401) {
      throw new DesktopError(
        'SPEAKER_PASSWORD',
        target.password === null
          ? 'Dieser Lautsprecher will ein Passwort.'
          : 'Das Passwort stimmt nicht.',
        401,
      );
    }
    if (response.status === 403 || response.status === 470) {
      throw new DesktopError(
        'SPEAKER_PAIRING',
        'Dieses Gerät lässt nur gekoppelte Apple-Geräte zu.',
        403,
      );
    }
    if (response.status === 453) {
      throw new DesktopError(
        'SPEAKER_BUSY',
        'Der Lautsprecher spielt gerade für jemand anderen.',
        409,
      );
    }
    if (response.status !== 200) {
      throw new DesktopError(
        'SPEAKER_REFUSED',
        `Der Lautsprecher hat abgelehnt (${method} ${String(response.status)}).`,
        502,
      );
    }
    return response;
  };

  try {
    await ask('OPTIONS', {}, null, '*');
    if (target.needsAuthSetup) {
      // Manche Boxen wollen erst einen Schlüssel sehen, prüfen ihn aber nicht.
      const { publicKey } = generateKeyPairSync('x25519');
      const raw = publicKey
        .export({ type: 'spki', format: 'der' })
        .subarray(-32);
      await ask(
        'POST',
        { 'Content-Type': 'application/octet-stream' },
        Buffer.concat([Buffer.from([1]), raw]),
        '/auth-setup',
      );
    }
    const sdp = [
      'v=0',
      `o=iTunes ${uri.split('/').at(-1) ?? '0'} 0 IN IP4 ${rtsp.localAddress}`,
      's=iTunes',
      `c=IN IP4 ${rtsp.remoteAddress}`,
      't=0 0',
      'm=audio 0 RTP/AVP 96',
      'a=rtpmap:96 AppleLossless',
      `a=fmtp:96 ${String(FRAMES_PER_PACKET)} 0 16 40 10 14 2 255 0 0 ${String(SAMPLE_RATE)}`,
      '',
    ].join('\r\n');
    await ask(
      'ANNOUNCE',
      { 'Content-Type': 'application/sdp' },
      Buffer.from(sdp),
    );

    const opened = await SpeakerPorts.open(
      rtsp.remoteAddress,
      rtsp.localAddress,
    );
    ports = opened;
    const setup = await ask('SETUP', {
      Transport: `RTP/AVP/UDP;unicast;interleaved=0-1;mode=record;control_port=${String(opened.controlPort)};timing_port=${String(opened.timingPort)}`,
    });
    const transport = setup.headers.get('transport') ?? '';
    const audio = readPort(transport, 'server_port');
    if (audio === 0) {
      throw new DesktopError(
        'SPEAKER_REFUSED',
        'Der Lautsprecher nimmt keinen Ton an.',
        502,
      );
    }
    session.Session = setup.headers.get('session') ?? '1';
    opened.connect({
      audio,
      control: readPort(transport, 'control_port'),
      timing: readPort(transport, 'timing_port'),
    });
    await ask('RECORD', {
      Range: 'npt=0-',
      'RTP-Info': `seq=${String(target.start.sequence)};rtptime=${String(target.start.timestamp)}`,
    });

    const source = randomBytes(4).readUInt32BE();
    let isFirst = true;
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
    keepAlive = setInterval(() => {
      ask('OPTIONS', {}, null, '*').catch(() => undefined);
    }, KEEP_ALIVE_MS);

    return {
      setVolume,
      sendAudio: (packet) => {
        opened.sendAudio(
          packet.sequence,
          Buffer.concat([rtpHeader(isFirst, packet, source), packet.payload]),
        );
        isFirst = false;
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
        // Nicht jeder Lautsprecher hat eine Anzeige; ein Nein ist in Ordnung.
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
          ask('TEARDOWN').catch(() => undefined),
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
