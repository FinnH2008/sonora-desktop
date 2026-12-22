import {
  type AudioPresetsListResponse,
  BUILT_IN_AUDIO_PRESETS,
  type ContinueListeningItem,
  CreateCustomAudioPresetRequestSchema,
  CreatePlaylistRequestSchema,
  type CustomAudioPreset,
  type FolderBrowseResponse,
  type FolderEntry,
  type LibraryPublicSummary,
  type PlaylistDetailResponse,
  ReorderPlaylistTracksRequestSchema,
  type Track,
  UpdateCustomAudioPresetRequestSchema,
  UpdatePlaylistRequestSchema,
} from '@sonora/core';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import type { CollectionView, LocalState } from '../shared/state.js';
import { DesktopError } from './errors.js';
import { json } from './http.js';
import type { Library, Play } from './library.js';
import { isInside, libraryId, scanFolders } from './local-scan.js';
import { summarizePlays } from './local-stats.js';
import type { Picture } from './local-tags.js';
import { byDisc, OfflineCatalog } from './offline-api.js';
import { acceptOffline } from './outbox.js';

export const LOCAL_USER_ID = 'dieser-rechner';

const PRESETS = '/api/v1/audio-presets';
const CONTINUE = '/api/v1/history/continue';
/** So weit vom Anfang und vom Ende lohnt sich „Weiterspielen“. */
const WORTH_RESUMING_MS = 15_000;
/** Kopierte Alben kommen Datei für Datei an; erst danach neu einlesen. */
const SETTLE_MS = 4000;
const SHOWN_ALBUMS = 24;

function read<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  throw new DesktopError(
    'INVALID',
    parsed.error.issues.map((issue) => issue.message).join(' '),
    400,
  );
}

function missing(what: string): DesktopError {
  return new DesktopError('NOT_FOUND', `${what} gibt es nicht mehr.`, 404);
}

/** Der Katalog von diesem Rechner: was der Server sonst selbst führt. */
class LocalCatalog extends OfflineCatalog {
  private playCounts: Map<string, number> | null = null;

  constructor(
    library: Library,
    private readonly getLibraries: () => LibraryPublicSummary[],
  ) {
    super(library);
  }

  forgetPlayCounts(): void {
    this.playCounts = null;
  }

  override answer(route: string, query: URLSearchParams): Response | null {
    if (route === '/api/v1/folders') return json(this.browse(query));
    if (route === '/api/v1/stats') {
      return json(summarizePlays(this.library, query));
    }
    const radio = /^\/api\/v1\/(tracks|albums)\/([^/]+)\/(radio|similar)$/.exec(
      route,
    );
    if (radio) {
      return this.related(
        radio[1] === 'albums',
        decodeURIComponent(radio[2] ?? ''),
        Number(query.get('limit')) || 25,
      );
    }
    return super.answer(route, query);
  }

  protected override list(resource: string, query: URLSearchParams): unknown {
    if (resource === 'libraries') return { libraries: this.getLibraries() };
    if (resource === 'history') {
      return {
        items: this.library
          .listPlays()
          .slice(0, Number(query.get('limit')) || 100)
          .flatMap((play) => {
            const track = this.library.tracks.get(play.trackId)?.track;
            return track ? [{ entry: describePlay(play), track }] : [];
          }),
      };
    }
    return super.list(resource, query);
  }

  protected override listAlbums(query: URLSearchParams) {
    const albums = super.listAlbums(query);
    if (query.get('sortBy') !== 'most_played') return albums;
    const counts = this.counts();
    const byAlbum = new Map<string, number>();
    for (const { track } of this.library.tracks.values()) {
      if (!track.albumId) continue;
      byAlbum.set(
        track.albumId,
        (byAlbum.get(track.albumId) ?? 0) + (counts.get(track.id) ?? 0),
      );
    }
    return albums.sort(
      (a, b) => (byAlbum.get(b.id) ?? 0) - (byAlbum.get(a.id) ?? 0),
    );
  }

