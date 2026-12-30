import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type CollectionKind,
  type DesktopEvent,
  type DesktopSettings,
  type DesktopState,
  type PlayerCommand,
  type PlayerReport,
  SILENCE,
  type UpdateState,
} from '../shared/state.js';
import { type DiscPlan, DiscPlanSchema } from '../shared/disc.js';
import { type AiModelId, isAiModelId } from '../shared/ai.js';
import { type LaunchLlamaFrom, OwnAi } from './ai/own-ai.js';
import { answerWithOwnAi, isAiRoute } from './ai/playlists.js';
import type { AiSources } from './ai/sources.js';
import { Speakers } from './airplay/speakers.js';
import type { LaunchBurner } from './burning/burner.js';
import { BurnStudio, type DiscSource } from './burning/studio.js';
import { findCover, type LookupSources } from './ripping/lookup.js';
import { Ripper } from './ripping/ripper.js';
import {
  RipAlbumSchema,
  RipSettingsSchema,
  type RipView,
} from '../shared/rip.js';
import { discoverServers } from './discovery.js';
import { Downloads, FAVORITES_ID } from './downloads.js';
import { DesktopError, OfflineError } from './errors.js';
import { errorResponse, json, serveFile } from './http.js';
import { Library } from './library.js';
import { LocalEngine, type LaunchEngine } from './local-engine.js';
import { OfflineCatalog } from './offline-api.js';
import { acceptOffline, deliverOutbox } from './outbox.js';
import { type FetchLike, findServer, ServerLink } from './server-link.js';
import type { SettingsStore } from './settings.js';

/** Was nur das Betriebssystem kann; in Tests ist es ein einfacher Ersatz. */
export interface Host {
  version: string;
  /** Name des Windows-Kontos, für die Begrüßung ohne Server. */
  userName: string;
  /** Name des Rechners, für die Geräteauswahl am Handy. */
  deviceName: string;
  pickFolder: (purpose: 'music' | 'audiobooks') => Promise<string | null>;
  launchEngine: LaunchEngine;
  /** `null`, wo es keinen Helfer zum Brennen gibt. */
  launchBurner: LaunchBurner | null;
  ffmpeg: string;
  /** Der Ordner „Musik“ von Windows. */
  musicDirectory: string;
  /** Wo Namen und Cover zu einer CD nachgeschlagen werden. */
  lookup: Omit<LookupSources, 'fetch'>;
  /** Ein Sprachmodell auf diesem Rechner; `null`, wo es keine Engine gibt. */
  ai: {
    launch: LaunchLlamaFrom;
    sources: AiSources;
    memoryBytes: number;
    hasOwnEngine: boolean;
    runtime: string | null;
  } | null;
  fetch: FetchLike;
  /** Verschlüsselt mit dem Windows-Konto; `null`, wenn das nicht geht. */
  seal: (secret: string) => string | null;
  unseal: (sealed: string) => string | null;
  applySettings: (settings: DesktopSettings) => void;
  onPlayer: (report: PlayerReport) => void;
  onTheme: (theme: 'dark' | 'light') => void;
  onState: (state: DesktopState) => void;
  /** Eine CD ist fertig; `isLast`, wenn keine weitere folgt. */
  onDisc: (title: string, isLast: boolean) => void;
  /** Druckt die Hülle oder sichert sie als PDF. */
  printSleeve: (discId: string, target: 'printer' | 'pdf') => Promise<void>;
  /** `null`, wenn sich diese Fassung nicht selbst erneuert. */
  update: {
    readonly state: UpdateState | null;
    look: () => void;
    /** Beendet die App, spielt die neue Fassung ein und startet sie. */
    install: () => void;
  } | null;
  /** Öffnet den kleinen Plattenspieler oder schließt ihn wieder. */
  toggleMini: () => void;
  showMain: () => void;
}

/** Leseantworten, die unterwegs noch einmal gebraucht werden. */
const REMEMBERED = [
  /^\/api\/auth\/(?:session|me)$/,
  /^\/healthz$/,
  /^\/api\/v1\/(?:libraries|favorites|ratings|audio-presets|history|galaxy|radio-stations|alarms)$/,
  /^\/api\/v1\/(?:history\/continue|discover\/hubs|player\/state|stats|scrobbling\/status|ai-playlists\/status)$/,
];
const MAX_REMEMBERED_BYTES = 8 * 1024 * 1024;
const MAX_KNOWN_SERVERS = 6;
const REFRESH_EVERY_MS = 30 * 60_000;
/** Mehrere Änderungen kurz nacheinander lösen nur einen Abgleich aus. */
const FOLLOW_AFTER_MS = 1200;
const COVER_FRESH_MS = 24 * 60 * 60_000;
const COVER_CACHE_BYTES = 300 * 1024 * 1024;

const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'content-type',
  'range',
  'if-range',
  'if-none-match',
];
/** Gehört nicht in die Oberfläche oder stimmt nach dem Entpacken nicht mehr. */
const DROPPED_RESPONSE_HEADERS = [
  'x-sonora-session',
  'set-cookie',
  'content-security-policy',
  'strict-transport-security',
  'connection',
  'transfer-encoding',
];

const COLLECTION_KINDS: readonly string[] = [
  'album',
  'playlist',
  'favorites',
  'track',
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Danach kommen andere Geräte zu Besuch: Gäste oder Lautsprecher. */
const NEEDS_HOME = /^\/api\/v1\/(?:jams|upnp|alarms|admin\/dlna)(?:\/|$)/;
const LOSSY_FORMATS = new Set(['aac', 'mp3', 'opus']);

function forwardedHeaders(request: Request): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return headers;
}

