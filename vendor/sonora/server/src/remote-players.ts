import crypto from 'node:crypto';
import type { ServerResponse } from 'node:http';
import {
  getUpnpRendererProfileLabel,
  NotFoundError,
  type RemotePlayerOrder,
  type RemotePlayerOrderMessage,
  type RemotePlayerReport,
  type UpnpRendererDevice,
  type UpnpRendererStatus,
  UpstreamError,
  ValidationError,
} from '@sonora/core';

/** What the hub needs to know about a title or station to describe it. */
export interface RemotePlayerCatalog {
  /** Null also for a title this user is not allowed to hear. */
  describeTrack(
    userId: string,
    trackId: string,
  ): {
    title: string;
    artist: string | null;
    album: string | null;
    durationSec: number;
  } | null;
  describeStation(stationId: string): { name: string } | null;
}

interface PendingOrder {
  resolve: (status: UpnpRendererStatus) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface RemotePlayer {
  id: string;
  userId: string;
  name: string;
  ipAddress: string;
  stream: ServerResponse | null;
  goneTimer: NodeJS.Timeout | null;
  report: RemotePlayerReport | null;
  reportedAtMs: number;
  /** The last sign of life, also a report that still needs its titles. */
  heardAtMs: number;
  /** Whether the sign-in that opened the stream still holds. */
  isSignedIn: () => boolean;
  queue: { revision: string; trackIds: string[] } | null;
  pending: Map<string, PendingOrder>;
}

const MAX_PLAYERS_PER_USER = 8;
const TICK_MS = 10_000;
/** A playing app reports every 15 s, so this long a silence means it is gone. */
const SILENT_AFTER_MS = 45_000;

/**
 * Sonora apps that offer themselves as a speaker to the other devices of the
 * same account. An app keeps an event stream open, receives orders on it and
 * reports what it plays. Everything lives in memory: After a restart of the
 * server the apps connect again on their own.
 */
export class RemotePlayerHub {
  private readonly players = new Map<string, RemotePlayer>();
  private readonly catalog: RemotePlayerCatalog;
  private readonly now: () => number;
  private readonly answerTimeoutMs: number;
  private readonly graceMs: number;
  private readonly tickTimer: NodeJS.Timeout;

  constructor(options: {
    catalog: RemotePlayerCatalog;
    now?: (() => number) | undefined;
    /** How long an app may take to carry out an order. */
    answerTimeoutMs?: number | undefined;
    /** How long a player stays listed while its connection is interrupted. */
    graceMs?: number | undefined;
  }) {
    this.catalog = options.catalog;
    this.now = options.now ?? Date.now;
    this.answerTimeoutMs = options.answerTimeoutMs ?? 6000;
    this.graceMs = options.graceMs ?? 12_000;
    this.tickTimer = setInterval(() => {
      this.tick();
    }, TICK_MS);
    this.tickTimer.unref();
  }

  /** The app `id` listens on this response from now on. */
  connect(app: {
    id: string;
    userId: string;
    name: string;
    ipAddress: string;
    stream: ServerResponse;
    isSignedIn: () => boolean;
  }): void {
    const key = keyOf(app.userId, app.id);
    const known = this.players.get(key);
    if (!known) {
      const count = [...this.players.values()].filter(
        ({ userId }) => userId === app.userId,
      ).length;
      if (count >= MAX_PLAYERS_PER_USER) {
        throw new ValidationError('Es sind schon zu viele Geräte verbunden');
      }
    }
    const player: RemotePlayer = known ?? {
      id: app.id,
      userId: app.userId,
      name: app.name,
      ipAddress: app.ipAddress,
      stream: null,
      goneTimer: null,
      report: null,
      reportedAtMs: 0,
      heardAtMs: 0,
      isSignedIn: app.isSignedIn,
      queue: null,
      pending: new Map(),
    };
    if (player.goneTimer) clearTimeout(player.goneTimer);
    player.goneTimer = null;
    const replaced = player.stream;
    player.name = app.name;
    player.ipAddress = app.ipAddress;
    player.stream = app.stream;
    player.isSignedIn = app.isSignedIn;
    player.heardAtMs = this.now();
    this.players.set(key, player);
    replaced?.end();

    app.stream.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    app.stream.write('event: hello\ndata: {}\n\n');

    const onGone = () => {
      if (player.stream !== app.stream) return;
      player.stream = null;
      this.failPending(player);
      if (!player.report) {
        this.players.delete(key);
        return;
      }
      player.goneTimer = setTimeout(() => {
        this.players.delete(key);
      }, this.graceMs);
      player.goneTimer.unref();
    };
    app.stream.on('close', onGone);
    app.stream.on('error', onGone);
  }