  protected override hubs() {
    const counts = this.counts();
    const played = this.all(({ track }) => counts.has(track.id));
    const often = played
      .filter((track) => (counts.get(track.id) ?? 0) > 1)
      .sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0));
    return { ...super.hubs(), mostPlayedTracks: often.slice(0, 20) };
  }

  private counts(): Map<string, number> {
    if (!this.playCounts) {
      this.playCounts = new Map();
      for (const { trackId } of this.library.listPlays()) {
        this.playCounts.set(trackId, (this.playCounts.get(trackId) ?? 0) + 1);
      }
    }
    return this.playCounts;
  }

  /** Passende Musik nach Genre und Interpret, jedes Mal neu gemischt. */
  private related(
    isAlbum: boolean,
    id: string,
    limit: number,
  ): Response | null {
    const seedAlbum = isAlbum ? this.library.albums.get(id)?.album : undefined;
    const seeds = [...this.library.tracks.values()].filter(({ track }) =>
      isAlbum ? track.albumId === id : track.id === id,
    );
    const seedTrack = seeds[0]?.track;
    if (!seedTrack || (isAlbum && !seedAlbum)) return null;
    const genres = new Set(
      seeds.flatMap((item) => item.genres.map((genre) => genre.id)),
    );
    const artists = new Set(seeds.map(({ track }) => track.primaryArtistId));
    const items = [...this.library.tracks.values()]
      .filter((item) => !seeds.includes(item))
      .map((item) => {
        const sameArtist = artists.has(item.track.primaryArtistId);
        const shared = item.genres.filter((genre) => genres.has(genre.id));
        return {
          track: item.track,
          similarityScore: Math.min(
            1,
            (sameArtist ? 0.5 : 0) + (shared.length > 0 ? 0.4 : 0),
          ),
          matchReasons: [
            ...(sameArtist ? ['Gleicher Interpret'] : []),
            ...shared.slice(0, 1).map((genre) => genre.name),
          ],
          order: Math.random(),
        };
      })
      .filter((item) => item.similarityScore > 0)
      .sort(
        (a, b) =>
          b.similarityScore + b.order * 0.6 - a.similarityScore - a.order * 0.6,
      )
      .slice(0, limit)
      .map(({ track, similarityScore, matchReasons }) => ({
        track,
        similarityScore,
        matchReasons,
      }));
    return json(isAlbum ? { seedAlbum, items } : { seedTrack, items });
  }

  private browse(query: URLSearchParams): FolderBrowseResponse {
    const libraries = this.getLibraries();
    const wanted = query.get('libraryId');
    const selectedLibrary =
      libraries.find((entry) => entry.id === wanted) ?? libraries[0] ?? null;
    const currentPath = (query.get('path') ?? '')
      .split('/')
      .filter((part) => part !== '' && part !== '.' && part !== '..')
      .join('/');
    const prefix = currentPath ? `${currentPath}/` : '';
    const directories = new Map<
      string,
      { entry: FolderEntry; children: Set<string> }
    >();
    const tracks: Track[] = [];
    for (const { track } of this.library.tracks.values()) {
      if (track.libraryId !== selectedLibrary?.id) continue;
      if (!track.filePath.startsWith(prefix)) continue;
      const [name = '', ...rest] = track.filePath
        .slice(prefix.length)
        .split('/');
      if (rest.length === 0) {
        tracks.push(track);
        continue;
      }
      const { entry, children } = directories.get(name) ?? {
        entry: {
          name,
          relativePath: `${prefix}${name}`,
          trackCount: 0,
          subdirectoryCount: 0,
          coverIds: [],
        },
        children: new Set<string>(),
      };
      directories.set(name, { entry, children });
      entry.trackCount += 1;
      if (rest.length > 1 && rest[0]) children.add(rest[0]);
      const coverId = track.albumId ?? track.id;
      if (
        track.coverArtPath &&
        entry.coverIds.length < 3 &&
        !entry.coverIds.includes(coverId)
      ) {
        entry.coverIds.push(coverId);
      }
    }
    return {
      libraries,
      selectedLibrary,
      currentPath,
      parentPath: currentPath
        ? currentPath.split('/').slice(0, -1).join('/')
        : null,
      directories: [...directories.values()]
        .map(({ entry, children }) => ({
          ...entry,
          subdirectoryCount: children.size,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })),
      tracks: tracks.sort(
        (a, b) => byDisc(a, b) || a.filePath.localeCompare(b.filePath, 'de'),
      ),
    };
  }
}