function returnedHeaders(response: Response): Headers {
  const headers = new Headers(response.headers);
  for (const name of DROPPED_RESPONSE_HEADERS) headers.delete(name);
  if (headers.has('content-encoding')) {
    headers.delete('content-encoding');
    headers.delete('content-length');
  }
  return headers;
}

function passOn(response: Response, headers: Headers): Response {
  return new Response(
    [101, 204, 205, 304].includes(response.status) ? null : response.body,
    { status: response.status, headers },
  );
}

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

/** Führt Server, Offline-Bibliothek und Oberfläche zusammen. */
export class Desktop {
  readonly link: ServerLink;
  private library: Library | null = null;
  private catalog: OfflineCatalog | null = null;
  private downloads: Downloads | null = null;
  private local: LocalEngine | null = null;
  private readonly speakers: Speakers;
  private readonly studio: BurnStudio;
  private readonly ripper: Ripper;
  private readonly ownAi: OwnAi | null;
  private player: PlayerReport = SILENCE;
  private isVisible = true;
  private token: string | null;
  /** Für diese Sitzung, falls Windows gerade nichts verschlüsseln kann. */
  private readonly parkedTokens = new Map<string, string>();
  private readonly listeners = new Set<(event: DesktopEvent) => void>();
  private readonly followTimers = new Map<CollectionKind, NodeJS.Timeout>();
  private stateTimer: NodeJS.Timeout | null = null;
  private readonly refreshTimer: NodeJS.Timeout;
  private freeBytes: number | null = null;
  private delivering = false;
  private readonly coverDir: string;

  constructor(
    private readonly directory: string,
    private readonly settings: SettingsStore,
    private readonly host: Host,
  ) {
    this.coverDir = path.join(directory, 'cover-cache');
    fs.mkdirSync(this.coverDir, { recursive: true });
    const { sealedToken } = settings.current;
    this.token = sealedToken ? host.unseal(sealedToken) : null;
    this.link = new ServerLink({
      fetch: host.fetch,
      getOrigin: () => settings.current.server?.origin ?? null,
      getToken: () => this.token,
      isOfflineChosen: () => settings.current.offlineChosen,
      onReachableChange: () => {
        this.connectionChanged();
      },
    });
    this.speakers = new Speakers(
      {
        read: (id) => settings.current.speakers[id] ?? null,
        write: (id, entry) => {
          settings.update({
            speakers: { ...settings.current.speakers, [id]: entry },
          });
        },
        seal: host.seal,
        unseal: host.unseal,
      },
      () => {
        this.scheduleState();
      },
    );
    this.studio = new BurnStudio({
      directory: path.join(directory, 'cds'),
      launchBurner: host.launchBurner,
      ffmpeg: host.ffmpeg,
      read: (address, signal) => this.readMusic(address, signal),
      getHome: () => {
        const { mode, server } = settings.current;
        return mode === 'local' ? 'local' : (server?.origin ?? '');
      },
      onChange: () => {
        this.scheduleState();
      },
      onDone: host.onDisc,
    });
    this.ripper = new Ripper({
      work: path.join(directory, 'einlesen'),
      engine: this.studio.burner,
      ffmpeg: host.ffmpeg,
      sources: this.lookupSources,
      getSettings: () => settings.current.rip,
      getDefaultFolder: () => this.defaultRipFolder,
      onChange: () => {
        this.scheduleState();
      },
      onDone: () => {
        void this.local?.call('rescan');
      },
    });
    this.ownAi = host.ai
      ? new OwnAi({
          ...host.ai,
          directory: path.join(directory, 'ki'),
          fetch: host.fetch,
          read: () => settings.current.ai,
          write: (choice) => {
            settings.update({ ai: { ...settings.current.ai, ...choice } });
          },
          onChange: () => {
            this.scheduleState();
          },
        })
      : null;
    this.openLibrary();
    this.refreshTimer = setInterval(() => {
      void this.downloads?.refresh();
    }, REFRESH_EVERY_MS);
    this.refreshTimer.unref();
    void this.trimCoverCache();
    if (settings.current.server) {
      void this.link.probe().then((alive) => {
        if (alive) this.connectionChanged();
      });
    }
  }

  get state(): DesktopState {
    const {
      server,
      user,
      knownServers,
      quality,
      closeToTray,
      autostart,
      autoUpdate,
      asSpeaker,
    } = this.settings.current;
    const connection = this.local ? 'online' : this.link.connection;
    const { deviceName } = this.host;
    return {
      version: this.host.version,
      local: this.local?.status.local ?? null,
      server: this.local ? null : server,
      knownServers: knownServers.map((known) => ({
        origin: known.origin,
        name: known.name,
        userName: known.user?.name ?? null,
      })),
      hasLocalMusic: this.hasLocalMusic,
      visible: this.isVisible,
      update: this.host.update?.state ?? null,
      connection,
      userName: this.local ? this.host.userName : (user?.name ?? null),
      deviceName,
      speakerOffer:
        asSpeaker && !this.local && user && connection === 'online'
          ? { id: this.settings.deviceId, name: deviceName }
          : null,
      collections:
        this.local?.status.collections ?? this.downloads?.views() ?? [],
      transfer: this.downloads?.transfer ?? {
        waiting: 0,
        paused: false,
        problem: null,
      },
      storage: {
        usedBytes: this.library?.usedBytes ?? 0,
        trackCount: this.library?.tracks.size ?? 0,
        ...this.local?.status.storage,
        freeBytes: this.freeBytes,
      },
      unsent: this.library?.outboxSize ?? 0,
      settings: { quality, closeToTray, autostart, autoUpdate, asSpeaker },
      speakers: {
        found: this.speakers.views(),
        searching: this.speakers.isSearching,
        active: this.speakers.isActive,
      },
      player: this.player,
      burner: this.studio.state,
      rip: this.ripView,
      ai: this.ownAi?.state ?? null,
    };
  }

