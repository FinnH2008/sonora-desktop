/**
 * Cast-Geräte als Lautsprecher. Dieselbe Schnittstelle wie der UPnP-Steuerpunkt,
 * damit Fernbedienung, Warteschlange und Wecker nichts Neues lernen müssen.
 */
import crypto from 'node:crypto';
import {
  NotFoundError,
  type UpnpRendererDevice,
  type UpnpRendererStatus,
  UpstreamError,
  ValidationError,
} from '@sonora/core';
import type { FastifyBaseLogger } from 'fastify';
import {
  isPrivateLanIpv4,
  pickNextQueueIndex,
  type UpnpCastMediaPayload,
  type UpnpControlPoint,
} from '../upnp-control-point.js';
import {
  type CastConnection,
  type CastPayload,
  openCastConnection,
} from './connection.js';
import { discoverCastDevices, type FoundCastDevice } from './mdns.js';
import type { CastMediaLinks } from './media-links.js';
import { CAST_NS } from './protocol.js';

export const CAST_ID_PREFIX = 'cast-';
export const CAST_LOCATION_PREFIX = 'cast://';
/** Der eingebaute Standard-Empfänger, den jedes Cast-Gerät mitbringt. */
const RECEIVER_APP = 'CC1AD845';
const DEFAULT_PORT = 8009;
const IDLE_CLOSE_MS = 90_000;

export interface ChromecastControlPointOptions {
  links: CastMediaLinks;
  logger?: FastifyBaseLogger | undefined;
  discover?: ((timeoutMs: number) => Promise<FoundCastDevice[]>) | undefined;
  interfaces?: (() => readonly string[]) | undefined;
  timeoutMs?: number | undefined;
  /** Only for tests with a fake device on 127.0.0.1. */
  allowLoopback?: boolean | undefined;
}

interface Queue {
  items: UpnpCastMediaPayload[];
  index: number;
  revision: string;
  nextIndex: number | null;
  repeat: 'off' | 'all' | 'one';
  shuffle: boolean;
  stopAfterTrack: boolean;
  hasEnded: boolean;
}

interface Speaker {
  device: UpnpRendererDevice;
  port: number;
  connection: CastConnection | null;
  connecting: Promise<CastConnection> | null;
  /** Laufender Empfänger: Ziel für Medienbefehle. */
  transportId: string | null;
  sessionId: string | null;
  mediaSessionId: number | null;
  playerState: string;
  positionSec: number;
  durationSec: number;
  volume: number | null;
  muted: boolean | null;
  current: UpnpCastMediaPayload | null;
  queue: Queue | null;
  sleep: { timer: ReturnType<typeof setTimeout>; endsAtMs: number } | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  lock: Promise<unknown>;
}

function asRecord(value: unknown): CastPayload {
  return value !== null && typeof value === 'object'
    ? (value as CastPayload)
    : {};
}

function firstOf(value: unknown): CastPayload | null {
  return Array.isArray(value) && value.length > 0 ? asRecord(value[0]) : null;
}

/** `cast://192.168.1.20` oder nur die Adresse, mit oder ohne Port. */
export function parseCastAddress(
  raw: string,
  allowLoopback = false,
): { address: string; port: number } {
  const text = raw.trim().replace(CAST_LOCATION_PREFIX, '');
  const [address = '', portText, ...rest] = text.split(':');
  const port = portText === undefined ? DEFAULT_PORT : Number(portText);
  if (
    rest.length > 0 ||
    !isPrivateLanIpv4(address, allowLoopback) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new ValidationError(
      'Bitte eine Adresse aus dem Heimnetz angeben, zum Beispiel 192.168.1.20',
    );
  }
  return { address, port };
}