function describePlay(play: Play) {
  return {
    id: String(play.id),
    userId: LOCAL_USER_ID,
    trackId: play.trackId,
    playedAt: play.playedAt,
    completed: play.completed,
    positionMs: play.positionMs,
    clientName: null,
  };
}

export interface LocalMusicOptions {
  library: Library;
  userName: string;
  getFolders: () => readonly string[];
  shrinkImage: (picture: Picture) => Picture | null;
  onChange: () => void;
}

/** Sonora ohne Server: Musikordner dieses Rechners, alles bleibt hier. */
export class LocalMusic {
  readonly catalog: LocalCatalog;
  private readonly library: Library;
  private scan: LocalState['scan'] = {
    running: false,
    done: 0,
    total: 0,
    skipped: 0,
    lastAt: null,
  };
  private readonly missingFolders = new Set<string>();
  private current: { abort: AbortController; finished: Promise<void> } | null =
    null;
  private watchers: fs.FSWatcher[] = [];
  private settleTimer: NodeJS.Timeout | null = null;
  private isClosed = false;
  private readonly since: Date;

  constructor(private readonly options: LocalMusicOptions) {
    this.library = options.library;
    this.since = options.library.createdAt;
    this.catalog = new LocalCatalog(this.library, () => this.libraries());
  }

  get state(): LocalState {
    const counts = new Map(
      this.libraries().map((entry) => [entry.id, entry.trackCount]),
    );
    return {
      folders: this.options.getFolders().map((folder) => ({
        path: folder,
        name: path.basename(folder) || folder,
        missing: this.missingFolders.has(folder),
        trackCount: counts.get(libraryId(folder)) ?? 0,
      })),
      scan: this.scan,
    };
  }

  /** Die neuesten Alben; beim Einlesen fallen sie nacheinander ins Regal. */
  views(): CollectionView[] {
    const sums = new Map<
      string,
      { count: number; bytes: number; addedAt: number }
    >();
    for (const { track, bytes, addedAt } of this.library.tracks.values()) {
      if (!track.albumId) continue;
      const sum = sums.get(track.albumId) ?? { count: 0, bytes: 0, addedAt: 0 };
      sum.count += 1;
      sum.bytes += bytes;
      sum.addedAt = Math.max(sum.addedAt, addedAt);
      sums.set(track.albumId, sum);
    }
    return [...sums]
      .sort(([, a], [, b]) => b.addedAt - a.addedAt)
      .slice(0, SHOWN_ALBUMS)
      .flatMap(([id, { count, bytes }]) => {
        const stored = this.library.albums.get(id);
        if (!stored) return [];
        const { album, artists } = stored;
        return [
          {
            kind: 'album' as const,
            id,
            title: album.title,
            subtitle: artists[0]?.artistName ?? 'Verschiedene Interpreten',
            coverId: album.coverArtPath ? id : null,
            albumId: id,
            total: count,
            done: count,
            failed: 0,
            progress: 1,
            bytes,
          },
        ];
      });
  }

  albumTracks(albumId: string): Track[] {
    return [...this.library.tracks.values()]
      .map(({ track }) => track)
      .filter((track) => track.albumId === albumId)
      .sort(byDisc);
  }

  /** Beginnt von vorn, wenn gerade schon gelesen wird. */
  async rescan(): Promise<void> {
    const before = this.current;
    before?.abort.abort();
    const abort = new AbortController();
    const finished = (before?.finished ?? Promise.resolve()).then(() =>
      this.runScan(abort.signal),
    );
    this.current = { abort, finished };
    await finished;
  }

  async close(): Promise<void> {
    this.isClosed = true;
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.unwatch();
    this.current?.abort.abort();
    await this.current?.finished;
  }