  /** Wird gerade geschrieben? Dann wäre die CD beim Beenden verloren. */
  get isBurning(): boolean {
    return this.studio.isBusy;
  }

  private get lookupSources(): LookupSources {
    return { ...this.host.lookup, fetch: this.host.fetch as typeof fetch };
  }

  private get defaultRipFolder(): string {
    const [first] = this.local?.status.local?.folders ?? [];
    return first?.path ?? this.host.musicDirectory;
  }

  private get ripView(): RipView {
    const { rip, ripAgreed } = this.settings.current;
    return {
      job: this.ripper.state,
      settings: rip,
      isAgreed: ripAgreed,
      folder: rip.folder ?? this.defaultRipFolder,
    };
  }

  async close(): Promise<void> {
    clearInterval(this.refreshTimer);
    for (const timer of this.followTimers.values()) clearTimeout(timer);
    if (this.stateTimer) clearTimeout(this.stateTimer);
    this.ripper.close();
    this.studio.close();
    this.ownAi?.close();
    await this.leaveSpeakerList();
    this.link.dispose();
    await this.speakers.turnAllOff();
    await this.closeLibrary();
  }

  /** Dem Server Bescheid geben, damit kein Handy auf diesen PC wartet. */
  private async leaveSpeakerList(): Promise<void> {
    const offer = this.state.speakerOffer;
    if (!offer) return;
    await this.link
      .request(`/api/v1/remote-players/${encodeURIComponent(offer.id)}`, {
        method: 'DELETE',
        signal: AbortSignal.timeout(1000),
      })
      .catch(() => undefined);
  }

  /** Von außen: Etwas am Zustand hat sich geändert. */
  setVisible(isVisible: boolean): void {
    if (this.isVisible === isVisible) return;
    this.isVisible = isVisible;
    this.refresh();
  }

  refresh(): void {
    this.scheduleState();
  }

  sendCommand(command: PlayerCommand): void {
    this.emit({ type: 'player', command });
  }

  setOfflineChosen(chosen: boolean): void {
    if (this.settings.current.offlineChosen === chosen) return;
    this.settings.update({ offlineChosen: chosen });
    this.connectionChanged();
    if (!chosen) void this.link.probe();
  }