  /** The app says goodbye, so nobody has to wait for its connection to fail. */
  disconnect(userId: string, id: string): void {
    const player = this.players.get(keyOf(userId, id));
    if (player) this.remove(player)?.end();
  }

  /** Returns true when the titles belonging to this report are not known here. */
  report(userId: string, id: string, report: RemotePlayerReport): boolean {
    const player = this.find(userId, id);
    player.heardAtMs = this.now();
    if (report.queue) player.queue = report.queue;
    const needsQueue =
      report.queueRevision !== null &&
      report.queueRevision !== player.queue?.revision;
    if (needsQueue) return true;
    if (report.queueRevision === null) player.queue = null;
    player.report = report;
    player.reportedAtMs = this.now();
    const order = report.answers ? player.pending.get(report.answers) : null;
    if (order && report.answers) {
      player.pending.delete(report.answers);
      clearTimeout(order.timer);
      order.resolve(this.describe(player, report));
    }
    return false;
  }

  list(userId: string): UpnpRendererDevice[] {
    return [...this.players.values()]
      .filter((player) => player.userId === userId && player.report !== null)
      .sort((a, b) => a.name.localeCompare(b.name, 'de'))
      .map((player) => ({
        id: player.id,
        udn: `uuid:${player.id}`,
        friendlyName: player.name,
        manufacturer: 'Sonora',
        modelName: null,
        modelDescription: null,
        modelNumber: null,
        ipAddress: player.ipAddress,
        profile: 'sonora-app',
        profileLabel: getUpnpRendererProfileLabel('sonora-app'),
        supportsVolume: true,
        supportsMute: true,
        supportsSeek: true,
        iconUrl: null,
        lastSeenAt: new Date(player.reportedAtMs).toISOString(),
      }));
  }

  getStatus(userId: string, id: string): UpnpRendererStatus {
    const player = this.find(userId, id);
    if (!player.report) throw notFound();
    return this.describe(player, player.report);
  }

  getQueue(
    userId: string,
    id: string,
  ): { revision: string; currentIndex: number; trackIds: string[] } | null {
    const player = this.find(userId, id);
    const index = player.report?.queueIndex ?? null;
    return player.queue && index !== null
      ? { ...player.queue, currentIndex: index }
      : null;
  }