  private async runScan(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return;
    const folders = this.options.getFolders();
    const report = (patch: Partial<LocalState['scan']>) => {
      this.scan = { ...this.scan, ...patch };
      if (!this.isClosed) this.options.onChange();
    };
    this.missingFolders.clear();
    for (const folder of folders) {
      const isThere = await fs.promises.access(folder).then(
        () => true,
        () => false,
      );
      if (!isThere) this.missingFolders.add(folder);
    }
    report({ running: true, done: 0, total: 0, skipped: 0 });
    try {
      const result = await scanFolders({
        library: this.library,
        folders,
        shrinkImage: this.options.shrinkImage,
        signal,
        onProgress: report,
      });
      report({ ...result, running: false, lastAt: new Date().toISOString() });
      this.watch();
    } catch (error) {
      if (!signal.aborted) console.error('Einlesen abgebrochen:', error);
      report({ running: false });
    }
  }

  private watch(): void {
    this.unwatch();
    if (this.isClosed) return;
    for (const folder of this.options.getFolders()) {
      if (this.missingFolders.has(folder)) continue;
      try {
        const watcher = fs.watch(folder, { recursive: true }, () => {
          if (this.settleTimer) clearTimeout(this.settleTimer);
          this.settleTimer = setTimeout(() => {
            void this.rescan();
          }, SETTLE_MS);
        });
        // Abgezogene Laufwerke: Beim nächsten Start geht es weiter.
        watcher.on('error', () => {
          watcher.close();
        });
        this.watchers.push(watcher);
      } catch {
        // Manche Netzlaufwerke melden keine Änderungen.
      }
    }
  }

  private unwatch(): void {
    for (const watcher of this.watchers) watcher.close();
    this.watchers = [];
  }

  private libraries(): LibraryPublicSummary[] {
    const counts = new Map<string, { tracks: number; albums: Set<string> }>();
    for (const { track } of this.library.tracks.values()) {
      const entry = counts.get(track.libraryId) ?? {
        tracks: 0,
        albums: new Set<string>(),
      };
      entry.tracks += 1;
      if (track.albumId) entry.albums.add(track.albumId);
      counts.set(track.libraryId, entry);
    }
    const now = this.scan.lastAt ?? new Date(0).toISOString();
    return this.options.getFolders().map((folder) => {
      const id = libraryId(folder);
      const entry = counts.get(id);
      return {
        id,
        name: path.basename(folder) || folder,
        isEnabled: true,
        lastScannedAt: this.scan.lastAt,
        createdAt: now,
        updatedAt: now,
        trackCount: entry?.tracks ?? 0,
        albumCount: entry?.albums.size ?? 0,
      };
    });
  }

  /** Beantwortet jede Anfrage, die sonst an den Server ginge. */
  answer(method: string, url: URL, body: string | null): Response {
    const { pathname, searchParams } = url;
    const response =
      method === 'GET' || method === 'HEAD'
        ? (this.fixed(pathname) ?? this.catalog.answer(pathname, searchParams))
        : (this.write(method, pathname, body) ??
          acceptOffline(
            () => undefined,
            this.catalog,
            LOCAL_USER_ID,
            method,
            pathname,
            body,
          ));
    if (response) return response;
    throw new DesktopError(
      'NEEDS_SERVER',
      'Das geht nur mit einem Sonora-Server.',
      404,
    );
  }

  private fixed(pathname: string): Response | null {
    switch (pathname) {
      case '/healthz':
        return json({ status: 'ok', appName: 'Sonora' });
      case '/api/auth/session': {
        const since = this.since.toISOString();
        return json({
          authenticated: true,
          setupRequired: false,
          setupTokenRequired: false,
          user: {
            id: LOCAL_USER_ID,
            username: this.options.userName,
            roleName: 'user',
            isActive: true,
            createdAt: since,
            updatedAt: since,
          },
        });
      }
      case '/api/v1/library/ingest-status':
        return json({
          running: false,
          scanRunning: this.scan.running,
          discoveredCount: 0,
          enrichedCount: this.library.tracks.size,
          failedCount: 0,
          totalActiveTracks: this.library.tracks.size,
          currentTrackId: null,
          currentTrackTitle: null,
        });
      case PRESETS:
        return json(this.presets());
      case '/api/v1/ratings':
        return json(this.library.recallResponse(pathname) ?? { ratings: [] });
      case '/api/v1/player/state':
        // Vor dem ersten Titel gibt es noch keinen gemerkten Stand.
        return this.library.recallResponse(pathname)
          ? null
          : json(
              this.catalog.savePlayerState(LOCAL_USER_ID, {
                currentTrackId: null,
                queueTrackIds: [],
              }),
            );
      case '/api/v1/alarms':
        return json({ alarms: [] });
      case '/api/v1/upnp/renderers':
        return json({ renderers: [] });
      default:
        return null;
    }
  }