  /** Beantwortet jede Anfrage der Oberfläche, die keine Programmdatei ist. */
  async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/__desktop/')) {
        return await this.handleOwn(
          request,
          url.pathname.slice('/__desktop/'.length),
        );
      }
      return await this.handleApi(request, url);
    } catch (error) {
      if (error instanceof DesktopError) return errorResponse(error);
      if (request.signal.aborted) return json({}, 499);
      console.error('Anfrage fehlgeschlagen:', url.pathname, error);
      return errorResponse(
        new DesktopError(
          'DESKTOP_ERROR',
          'In der App ist etwas schiefgegangen. Versuch es noch einmal.',
          500,
        ),
      );
    }
  }

  // ---------------------------------------------------------------------------
  // Eigene Schnittstelle für Rahmen und Oberfläche
  // ---------------------------------------------------------------------------

  private async handleOwn(request: Request, route: string): Promise<Response> {
    if (request.method === 'GET') {
      if (route === 'state') {
        await this.measureDisk();
        this.scheduleState();
        return json(this.state);
      }
      if (route === 'events') return this.eventStream();
      if (route === 'offline-tracks') {
        return json({ ids: [...(this.library?.tracks.keys() ?? [])] });
      }
      if (route === 'cds') return json({ discs: this.studio.list() });
      if (route.startsWith('rip/cover/')) {
        return this.serveReleaseCover(route.slice('rip/cover/'.length));
      }
      if (route.startsWith('cds/cover/')) {
        return this.serveShelfCover(route.slice('cds/cover/'.length));
      }
      return json({}, 404);
    }
    if (route === 'speakers/audio') {
      this.speakers.push(Buffer.from(await request.arrayBuffer()));
      return new Response(null, { status: 204 });
    }
    if (route === 'speakers/artwork') {
      this.speakers.setArtwork({
        mime: 'image/jpeg',
        data: Buffer.from(await request.arrayBuffer()),
      });
      return new Response(null, { status: 204 });
    }
    const body: unknown = await request.json().catch(() => ({}));
    const data = isRecord(body) ? body : {};
    switch (route) {
      case 'connect':
        await this.connect(String(data.address ?? ''));
        return json(this.state);
      case 'disconnect':
        await this.disconnect();
        return json(this.state);
      case 'servers/remove':
        await this.removeServer(String(data.origin ?? ''));
        return json(this.state);
      case 'local/open':
        if (this.hasLocalMusic) await this.openLocal();
        return json(this.state);
      case 'update/look':
        this.host.update?.look();
        return json(this.state);
      case 'update/install':
        this.host.update?.install();
        return json({});
      case 'window/mini':
        this.host.toggleMini();
        return json({});
      case 'window/main':
        this.host.showMain();
        return json({});
      case 'folders/add':
        await this.addFolder();
        return json(this.state);
      case 'folders/pick':
        return json({ path: await this.host.pickFolder('audiobooks') });
      case 'folders/remove':
        await this.local?.call('removeFolder', String(data.path ?? ''));
        return json(this.state);
      case 'folders/rescan':
        await this.local?.call('rescan');
        return json(this.state);
      case 'discover':
        return json({ servers: await discoverServers(this.host.fetch) });
      case 'retry':
        this.local?.retry();
        await this.link.probe();
        return json(this.state);
      case 'offline':
        this.setOfflineChosen(data.chosen === true);
        return json(this.state);
      case 'settings':
        this.updateSettings(data);
        return json(this.state);
      case 'player':
        this.reportPlayer(data);
        return json({});
      case 'speakers/search':
        void this.speakers.search();
        return json(this.state);
      case 'speakers/on':
        await this.speakers.turnOn(
          String(data.id ?? ''),
          typeof data.password === 'string' ? data.password : undefined,
        );
        return json(this.state);
      case 'speakers/off':
        if (typeof data.id === 'string') await this.speakers.turnOff(data.id);
        else await this.speakers.turnAllOff();
        return json(this.state);
      case 'speakers/volume':
        await this.speakers.setVolume(
          String(data.id ?? ''),
          Number(data.volume) || 0,
        );
        return json({});
      case 'speakers/cut':
        this.speakers.cut();
        return json({});
      case 'theme':
        this.host.onTheme(data.theme === 'light' ? 'light' : 'dark');
        return json({});
      case 'command':
        if (
          data.command === 'toggle' ||
          data.command === 'next' ||
          data.command === 'previous'
        ) {
          this.sendCommand(data.command);
        }
        return json({});
      case 'transfer/pause':
        this.downloads?.pause();
        return json(this.state);
      case 'transfer/resume':
        this.downloads?.resume();
        return json(this.state);
      case 'collections/add':
        return this.addCollection(data);
      case 'collections/remove': {
        const { kind, id } = this.readCollection(data);
        this.downloads?.remove(kind, id);
        return json(this.state);
      }
      case 'collections/play': {
        const { kind, id } = this.readCollection(data);
        const tracks = this.local
          ? await this.local.albumTracks(id)
          : (
              this.library?.collections.get(Library.collectionKey(kind, id))
                ?.trackIds ?? []
            )
              .map((trackId) => this.library?.tracks.get(trackId)?.track)
              .filter((track) => track !== undefined);
        this.emit({ type: 'play', tracks });
        return json({});
      }
      case 'ai/show':
        // Die Oberfläche fragt, der Rahmen zeigt die Röhren.
        this.emit({ type: 'ai' });
        return json({});
      case 'ai/place':
        this.ownAi?.choosePlace(data.place === 'here' ? 'here' : 'server');
        return json(this.state);
      case 'ai/use':
        await this.measureDisk();
        await this.ownAi?.use(this.readAiModel(data));
        return json(this.state);
      case 'ai/pause':
        this.ownAi?.pause();
        return json(this.state);
      case 'ai/remove':
        await this.ownAi?.remove(this.readAiModel(data));
        await this.measureDisk();
        return json(this.state);
      case 'cds/watch':
        this.studio.watch(data.on === true);
        return json(this.state);
      case 'cds/plan':
        return json({
          plan: await this.studio.plan(this.readDiscSource(data)),
        });
      case 'cds/show':
        // Die Oberfläche fragt, der Rahmen zeigt den Brenntisch.
        this.emit({ type: 'burn', plan: this.readPlan(data) });
        return json({});
      case 'cds/save':
        return json({ disc: await this.studio.save(this.readPlan(data)) });
      case 'cds/burn':
        if (this.ripper.isBusy) {
          throw new DesktopError('BUSY', 'Gerade wird eine CD eingelesen.');
        }
        this.studio.burn(this.readPlan(data), {
          mayErase: data.mayErase === true,
          verify: data.verify === true,
        });
        return json(this.state);
      case 'rip/agree':
        this.settings.update({ ripAgreed: true });
        this.scheduleState();
        return json(this.state);
      case 'rip/settings': {
        const { rip } = this.settings.current;
        const next = RipSettingsSchema.safeParse({ ...rip, ...data });
        // Den Ordner wählt nur der Dialog von Windows.
        if (next.success) {
          this.settings.update({ rip: { ...next.data, folder: rip.folder } });
          this.scheduleState();
        }
        return json(this.state);
      }
      case 'rip/folder': {
        const folder = await this.host.pickFolder('music');
        if (folder) {
          this.settings.update({
            rip: { ...this.settings.current.rip, folder },
          });
          this.scheduleState();
        }
        return json(this.state);
      }
      case 'rip/look':
        if (this.studio.isBusy) {
          throw new DesktopError('BUSY', 'Gerade wird eine CD gebrannt.');
        }
        await this.ripper.look();
        return json(this.state);
      case 'rip/start': {
        if (!this.settings.current.ripAgreed) {
          throw new DesktopError('CONSENT', 'Bestätige zuerst den Hinweis.');
        }
        const album = RipAlbumSchema.safeParse(data.album);
        if (!album.success || !Array.isArray(data.numbers)) {
          throw new DesktopError('INVALID', 'Die Angaben sind unvollständig.');
        }
        this.ripper.start(album.data, data.numbers.map(Number));
        return json(this.state);
      }
      case 'rip/cancel':
        this.ripper.cancel();
        return json(this.state);
      case 'rip/dismiss':
        this.ripper.dismiss();
        return json(this.state);
      case 'cds/cancel':
        this.studio.cancel();
        return json(this.state);
      case 'cds/dismiss':
        this.studio.dismiss();
        return json(this.state);
      case 'cds/eject':
        await this.studio.eject();
        return json(this.state);
      case 'cds/remove':
        this.studio.remove(String(data.id ?? ''));
        return json(this.state);
      case 'cds/playlist':
        return json(
          await this.studio.makePlaylist(this.readPlan(data), (address, body) =>
            this.writeMusic(address, body),
          ),
        );
      case 'cds/print':
        await this.host.printSleeve(
          String(data.id ?? ''),
          data.target === 'pdf' ? 'pdf' : 'printer',
        );
        return json({});
      case 'tracks/remove':
        this.downloads?.removeTrack(String(data.id ?? ''));
        return json(this.state);
      default:
        return json({}, 404);
    }
  }

  /** Das Cover zur Vorschau, bevor etwas eingelesen wird. */
  private async serveReleaseCover(id: string): Promise<Response> {
    const known = this.ripper.state.albums.some((a) => a.releaseId === id);
    const data = known ? await findCover(this.lookupSources, id) : null;
    return data
      ? new Response(new Uint8Array(data), {
          headers: { 'content-type': 'image/jpeg' },
        })
      : new Response(null, { status: 404 });
  }

  private reportPlayer(data: Record<string, unknown>): void {
    const text = (value: unknown) => (typeof value === 'string' ? value : null);
    const number = (value: unknown) =>
      typeof value === 'number' && Number.isFinite(value) ? value : null;
    const before = this.player;
    this.player = {
      title: text(data.title),
      artist: text(data.artist),
      album: text(data.album),
      cover: text(data.cover),
      playing: data.playing === true,
      position: number(data.position),
      duration: number(data.duration),
      at: number(data.at) ?? 0,
    };
    const { title, artist, album } = this.player;
    if (before.playing && !this.player.playing) this.speakers.cut();
    if (title !== before.title || artist !== before.artist) {
      this.speakers.describe(
        title === null
          ? null
          : { title, artist: artist ?? '', album: album ?? '' },
      );
    }
    this.host.onPlayer(this.player);
    this.scheduleState();
  }

  private readCollection(data: Record<string, unknown>) {
    const kind = String(data.kind ?? '');
    const id = kind === 'favorites' ? FAVORITES_ID : String(data.id ?? '');
    if (!COLLECTION_KINDS.includes(kind) || id === '') {
      throw new DesktopError('INVALID', 'Das lässt sich nicht mitnehmen.');
    }
    return { kind: kind as CollectionKind, id };
  }

  private readDiscSource(data: Record<string, unknown>): DiscSource {
    const { kind, id } = this.readCollection(data);
    if (kind === 'favorites') return { kind };
    if (kind === 'album' || kind === 'playlist') return { kind, id };
    throw new DesktopError('INVALID', 'Daraus lässt sich keine CD machen.');
  }

  private readAiModel({ model }: Record<string, unknown>): AiModelId {
    if (isAiModelId(model)) return model;
    throw new DesktopError('INVALID', 'Dieses Modell kennt Sonora nicht.');
  }

  private readPlan(data: Record<string, unknown>): DiscPlan {
    const { data: plan } = DiscPlanSchema.safeParse(data.plan);
    if (plan) return plan;
    throw new DesktopError('INVALID', 'Mit dieser CD stimmt etwas nicht.');
  }

  /** Musik im Original, so wie sie auf eine CD soll. */
  private async readMusic(
    address: string,
    signal: AbortSignal,
  ): Promise<Response> {
    if (this.local) return this.local.request(address, { signal });
    const url = new URL(address, 'http://app');
    const isSound = url.pathname.startsWith('/api/stream/');
    if (isSound && this.link.isOnline) {
      return this.link.request(address, { signal });
    }
    return this.handleApi(new Request(url, { signal }), url);
  }

  private async writeMusic(address: string, body: unknown): Promise<unknown> {
    const url = new URL(address, 'http://app');
    const response = await this.handleApi(
      new Request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      url,
    );
    if (response.ok) return response.json();
    await response.body?.cancel();
    throw new DesktopError(
      'NOT_SAVED',
      'Die Playlist ließ sich nicht anlegen. Versuch es noch einmal.',
      response.status,
    );
  }

  private async serveShelfCover(name: string): Promise<Response> {
    const file = this.studio.coverFile(name);
    const mime = `image/${name.endsWith('.jpg') ? 'jpeg' : name.slice(name.lastIndexOf('.') + 1)}`;
    try {
      if (file) {
        return await serveFile(file, mime, null, {
          'cache-control': 'private, max-age=31536000, immutable',
        });
      }
    } catch {
      // Von Hand gelöscht: Dann bleibt die Fläche farbig.
    }
    return json({}, 404);
  }

  private async addCollection(
    data: Record<string, unknown>,
  ): Promise<Response> {
    const { downloads } = this;
    if (!downloads) {
      throw new DesktopError('SIGNED_OUT', 'Melde dich zuerst an.', 401);
    }
    const { kind, id } = this.readCollection(data);
    await downloads.add(kind, id);
    return json({
      saved: data.wait === true ? await downloads.settled(kind, id) : 0,
    });
  }

  private updateSettings(data: Record<string, unknown>): void {
    const { quality, closeToTray, autostart, autoUpdate, asSpeaker } = data;
    this.settings.update({
      ...(quality === 'original' || quality === 'compact' ? { quality } : {}),
      ...(typeof closeToTray === 'boolean' ? { closeToTray } : {}),
      ...(typeof autostart === 'boolean' ? { autostart } : {}),
      ...(typeof autoUpdate === 'boolean' ? { autoUpdate } : {}),
      ...(typeof asSpeaker === 'boolean' ? { asSpeaker } : {}),
    });
    if (autoUpdate === true) this.host.update?.look();
    this.host.applySettings(this.state.settings);
    this.scheduleState();
  }

  private async connect(address: string): Promise<void> {
    const { current } = this.settings;
    const known = current.knownServers.find(({ origin }) => origin === address);
    // Einen bekannten Server öffnet die App auch, wenn er gerade aus ist.
    const server = known
      ? { origin: known.origin, name: known.name }
      : await findServer(this.host.fetch, address);
    if (current.mode === 'server' && current.server?.origin === server.origin) {
      return;
    }
    await this.leaveServer();
    const { knownServers } = this.settings.current;
    const before = knownServers.find(({ origin }) => origin === server.origin);
    this.token =
      this.parkedTokens.get(server.origin) ??
      (before?.sealedToken ? this.host.unseal(before.sealedToken) : null);
    this.parkedTokens.delete(server.origin);
    this.settings.update({
      mode: 'server',
      server,
      user: this.token ? (before?.user ?? null) : null,
      sealedToken: this.token ? (before?.sealedToken ?? null) : null,
      knownServers: knownServers.filter((entry) => entry !== before),
      offlineChosen: false,
    });
    this.openLibrary();
    this.link.reset();
    this.connectionChanged();
    if (known) void this.link.probe();
  }

  /** Zurück zur Frage nach der Musik. Die Anmeldung bleibt gemerkt. */
  private async disconnect(): Promise<void> {
    await this.leaveServer();
    this.settings.update({
      mode: 'server',
      server: null,
      offlineChosen: false,
    });
    this.scheduleState();
  }

  private async leaveServer(): Promise<void> {
    const { mode, server, user, sealedToken, knownServers } =
      this.settings.current;
    if (mode === 'server' && server) {
      if (this.token) this.parkedTokens.set(server.origin, this.token);
      this.settings.update({
        knownServers: [
          { ...server, user, sealedToken },
          ...knownServers.filter(({ origin }) => origin !== server.origin),
        ].slice(0, MAX_KNOWN_SERVERS),
      });
    }
    await this.forgetSession();
  }

  /** Vergisst einen Server ganz: Adresse, Anmeldung und Koffer. */
  private async removeServer(origin: string): Promise<void> {
    if (
      this.settings.current.mode === 'server' &&
      this.settings.current.server?.origin === origin
    ) {
      // Klappt das Abmelden nicht, läuft die Sitzung dort von selbst ab.
      if (this.token && this.link.isOnline) {
        await this.link
          .request('/api/auth/logout', {
            method: 'POST',
            signal: AbortSignal.timeout(2500),
          })
          .catch(() => undefined);
      }
      await this.disconnect();
    }
    const { knownServers } = this.settings.current;
    const gone = knownServers.find((known) => known.origin === origin);
    if (!gone) return;
    this.parkedTokens.delete(origin);
    this.settings.update({
      knownServers: knownServers.filter((known) => known !== gone),
    });
    if (gone.user) {
      await fs.promises.rm(this.accountDirectory(origin, gone.user.id), {
        recursive: true,
        force: true,
        maxRetries: 3,
      });
    }
    this.scheduleState();
  }

  private accountDirectory(origin: string, userId: string): string {
    return path.join(this.directory, 'accounts', hash(`${origin}|${userId}`));
  }

  private get hasLocalMusic(): boolean {
    return this.local !== null || fs.existsSync(this.localDirectory);
  }

  private get localDirectory(): string {
    return path.join(this.directory, 'kern');
  }

  private async openLocal(): Promise<void> {
    if (this.local) return;
    await this.leaveServer();
    this.settings.update({ mode: 'local', server: null });
    this.openLibrary();
    this.scheduleState();
  }

  /** Der erste gewählte Ordner startet Sonora ohne Server. */
  private async addFolder(): Promise<void> {
    const picked = await this.host.pickFolder('music');
    if (!picked) return;
    await this.openLocal();
    await this.local?.call('addFolder', picked);
  }

  private eventStream(): Response {
    const encoder = new TextEncoder();
    let listener: ((event: DesktopEvent) => void) | null = null;
    const stop = () => {
      if (listener) this.listeners.delete(listener);
    };
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        listener = (event) => {
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            stop();
          }
        };
        this.listeners.add(listener);
        listener({ type: 'state', state: this.state });
      },
      cancel: stop,
    });
    return new Response(stream, {
      headers: {
        'content-type': 'application/x-ndjson',
        'cache-control': 'no-store',
      },
    });
  }

  private emit(event: DesktopEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  /** Bündelt schnelle Folgen, etwa den Fortschritt beim Laden. */
  private scheduleState(): void {
    this.stateTimer ??= setTimeout(() => {
      this.stateTimer = null;
      const { state } = this;
      this.host.onState(state);
      this.emit({ type: 'state', state });
      if (state.transfer.waiting > 0 && !state.transfer.paused) {
        this.stateTimer ??= setTimeout(() => {
          this.stateTimer = null;
          this.scheduleState();
        }, 350);
      }
    }, 60);
  }

  private async measureDisk(): Promise<void> {
    try {
      const { bavail, bsize } = await fs.promises.statfs(this.directory);
      this.freeBytes = bavail * bsize;
    } catch {
      this.freeBytes = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Konto
  // ---------------------------------------------------------------------------

  private openLibrary(): void {
    const { mode, server, user, folders } = this.settings.current;
    if (mode === 'local') {
      this.local = new LocalEngine(this.host.launchEngine, this.host.fetch, {
        directory: this.localDirectory,
        userName: this.host.userName,
        folders,
        onChange: () => {
          this.scheduleState();
        },
        // Ab jetzt merkt sich der Kern die Ordner selbst.
        onReady: () => {
          this.settings.update({ folders: [] });
        },
      });
      return;
    }
    if (!server || !user) return;
    const library = new Library(this.accountDirectory(server.origin, user.id));
    this.library = library;
    this.catalog = new OfflineCatalog(library);
    this.downloads = new Downloads({
      library,
      link: this.link,
      getQuality: () => this.settings.current.quality,
      onChange: () => {
        this.scheduleState();
      },
    });
    library.trimResponses();
  }

  private async closeLibrary(): Promise<void> {
    const { downloads, library, local } = this;
    this.downloads = null;
    this.catalog = null;
    this.library = null;
    this.local = null;
    downloads?.close();
    library?.close();
    await local?.close();
  }

  private async setUser(user: { id: string; name: string }): Promise<void> {
    const current = this.settings.current.user;
    if (current?.id === user.id && this.library) return;
    await this.closeLibrary();
    this.settings.update({ user });
    this.openLibrary();
    this.connectionChanged();
  }

  private async forgetSession(): Promise<void> {
    this.token = null;
    await this.closeLibrary();
    this.settings.update({ sealedToken: null, user: null });
    this.scheduleState();
  }

  private setToken(token: string): void {
    if (token === this.token) return;
    this.token = token;
    this.settings.update({ sealedToken: this.host.seal(token) });
  }

  private connectionChanged(): void {
    this.scheduleState();
    if (!this.link.isOnline) return;
    void this.deliver();
    void this.downloads?.refresh();
  }

  private async deliver(): Promise<void> {
    const { library } = this;
    if (!library || this.delivering) return;
    this.delivering = true;
    try {
      await deliverOutbox(library, this.link, () => this.library === library);
    } finally {
      this.delivering = false;
      this.scheduleState();
    }
  }

  // ---------------------------------------------------------------------------
  // Schnittstelle des Servers
  // ---------------------------------------------------------------------------

  private handleApi(request: Request, url: URL): Promise<Response> {
    if (this.ownAi?.isHere && isAiRoute(url.pathname)) {
      return answerWithOwnAi(this.ownAi, request, (next) =>
        this.askSonora(next, new URL(next.url)),
      );
    }
    return this.askSonora(request, url);
  }

  private async askSonora(request: Request, url: URL): Promise<Response> {
    const { pathname } = url;
    // Alte Oberflächen hängen die Sitzung an Adressen; das macht die Leitung.
    url.searchParams.delete('sessionToken');
    const isRead = request.method === 'GET' || request.method === 'HEAD';

    if (this.local) return this.askEngine(this.local, request, url, isRead);
    if (isRead) {
      const track = /^\/api\/stream\/([^/]+)$/.exec(pathname);
      const local = track
        ? await this.serveLocalTrack(
            decodeURIComponent(track[1] ?? ''),
            request.headers.get('range'),
          )
        : null;
      if (local) return local;
      const cover = /^\/api\/v1\/cover\/([^/]+)$/.exec(pathname);
      if (cover) {
        return this.serveCover(decodeURIComponent(cover[1] ?? ''), url);
      }
    }

    const body = isRead ? null : await request.arrayBuffer();
    try {
      return await this.forward(request, url, body);
    } catch (error) {
      if (!(error instanceof OfflineError)) throw error;
      const answer = isRead
        ? this.answerOffline(url)
        : await this.acceptOffline(request, pathname, body);
      if (answer) return answer;
      throw error;
    }
  }

  /** Ohne Server antwortet der Kern, der in der App steckt. */
  private async askEngine(
    engine: LocalEngine,
    request: Request,
    url: URL,
    isRead: boolean,
  ): Promise<Response> {
    const { pathname, searchParams } = url;
    if (!isRead && NEEDS_HOME.test(pathname)) await engine.call('openHome');
    const track = /^\/api\/stream\/([^/]+)$/.exec(pathname);
    if (
      track &&
      !LOSSY_FORMATS.has(searchParams.get('format') ?? '') &&
      (await engine.call('needsConversion', decodeURIComponent(track[1] ?? '')))
    ) {
      searchParams.set('format', 'mp3');
      searchParams.set('maxBitrate', '320');
    }
    const response = await engine.request(
      `${pathname}?${searchParams.toString()}`,
      {
        method: request.method,
        headers: forwardedHeaders(request),
        signal: request.signal,
        ...(isRead ? {} : { body: await request.arrayBuffer() }),
      },
    );
    const headers = returnedHeaders(response);
    if (pathname === '/api/auth/session') {
      const session = (await response.json()) as Record<string, unknown>;
      delete session.sessionToken;
      return json(session);
    }
    return passOn(response, headers);
  }

  private async forward(
    request: Request,
    url: URL,
    body: ArrayBuffer | null,
  ): Promise<Response> {
    const headers = forwardedHeaders(request);
    const query = url.searchParams.toString();
    const response = await this.link.request(
      `${url.pathname}${query ? `?${query}` : ''}`,
      {
        method: request.method,
        headers,
        signal: request.signal,
        ...(body && body.byteLength > 0 ? { body } : {}),
      },
    );

    const token = response.headers.get('x-sonora-session')?.trim();
    if (token) this.setToken(token);
    if (response.ok && request.method !== 'GET') {
      this.followChange(url.pathname);
    }
    const outgoing = returnedHeaders(response);
    const type = response.headers.get('content-type') ?? '';
    const { pathname } = url;
    const isAuth =
      pathname.startsWith('/api/auth/') || pathname.startsWith('/api/setup');
    const isRemembered =
      (request.method === 'GET' &&
        REMEMBERED.some((pattern) => pattern.test(pathname))) ||
      (request.method === 'PUT' && pathname === '/api/v1/player/state');

    if (type.includes('application/json') && (isAuth || isRemembered)) {
      let content = await response.text();
      if (response.ok) {
        if (isAuth) content = await this.readSession(pathname, content);
        if (isRemembered && content.length < MAX_REMEMBERED_BYTES) {
          this.library?.rememberResponse(pathname, content);
        }
      }
      outgoing.delete('content-length');
      return new Response(content, {
        status: response.status,
        headers: outgoing,
      });
    }
    return passOn(response, outgoing);
  }

  /** Ein neues Herz oder ein Titel mehr in der Playlist kommt gleich mit. */
  private followChange(pathname: string): void {
    const kind = pathname.startsWith('/api/v1/favorites')
      ? 'favorites'
      : pathname.startsWith('/api/v1/playlists/')
        ? 'playlist'
        : null;
    if (!kind) return;
    clearTimeout(this.followTimers.get(kind));
    this.followTimers.set(
      kind,
      setTimeout(() => {
        void this.downloads?.refresh(kind);
      }, FOLLOW_AFTER_MS),
    );
  }

  /** Merkt, wer angemeldet ist, und behält den Schlüssel im Hauptprozess. */
  private async readSession(
    pathname: string,
    content: string,
  ): Promise<string> {
    const data: unknown = JSON.parse(content);
    if (!isRecord(data)) return content;
    if (typeof data.sessionToken === 'string') {
      this.setToken(data.sessionToken);
      delete data.sessionToken;
    }
    const { user } = data;
    if (
      isRecord(user) &&
      typeof user.id === 'string' &&
      typeof user.username === 'string' &&
      /^\/api\/(?:setup|auth\/(?:login|session|me|invite\/redeem))$/.test(
        pathname,
      )
    ) {
      await this.setUser({ id: user.id, name: user.username });
      // So steht die App auch dann angemeldet da, wenn sie ohne Netz startet.
      this.library?.rememberResponse(
        '/api/auth/session',
        JSON.stringify({
          authenticated: true,
          user,
          setupRequired: false,
          setupTokenRequired: false,
        }),
      );
    } else if (
      pathname === '/api/auth/logout' ||
      (pathname === '/api/auth/session' && data.authenticated === false)
    ) {
      await this.forgetSession();
    }
    return JSON.stringify(data);
  }

  private answerOffline(url: URL): Response | null {
    const { pathname, searchParams } = url;
    if (this.catalog && pathname.startsWith('/api/v1/')) {
      const answer = this.catalog.answer(pathname, searchParams);
      if (answer) return answer;
    }
    if (REMEMBERED.some((pattern) => pattern.test(pathname))) {
      const remembered = this.library?.recallResponse(pathname);
      if (remembered !== undefined) return json(remembered);
    }
    return null;
  }

  private async acceptOffline(
    request: Request,
    pathname: string,
    body: ArrayBuffer | null,
  ): Promise<Response | null> {
    if (pathname === '/api/auth/logout') {
      await this.forgetSession();
      return json({ status: 'ok' });
    }
    const { user } = this.settings.current;
    const { library } = this;
    if (!library || !this.catalog || !user) return null;
    const accepted = acceptOffline(
      (entry, slot) => {
        library.addToOutbox(entry, slot);
      },
      this.catalog,
      user.id,
      request.method,
      pathname,
      body && body.byteLength > 0 ? new TextDecoder().decode(body) : null,
    );
    if (accepted) this.scheduleState();
    return accepted;
  }

  private async serveLocalTrack(
    trackId: string,
    range: string | null,
  ): Promise<Response | null> {
    const { library } = this;
    const stored = library?.tracks.get(trackId);
    if (!library || !stored) return null;
    try {
      return await serveFile(library.audioPath(trackId), stored.mime, range);
    } catch {
      // Datei von Hand gelöscht: Dann spielt der Server.
      return null;
    }
  }

  /** Bilder liegen einen Tag lang bereit; offline zählt jedes, das da ist. */
  private async serveCover(id: string, url: URL): Promise<Response> {
    const { server } = this.settings.current;
    const key = path.join(
      this.coverDir,
      hash(
        `${server?.origin ?? ''}|${this.settings.current.user?.id ?? ''}|${id}|${url.searchParams.toString()}`,
      ),
    );
    const cacheHeaders = { 'cache-control': 'private, max-age=3600' };
    const cached = await fs.promises.stat(key).catch(() => null);
    const serveCached = async () => {
      const mime = await fs.promises.readFile(`${key}.typ`, 'utf8');
      return serveFile(key, mime, null, cacheHeaders);
    };
    if (cached && Date.now() - cached.mtimeMs < COVER_FRESH_MS) {
      const hit = await serveCached().catch(() => null);
      if (hit) return hit;
    }
    try {
      const response = await this.link.request(
        `${url.pathname}?${url.searchParams.toString()}`,
      );
      const mime = response.headers.get('content-type') ?? '';
      const data = new Uint8Array(await response.arrayBuffer());
      if (response.ok && mime.startsWith('image/')) {
        await fs.promises.writeFile(`${key}.typ`, mime);
        await fs.promises.writeFile(key, data).catch(() => undefined);
      }
      return new Response(data, {
        status: response.status,
        headers: { 'content-type': mime, ...(response.ok ? cacheHeaders : {}) },
      });
    } catch (error) {
      if (!(error instanceof OfflineError)) throw error;
      const own = this.library?.findCover(id);
      if (own) return serveFile(own.file, own.mime, null);
      const old = cached ? await serveCached().catch(() => null) : null;
      if (old) return old;
      throw error;
    }
  }

  private async trimCoverCache(): Promise<void> {
    try {
      const files = await Promise.all(
        (await fs.promises.readdir(this.coverDir)).map(async (name) => {
          const file = path.join(this.coverDir, name);
          const { size, mtimeMs } = await fs.promises.stat(file);
          return { file, size, mtimeMs };
        }),
      );
      let sum = files.reduce((total, { size }) => total + size, 0);
      for (const { file, size } of files.sort(
        (a, b) => a.mtimeMs - b.mtimeMs,
      )) {
        if (sum <= COVER_CACHE_BYTES) return;
        await fs.promises.rm(file, { force: true });
        sum -= size;
      }
    } catch {
      // Aufräumen kann warten.
    }
  }
}