export function createChromecastControlPoint(
  options: ChromecastControlPointOptions,
): UpnpControlPoint {
  const timeoutMs = options.timeoutMs ?? 8_000;
  const allowLoopback = options.allowLoopback ?? false;
  const speakers = new Map<string, Speaker>();
  let lastScanAt: string | null = null;
  let closed = false;

  function add(
    address: string,
    port: number,
    name: string,
    model: string | null,
  ): UpnpRendererDevice {
    const id = `${CAST_ID_PREFIX}${address.replaceAll('.', '-')}-${String(port)}`;
    const device: UpnpRendererDevice = {
      id,
      udn: id,
      friendlyName: name,
      manufacturer: 'Google Cast',
      modelName: model,
      modelDescription: null,
      modelNumber: null,
      ipAddress: address,
      profile: 'chromecast',
      profileLabel: 'Chromecast',
      supportsVolume: true,
      supportsMute: true,
      supportsSeek: true,
      iconUrl: null,
      lastSeenAt: new Date().toISOString(),
    };
    const known = speakers.get(id);
    if (known) {
      known.device = device;
    } else {
      speakers.set(id, {
        device,
        port,
        connection: null,
        connecting: null,
        transportId: null,
        sessionId: null,
        mediaSessionId: null,
        playerState: 'IDLE',
        positionSec: 0,
        durationSec: 0,
        volume: null,
        muted: null,
        current: null,
        queue: null,
        sleep: null,
        idleTimer: null,
        lock: Promise.resolve(),
      });
    }
    return device;
  }

  function speakerOrThrow(id: string): Speaker {
    const speaker = speakers.get(id);
    if (!speaker) throw new NotFoundError('Cast-Gerät nicht gefunden');
    return speaker;
  }

  function withLock<T>(speaker: Speaker, task: () => Promise<T>): Promise<T> {
    const run = speaker.lock.catch(() => undefined).then(task);
    speaker.lock = run.catch(() => undefined);
    return run;
  }

  function dropSession(speaker: Speaker): void {
    speaker.transportId = null;
    speaker.sessionId = null;
    speaker.mediaSessionId = null;
    speaker.playerState = 'IDLE';
    speaker.positionSec = 0;
  }

  function readReceiver(speaker: Speaker, payload: CastPayload): void {
    const status = asRecord(payload.status);
    const volume = asRecord(status.volume);
    if (typeof volume.level === 'number') {
      speaker.volume = Math.round(volume.level * 100);
    }
    if (typeof volume.muted === 'boolean') speaker.muted = volume.muted;
    const apps = Array.isArray(status.applications)
      ? status.applications.map(asRecord)
      : [];
    const ours = apps.find((app) => app.appId === RECEIVER_APP);
    if (!ours || typeof ours.transportId !== 'string') {
      // Another app took over, or the receiver was closed on the device.
      if (speaker.transportId) {
        dropSession(speaker);
        if (apps.length > 0) speaker.queue = null;
      }
      return;
    }
    if (speaker.transportId !== ours.transportId) {
      speaker.transportId = ours.transportId;
      speaker.mediaSessionId = null;
      speaker.connection?.send(ours.transportId, CAST_NS.connection, {
        type: 'CONNECT',
      });
    }
    speaker.sessionId =
      typeof ours.sessionId === 'string' ? ours.sessionId : null;
  }

  function readMedia(speaker: Speaker, payload: CastPayload): void {
    const status = firstOf(payload.status);
    if (!status) return;
    const id = status.mediaSessionId;
    if (typeof id !== 'number') return;
    const isEnd = status.playerState === 'IDLE';
    // Late news about an earlier title must not move the queue.
    if (isEnd && speaker.mediaSessionId !== id) return;
    speaker.mediaSessionId = id;
    speaker.playerState =
      typeof status.playerState === 'string' ? status.playerState : 'IDLE';
    if (typeof status.currentTime === 'number') {
      speaker.positionSec = status.currentTime;
    }
    const media = asRecord(status.media);
    if (typeof media.duration === 'number') {
      speaker.durationSec = media.duration;
    }
    if (isEnd && status.idleReason === 'FINISHED') {
      speaker.mediaSessionId = null;
      void withLock(speaker, () => advance(speaker)).catch((err: unknown) => {
        options.logger?.warn(
          { err, rendererId: speaker.device.id },
          'Cast: nächster Titel ließ sich nicht starten',
        );
      });
    }
  }

  function armIdleClose(speaker: Speaker): void {
    if (speaker.idleTimer) clearTimeout(speaker.idleTimer);
    speaker.idleTimer = setTimeout(() => {
      const isBusy =
        speaker.queue !== null && !speaker.queue.hasEnded
          ? true
          : speaker.playerState === 'PLAYING';
      if (isBusy) armIdleClose(speaker);
      else speaker.connection?.close();
    }, IDLE_CLOSE_MS);
    speaker.idleTimer.unref();
  }

  async function connect(speaker: Speaker): Promise<CastConnection> {
    if (closed) throw new UpstreamError('Der Server wird gerade beendet');
    armIdleClose(speaker);
    if (speaker.connection?.isOpen) return speaker.connection;
    speaker.connecting ??= (async () => {
      const connection = await openCastConnection({
        host: speaker.device.ipAddress,
        port: speaker.port,
        timeoutMs,
        onEvent: (message, payload) => {
          if (payload.type === 'RECEIVER_STATUS') {
            readReceiver(speaker, payload);
          } else if (payload.type === 'MEDIA_STATUS') {
            readMedia(speaker, payload);
          } else if (
            message.namespace === CAST_NS.connection &&
            payload.type === 'CLOSE' &&
            message.sourceId === speaker.transportId
          ) {
            dropSession(speaker);
          }
        },
        onClose: () => {
          speaker.connection = null;
          dropSession(speaker);
        },
      });
      speaker.connection = connection;
      readReceiver(
        speaker,
        await connection.request('receiver-0', CAST_NS.receiver, {
          type: 'GET_STATUS',
        }),
      );
      return connection;
    })().finally(() => {
      speaker.connecting = null;
    });
    return speaker.connecting;
  }

  async function launch(speaker: Speaker): Promise<CastConnection> {
    const connection = await connect(speaker);
    if (speaker.transportId) return connection;
    const answer = await connection.request('receiver-0', CAST_NS.receiver, {
      type: 'LAUNCH',
      appId: RECEIVER_APP,
    });
    readReceiver(speaker, answer);
    // The app may need a moment until it shows up in the status.
    for (let attempt = 0; attempt < 20 && !speaker.transportId; attempt += 1) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 250).unref();
      });
      readReceiver(
        speaker,
        await connection.request('receiver-0', CAST_NS.receiver, {
          type: 'GET_STATUS',
        }),
      );
    }
    if (!speaker.transportId) {
      throw new UpstreamError(
        'Auf dem Cast-Gerät ließ sich der Player nicht starten',
      );
    }
    return connection;
  }

  /** Aus der Adresse für Lautsprecher wird eine mit eigenem Schlüssel. */
  function castUrls(payload: UpnpCastMediaPayload): {
    media: string;
    cover: string | null;
  } {
    const source = new URL(payload.streamUrl);
    const base = `${source.origin}/cast`;
    const media = payload.radioStationId
      ? options.links.create({
          kind: 'radio',
          stationId: payload.radioStationId,
        })
      : options.links.create({
          kind: 'track',
          trackId: payload.trackId ?? '',
          format: source.searchParams.get('format') === 'mp3' ? 'mp3' : 'raw',
        });
    const art = payload.artUrl
      ? /\/dlna\/cover\/([^/?]+)\.jpg$/.exec(payload.artUrl)?.[1]
      : undefined;
    const cover = art
      ? `${base}/cover/${options.links.create({ kind: 'cover', entityId: decodeURIComponent(art) })}`
      : (payload.artUrl ?? null);
    return { media: `${base}/media/${media}`, cover };
  }

  async function load(
    speaker: Speaker,
    payload: UpnpCastMediaPayload,
    autoPlay: boolean,
    positionSec = 0,
  ): Promise<void> {
    const connection = await launch(speaker);
    const transportId = speaker.transportId ?? '';
    const urls = castUrls(payload);
    speaker.current = payload;
    speaker.mediaSessionId = null;
    speaker.positionSec = positionSec;
    speaker.durationSec = payload.durationSec ?? 0;
    const answer = await connection.request(transportId, CAST_NS.media, {
      type: 'LOAD',
      sessionId: speaker.sessionId,
      autoplay: autoPlay,
      currentTime: positionSec,
      media: {
        contentId: urls.media,
        contentType: payload.mimeType,
        streamType: payload.isLiveRadio ? 'LIVE' : 'BUFFERED',
        ...(payload.durationSec ? { duration: payload.durationSec } : {}),
        metadata: {
          metadataType: 3,
          title: payload.title,
          artist: payload.artist ?? '',
          albumName: payload.album ?? '',
          images: urls.cover ? [{ url: urls.cover }] : [],
        },
      },
    });
    if (answer.type !== 'MEDIA_STATUS') {
      throw new UpstreamError(
        'Das Cast-Gerät konnte den Titel nicht laden, erreicht es den Server?',
      );
    }
    readMedia(speaker, answer);
  }

  async function playIndex(
    speaker: Speaker,
    queue: Queue,
    index: number,
    autoPlay = true,
    positionSec = 0,
  ): Promise<void> {
    const item = queue.items[index];
    if (!item) throw new ValidationError('Kein Titel an dieser Stelle');
    await load(speaker, item, autoPlay, positionSec);
    queue.index = index;
    queue.nextIndex = pickNextQueueIndex(queue);
    queue.hasEnded = false;
  }

  async function advance(speaker: Speaker): Promise<void> {
    const queue = speaker.queue;
    if (!queue) return;
    if (queue.nextIndex === null) {
      queue.hasEnded = true;
      queue.stopAfterTrack = false;
      return;
    }
    await playIndex(speaker, queue, queue.nextIndex);
  }

  async function mediaCommand(
    speaker: Speaker,
    type: 'PLAY' | 'PAUSE' | 'STOP' | 'SEEK',
    extra: CastPayload = {},
  ): Promise<void> {
    const connection = await connect(speaker);
    if (!speaker.transportId || speaker.mediaSessionId === null) {
      throw new ValidationError(
        'Auf diesem Gerät ist aktuell kein Medium geladen, sende zuerst einen Titel oder Radiosender.',
      );
    }
    readMedia(
      speaker,
      await connection.request(speaker.transportId, CAST_NS.media, {
        type,
        mediaSessionId: speaker.mediaSessionId,
        ...extra,
      }),
    );
  }

  async function stopReceiver(speaker: Speaker): Promise<void> {
    speaker.queue = null;
    speaker.current = null;
    const connection = await connect(speaker);
    if (!speaker.sessionId) return;
    readReceiver(
      speaker,
      await connection.request('receiver-0', CAST_NS.receiver, {
        type: 'STOP',
        sessionId: speaker.sessionId,
      }),
    );
    dropSession(speaker);
  }

  function clearSleep(speaker: Speaker): void {
    if (speaker.sleep) clearTimeout(speaker.sleep.timer);
    speaker.sleep = null;
  }

  async function getStatus(rendererId: string): Promise<UpnpRendererStatus> {
    const speaker = speakerOrThrow(rendererId);
    const connection = await connect(speaker);
    if (speaker.transportId) {
      const answer = await connection.request(
        speaker.transportId,
        CAST_NS.media,
        { type: 'GET_STATUS' },
      );
      readMedia(speaker, answer);
    }
    const queue = speaker.queue;
    const current = speaker.current;
    const isLoaded =
      speaker.transportId !== null && speaker.mediaSessionId !== null;
    const state = !isLoaded
      ? current
        ? 'STOPPED'
        : 'NO_MEDIA_PRESENT'
      : speaker.playerState === 'PLAYING'
        ? 'PLAYING'
        : speaker.playerState === 'PAUSED'
          ? 'PAUSED_PLAYBACK'
          : speaker.playerState === 'BUFFERING'
            ? 'TRANSITIONING'
            : 'STOPPED';
    return {
      rendererId,
      transportState: state,
      volume: speaker.volume,
      muted: speaker.muted,
      positionSec: Math.floor(speaker.positionSec),
      durationSec: Math.round(speaker.durationSec),
      currentTitle: current?.title ?? null,
      currentArtist: current?.artist ?? null,
      currentAlbum: current?.album ?? null,
      currentArtUrl: current?.artUrl ?? null,
      currentUri: current?.streamUrl ?? null,
      queueIndex: queue?.index ?? null,
      queueLength: queue?.items.length ?? 0,
      queueRevision: queue?.revision ?? null,
      queueNextIndex: queue?.nextIndex ?? null,
      queueEnded: queue?.hasEnded ?? false,
      repeat: queue?.repeat ?? 'off',
      shuffle: queue?.shuffle ?? false,
      radioStationId: current?.radioStationId ?? null,
      sleepMode: speaker.sleep
        ? 'timed'
        : queue?.stopAfterTrack
          ? 'end-of-track'
          : 'off',
      sleepRemainingSec: speaker.sleep
        ? Math.max(0, Math.ceil((speaker.sleep.endsAtMs - Date.now()) / 1000))
        : null,
      sound: null,
      updatedAt: new Date().toISOString(),
    };
  }

  const point: UpnpControlPoint = {
    listRenderers() {
      return {
        renderers: Array.from(speakers.values(), (s) => s.device).sort((a, b) =>
          a.friendlyName.localeCompare(b.friendlyName),
        ),
        lastScanAt,
      };
    },

    async discoverRenderers() {
      const found = await (
        options.discover ??
        ((ms: number) => discoverCastDevices(options.interfaces?.() ?? [], ms))
      )(2_000);
      for (const device of found) {
        if (isPrivateLanIpv4(device.address, allowLoopback)) {
          add(device.address, device.port, device.name, device.model);
        }
      }
      lastScanAt = new Date().toISOString();
      return point.listRenderers();
    },

    async registerRendererByLocation(location, name) {
      const { address, port } = parseCastAddress(location, allowLoopback);
      const id = `${CAST_ID_PREFIX}${address.replaceAll('.', '-')}-${String(port)}`;
      const known = speakers.get(id);
      return add(
        address,
        port,
        name ?? known?.device.friendlyName ?? `Chromecast (${address})`,
        known?.device.modelName ?? null,
      );
    },

    getRendererLocation(rendererId) {
      const speaker = speakers.get(rendererId);
      return speaker
        ? `${CAST_LOCATION_PREFIX}${speaker.device.ipAddress}:${String(speaker.port)}`
        : null;
    },

    getStatus,

    async castMedia(rendererId, payload) {
      const speaker = speakerOrThrow(rendererId);
      await withLock(speaker, async () => {
        speaker.queue = null;
        await load(speaker, payload, payload.autoPlay !== false);
      });
      return getStatus(rendererId);
    },

    async castQueue(rendererId, items, autoPlay = true, opts = {}) {
      const speaker = speakerOrThrow(rendererId);
      if (items.length === 0) {
        throw new ValidationError('Mindestens ein Titel ist erforderlich');
      }
      const start = Math.min(opts.startIndex ?? 0, items.length - 1);
      const queue: Queue = {
        items: [...items],
        index: start,
        revision: crypto.randomUUID(),
        nextIndex: null,
        repeat: opts.repeat ?? 'off',
        shuffle: opts.shuffle ?? false,
        stopAfterTrack: false,
        hasEnded: false,
      };
      await withLock(speaker, async () => {
        speaker.queue = null;
        await playIndex(speaker, queue, start, autoPlay, opts.positionSec);
        speaker.queue = queue;
      });
      return {
        status: await getStatus(rendererId),
        queuedCount: items.length,
        nextQueued: false,
      };
    },

    async updateQueue(rendererId, items, opts) {
      const speaker = speakerOrThrow(rendererId);
      const wanted = items[opts.currentIndex];
      if (!wanted) {
        throw new ValidationError(
          'Kein Titel an dieser Stelle der Warteschlange',
        );
      }
      const queue = speaker.queue;
      if (!queue || queue.items[queue.index]?.streamUrl !== wanted.streamUrl) {
        const { status } = await point.castQueue(rendererId, items, true, {
          startIndex: opts.currentIndex,
          repeat: opts.repeat,
          shuffle: opts.shuffle,
        });
        return status;
      }
      queue.items = [...items];
      queue.index = opts.currentIndex;
      queue.repeat = opts.repeat;
      queue.shuffle = opts.shuffle;
      queue.revision = crypto.randomUUID();
      queue.nextIndex = pickNextQueueIndex(queue);
      return getStatus(rendererId);
    },

    getQueue(rendererId) {
      const queue = speakers.get(rendererId)?.queue;
      return queue
        ? {
            revision: queue.revision,
            currentIndex: queue.index,
            trackIds: queue.items.map((item) => item.trackId ?? ''),
          }
        : null;
    },

    async sendCommand(rendererId, cmd) {
      const speaker = speakerOrThrow(rendererId);
      await withLock(speaker, async () => {
        const queue = speaker.queue;
        switch (cmd.command) {
          case 'play':
            if (queue?.hasEnded) await playIndex(speaker, queue, queue.index);
            else await mediaCommand(speaker, 'PLAY');
            break;
          case 'pause':
            await mediaCommand(speaker, 'PAUSE');
            break;
          case 'stop':
            await mediaCommand(speaker, 'STOP');
            speaker.mediaSessionId = null;
            break;
          case 'next': {
            if (!queue) {
              throw new ValidationError('Hier läuft keine Warteschlange');
            }
            const following =
              queue.shuffle && queue.nextIndex !== null
                ? queue.nextIndex
                : queue.index + 1;
            const target =
              following >= queue.items.length && queue.repeat !== 'off'
                ? 0
                : following;
            if (target >= queue.items.length) {
              throw new ValidationError(
                'Kein weiterer Titel in der Warteschlange',
              );
            }
            await playIndex(speaker, queue, target);
            break;
          }
          case 'previous':
            if (!queue) {
              await mediaCommand(speaker, 'SEEK', { currentTime: 0 });
            } else {
              await playIndex(
                speaker,
                queue,
                queue.index > 0 && speaker.positionSec <= 3
                  ? queue.index - 1
                  : queue.index,
              );
            }
            break;
          case 'seek':
            await mediaCommand(speaker, 'SEEK', {
              currentTime: cmd.positionSec,
            });
            break;
          case 'jump':
            if (!queue) {
              throw new ValidationError(
                'Auf diesem Gerät liegt keine Warteschlange',
              );
            }
            await playIndex(speaker, queue, cmd.index);
            break;
          case 'mode':
            if (queue) {
              queue.repeat = cmd.repeat;
              queue.shuffle = cmd.shuffle;
              queue.nextIndex = pickNextQueueIndex(queue);
            }
            break;
          case 'sleep':
            if (cmd.mode === 'timed' && cmd.minutes === undefined) {
              throw new ValidationError('Dem Schlaf-Timer fehlt die Dauer');
            }
            if (cmd.mode === 'end-of-track' && !queue) {
              throw new ValidationError(
                'Hier läuft kein Titel, an dessen Ende Schluss sein könnte',
              );
            }
            clearSleep(speaker);
            if (cmd.mode === 'timed') {
              const delay = (cmd.minutes ?? 0) * 60_000;
              const timer = setTimeout(() => {
                speaker.sleep = null;
                void withLock(speaker, () => stopReceiver(speaker)).catch(
                  (err: unknown) => {
                    options.logger?.warn(
                      { err, rendererId },
                      'Cast: Schlaf-Timer ohne Wirkung',
                    );
                  },
                );
              }, delay);
              timer.unref();
              speaker.sleep = { timer, endsAtMs: Date.now() + delay };
            }
            if (queue) {
              queue.stopAfterTrack = cmd.mode === 'end-of-track';
              queue.nextIndex = pickNextQueueIndex(queue);
            }
            break;
          case 'sound':
            throw new ValidationError('Dieser Lautsprecher kennt keine Filter');
          case 'release':
            clearSleep(speaker);
            await stopReceiver(speaker);
            break;
          case 'volume':
          case 'mute': {
            const connection = await connect(speaker);
            readReceiver(
              speaker,
              await connection.request('receiver-0', CAST_NS.receiver, {
                type: 'SET_VOLUME',
                volume:
                  cmd.command === 'volume'
                    ? { level: cmd.volume / 100 }
                    : { muted: cmd.muted },
              }),
            );
            break;
          }
        }
      });
      return getStatus(rendererId);
    },

    close() {
      closed = true;
      for (const speaker of speakers.values()) {
        clearSleep(speaker);
        if (speaker.idleTimer) clearTimeout(speaker.idleTimer);
        speaker.connection?.close();
      }
    },
  };
  return point;
}