  private write(
    method: string,
    pathname: string,
    body: string | null,
  ): Response | null {
    let data: unknown = {};
    try {
      data = JSON.parse(body ?? '{}');
    } catch {
      // Leere oder fremde Inhalte prüft gleich das Schema.
    }
    const action = `${method} ${pathname}`;
    if (action === 'POST /api/v1/history') return this.recordPlay(data);
    if (action === 'POST /api/v1/scrobbling/playing-now') return json({});
    if (action === 'POST /api/v1/history/progress') {
      this.rememberProgress(data);
      return null;
    }
    if (pathname.startsWith('/api/v1/playlists')) {
      return this.writePlaylist(method, pathname, data);
    }
    if (pathname.startsWith(PRESETS)) {
      return this.writePreset(method, pathname, data);
    }
    return null;
  }

  private recordPlay(data: unknown): Response | null {
    const { trackId, completed, positionMs } = data as Record<string, unknown>;
    if (typeof trackId !== 'string') return null;
    const play = {
      trackId,
      playedAt: new Date().toISOString(),
      completed: completed !== false,
      positionMs: Number(positionMs) || 0,
    };
    const id = this.library.addPlay(play);
    this.catalog.forgetPlayCounts();
    return json({ entry: describePlay({ id, ...play }) }, 201);
  }

  private rememberProgress(data: unknown): void {
    const { trackId, positionMs } = data as Record<string, unknown>;
    const track = this.library.tracks.get(String(trackId))?.track;
    if (!track) return;
    const position = Number(positionMs) || 0;
    const remembered = this.library.recallResponse(CONTINUE) as
      { items: ContinueListeningItem[] } | undefined;
    const items = (remembered?.items ?? []).filter(
      (item) => item.track.id !== track.id,
    );
    if (
      position >= WORTH_RESUMING_MS &&
      position <= track.durationMs - WORTH_RESUMING_MS
    ) {
      items.unshift({
        track,
        progress: {
          userId: LOCAL_USER_ID,
          trackId: track.id,
          positionMs: position,
          durationMs: track.durationMs,
          updatedAt: new Date().toISOString(),
        },
      });
    }
    this.library.rememberResponse(
      CONTINUE,
      JSON.stringify({ items: items.slice(0, 20) }),
    );
  }

  private playlist(id: string): PlaylistDetailResponse {
    const stored = this.library.collections.get(`playlist:${id}`);
    if (!stored) throw missing('Diese Playlist');
    return stored.detail as PlaylistDetailResponse;
  }

  private savePlaylist(detail: PlaylistDetailResponse): PlaylistDetailResponse {
    const { playlist } = detail;
    const saved: PlaylistDetailResponse = {
      playlist: { ...playlist, updatedAt: new Date().toISOString() },
      entries: detail.entries.map((item, position) => ({
        ...item,
        entry: { ...item.entry, position },
      })),
    };
    this.library.saveCollection({
      kind: 'playlist',
      id: playlist.id,
      title: playlist.name,
      subtitle: '',
      coverId: null,
      trackIds: saved.entries.map(({ track }) => track.id),
      detail: saved,
    });
    return saved;
  }