  /** Hands an order to the app and waits until it has carried it out. */
  order(
    userId: string,
    id: string,
    from: string,
    order: RemotePlayerOrder,
  ): Promise<UpnpRendererStatus> {
    const player = this.find(userId, id);
    const { stream } = player;
    if (!stream) {
      return Promise.reject(
        new UpstreamError(`${player.name} ist gerade nicht erreichbar`),
      );
    }
    const message: RemotePlayerOrderMessage = {
      id: crypto.randomUUID(),
      from,
      order,
    };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        player.pending.delete(message.id);
        // An unanswered order means a dead connection, unless the app has
        // opened a new one in the meantime.
        if (player.stream === stream) this.remove(player)?.destroy();
        reject(new UpstreamError(`${player.name} antwortet nicht`));
      }, this.answerTimeoutMs);
      player.pending.set(message.id, { resolve, reject, timer });
      stream.write(`event: order\ndata: ${JSON.stringify(message)}\n\n`);
    });
  }

  close(): void {
    clearInterval(this.tickTimer);
    for (const player of this.players.values()) this.remove(player)?.end();
  }

  /** Drops apps that may no longer listen or went silent, pings the others. */
  private tick(): void {
    for (const player of this.players.values()) {
      if (!player.isSignedIn()) {
        this.remove(player)?.end();
      } else if (
        player.report?.transportState === 'PLAYING' &&
        this.now() - player.heardAtMs > SILENT_AFTER_MS
      ) {
        this.remove(player)?.destroy();
      } else {
        player.stream?.write('event: ping\ndata: {}\n\n');
      }
    }
  }

  /** Forgets the app and hands back its stream for the caller to close. */
  private remove(player: RemotePlayer): ServerResponse | null {
    this.players.delete(keyOf(player.userId, player.id));
    if (player.goneTimer) clearTimeout(player.goneTimer);
    player.goneTimer = null;
    const { stream } = player;
    player.stream = null;
    this.failPending(player);
    return stream;
  }

  private find(userId: string, id: string): RemotePlayer {
    const player = this.players.get(keyOf(userId, id));
    if (!player) throw notFound();
    return player;
  }

  private failPending(player: RemotePlayer): void {
    const orders = [...player.pending.values()];
    player.pending.clear();
    for (const { reject, timer } of orders) {
      clearTimeout(timer);
      reject(new UpstreamError(`${player.name} ist gerade nicht erreichbar`));
    }
  }

  private describe(
    player: RemotePlayer,
    report: RemotePlayerReport,
  ): UpnpRendererStatus {
    const elapsedSec = Math.max(0, this.now() - player.reportedAtMs) / 1000;
    const isRunning =
      report.transportState === 'PLAYING' && player.stream !== null;
    const trackId =
      report.radioStationId === null && report.queueIndex !== null
        ? (player.queue?.trackIds[report.queueIndex] ?? null)
        : null;
    const track = trackId
      ? this.catalog.describeTrack(player.userId, trackId)
      : null;
    const station = report.radioStationId
      ? this.catalog.describeStation(report.radioStationId)
      : null;
    const durationSec = track?.durationSec ?? 0;
    const positionSec =
      report.positionSec + (isRunning ? elapsedSec * report.speed : 0);
    return {
      rendererId: player.id,
      transportState: report.transportState,
      volume: report.volume,
      muted: report.muted,
      positionSec: Math.floor(
        durationSec > 0 ? Math.min(positionSec, durationSec) : positionSec,
      ),
      durationSec,
      currentTitle: station?.name ?? track?.title ?? null,
      currentArtist: track?.artist ?? null,
      currentAlbum: track?.album ?? null,
      currentArtUrl: null,
      currentUri: report.radioStationId
        ? `sonora:radio:${encodeURIComponent(report.radioStationId)}`
        : trackId
          ? `sonora:track:${encodeURIComponent(trackId)}`
          : null,
      queueIndex: player.queue ? report.queueIndex : null,
      queueLength: player.queue?.trackIds.length ?? 0,
      queueRevision: player.queue?.revision ?? null,
      queueNextIndex: report.queueNextIndex,
      queueEnded: report.queueEnded,
      repeat: report.repeat,
      shuffle: report.shuffle,
      radioStationId: report.radioStationId,
      sleepMode: report.sleepMode,
      sleepRemainingSec:
        report.sleepRemainingSec === null
          ? null
          : Math.max(0, Math.ceil(report.sleepRemainingSec - elapsedSec)),
      sound: report.sound,
      updatedAt: new Date(this.now()).toISOString(),
    };
  }
}

function keyOf(userId: string, id: string): string {
  return `${userId} ${id}`;
}

function notFound(): NotFoundError {
  return new NotFoundError(
    'Dieses Gerät ist gerade nicht mit Sonora verbunden',
  );
}

/** A short name for the device behind a browser, for "iPhone steuert mit". */
export function nameSender(userAgent: string | undefined): string {
  const agent = userAgent ?? '';
  if (agent.includes('iPhone')) return 'iPhone';
  if (agent.includes('iPad')) return 'iPad';
  if (agent.includes('Android')) {
    return agent.includes('Mobile') ? 'Handy' : 'Tablet';
  }
  if (agent.includes('Macintosh')) return 'Mac';
  if (agent.includes('Windows')) return 'PC';
  return 'Browser';
}