  private writePlaylist(
    method: string,
    pathname: string,
    data: unknown,
  ): Response | null {
    const [id = '', part, entryId = ''] = pathname
      .split('/')
      .slice(4)
      .map(decodeURIComponent);
    const now = new Date().toISOString();
    if (method === 'POST' && id === '') {
      const { name, description } = read(CreatePlaylistRequestSchema, data);
      const { playlist } = this.savePlaylist({
        playlist: {
          id: randomUUID(),
          ownerUserId: LOCAL_USER_ID,
          name,
          description: description ?? null,
          isPublic: false,
          createdAt: now,
          updatedAt: now,
        },
        entries: [],
      });
      return json({ playlist }, 201);
    }
    if (id === '' || id === 'import-m3u') return null;
    const detail = this.playlist(id);
    if (part === undefined && method === 'PATCH') {
      const { name, description } = read(UpdatePlaylistRequestSchema, data);
      const { playlist } = this.savePlaylist({
        ...detail,
        playlist: {
          ...detail.playlist,
          ...(name === undefined ? {} : { name }),
          ...(description === undefined ? {} : { description }),
        },
      });
      return json({ playlist });
    }
    if (part === undefined && method === 'DELETE') {
      this.library.removeCollection('playlist', id);
      return json({ status: 'deleted' });
    }
    if (part !== 'tracks') return null;
    if (method === 'POST') {
      const { trackId } = data as Record<string, unknown>;
      const track = this.library.tracks.get(String(trackId))?.track;
      if (!track) throw missing('Diesen Titel');
      const entry = {
        id: randomUUID(),
        playlistId: id,
        trackId: track.id,
        position: detail.entries.length,
        addedAt: now,
      };
      this.savePlaylist({
        ...detail,
        entries: [...detail.entries, { entry, track }],
      });
      return json({ entry, track }, 201);
    }
    if (method === 'PUT' && entryId === 'order') {
      const { entryIds } = read(ReorderPlaylistTracksRequestSchema, data);
      const place = new Map(entryIds.map((key, index) => [key, index]));
      const last = entryIds.length;
      return json(
        this.savePlaylist({
          ...detail,
          entries: [...detail.entries].sort(
            (a, b) =>
              (place.get(a.entry.id) ?? last) - (place.get(b.entry.id) ?? last),
          ),
        }),
      );
    }
    if (method === 'DELETE') {
      this.savePlaylist({
        ...detail,
        entries: detail.entries.filter(({ entry }) => entry.id !== entryId),
      });
      return json({ status: 'removed' });
    }
    return null;
  }

  private presets(): AudioPresetsListResponse {
    const remembered = this.library.recallResponse(PRESETS) as
      { customPresets: CustomAudioPreset[] } | undefined;
    return {
      builtInPresets: BUILT_IN_AUDIO_PRESETS.map(
        (entry) => entry.defaultDefinition,
      ),
      customPresets: remembered?.customPresets ?? [],
    };
  }

  private writePreset(
    method: string,
    pathname: string,
    data: unknown,
  ): Response | null {
    const id = decodeURIComponent(pathname.slice(PRESETS.length + 1));
    const { customPresets } = this.presets();
    const save = (next: CustomAudioPreset[]) => {
      this.library.rememberResponse(
        PRESETS,
        JSON.stringify({ customPresets: next }),
      );
    };
    const now = new Date().toISOString();
    if (method === 'POST' && id === '') {
      const { name, definition } = read(
        CreateCustomAudioPresetRequestSchema,
        data,
      );
      const preset: CustomAudioPreset = {
        id: randomUUID(),
        userId: LOCAL_USER_ID,
        name,
        basePresetId: definition.presetId,
        definition,
        createdAt: now,
        updatedAt: now,
      };
      save([...customPresets, preset]);
      return json({ preset }, 201);
    }
    const existing = customPresets.find((preset) => preset.id === id);
    if (!existing) throw missing('Diesen Filter');
    if (method === 'DELETE') {
      save(customPresets.filter((preset) => preset.id !== id));
      return json({ status: 'deleted' });
    }
    const { name, definition } = read(
      UpdateCustomAudioPresetRequestSchema,
      data,
    );
    const preset: CustomAudioPreset = {
      ...existing,
      name: name ?? existing.name,
      definition: definition ?? existing.definition,
      basePresetId: definition?.presetId ?? existing.basePresetId,
      updatedAt: now,
    };
    save(customPresets.map((item) => (item.id === id ? preset : item)));
    return json({ preset });
  }
}

/** Ordner, die schon in einem anderen stecken, zählen nicht doppelt. */
export function mergeFolders(
  folders: readonly string[],
  added: string,
): string[] {
  const next = path.resolve(added);
  if (folders.some((folder) => isInside(folder, next))) return [...folders];
  return [...folders.filter((folder) => !isInside(next, folder)), next];
}
