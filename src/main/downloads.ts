import type {
  AlbumDetailResponse,
  ArtistDetailResponse,
  FavoritesResponse,
  PlaylistDetailResponse,
  Track,
  TrackAudioFeatures,
  TrackDetailResponse,
  TrackLyrics,
} from '@sonora/core';
import fs from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type {
  CollectionKind,
  CollectionView,
  DownloadQuality,
} from '../shared/state.js';
import { DesktopError, isDiskFull, OfflineError } from './errors.js';
import { Library } from './library.js';
import type { ServerLink } from './server-link.js';

const PARALLEL = 2;
const MAX_ATTEMPTS = 3;
export const FAVORITES_ID = 'favorites';

/** Formate, die Chromium nicht abspielt; der Server wandelt sie um. */
const NEEDS_CONVERSION =
  /ALAC|AIFF|\bAPE\b|MONKEY|WAVPACK|DSD|DSF|DFF|WMA|ASF/i;
const NEEDS_CONVERSION_FILE = /\.(?:aiff?|ape|wv|dsf|dff|wma|alac)$/i;

/** Womit der Server einen Titel für unterwegs ausliefert. */
export function streamQuery(track: Track, quality: DownloadQuality): string {
  const lossless = track.codec === 'flac' || track.codec === 'wav';
  const small = (track.bitrateKbps ?? Infinity) <= 200;
  if (quality === 'compact' && (lossless || !small)) {
    return 'format=opus&maxBitrate=192';
  }
  return NEEDS_CONVERSION.test(track.container) ||
    NEEDS_CONVERSION_FILE.test(track.filePath)
    ? 'format=aac&maxBitrate=320'
    : 'format=raw&maxBitrate=9216';
}

interface Active {
  abort: AbortController;
  progress: number;
}

function pluralTracks(count: number): string {
  return count === 1 ? '1 Titel' : `${String(count)} Titel`;
}

/** Holt Sammlungen vom Server und lädt ihre Titel der Reihe nach. */
export class Downloads {
  private readonly active = new Map<string, Active>();
  private readonly waiters = new Set<() => void>();
  private paused = false;
  private problem: string | null = null;
  private closed = false;
  private readonly albumRequests = new Map<string, Promise<void>>();
  private readonly artistRequests = new Map<string, Promise<void>>();
  private readonly lyricsTried = new Set<string>();
  private readonly lyricsAbort = new AbortController();
  private isFetchingLyrics = false;

  constructor(
    private readonly options: {
      library: Library;
      link: ServerLink;
      getQuality: () => DownloadQuality;
      onChange: () => void;
    },
  ) {}

  get transfer() {
    return {
      waiting: this.pendingIds().length,
      paused: this.paused,
      problem: this.problem,
    };
  }

  /** Nimmt eine Sammlung mit und meldet zurück, sobald alles da ist. */
  async add(kind: CollectionKind, id: string): Promise<void> {
    await this.fetchCollection(kind, id);
    const { library } = this.options;
    const collection = library.collections.get(Library.collectionKey(kind, id));
    if (kind === 'favorites' && collection?.trackIds.length === 0) {
      library.removeCollection(kind, id);
      throw new DesktopError(
        'NO_FAVORITES',
        'Du hast noch keine Lieblingstitel. Tippe bei einem Titel auf das Herz.',
      );
    }
    library.enqueue(
      (collection?.trackIds ?? []).filter(
        (trackId) => library.queue.get(trackId)?.failed !== null,
      ),
    );
    this.problem = null;
    this.paused = false;
    this.changed();
    this.pump();
  }

  /** Wartet, bis zu dieser Sammlung nichts mehr aussteht. */
  async settled(kind: CollectionKind, id: string): Promise<number> {
    const { library } = this.options;
    const key = Library.collectionKey(kind, id);
    for (;;) {
      const trackIds = library.collections.get(key)?.trackIds ?? [];
      const open = trackIds.some(
        (trackId) => library.queue.get(trackId)?.failed === null,
      );
      if (!open || this.closed || this.paused) {
        return trackIds.filter((trackId) => library.tracks.has(trackId)).length;
      }
      await new Promise<void>((resolve) => this.waiters.add(resolve));
    }
  }

  remove(kind: CollectionKind, id: string): void {
    const { library } = this.options;
    library.removeCollection(kind, id);
    library.dropOrphans();
    for (const [trackId, item] of this.active) {
      if (!library.queue.has(trackId)) item.abort.abort();
    }
    this.changed();
  }

  /** Nimmt einen Titel aus jeder Einzelauswahl; in Alben bleibt er liegen. */
  removeTrack(trackId: string): void {
    const { library } = this.options;
    for (const collection of [...library.collections.values()]) {
      if (!collection.trackIds.includes(trackId)) continue;
      const trackIds = collection.trackIds.filter((id) => id !== trackId);
      if (collection.kind === 'track' || trackIds.length === 0) {
        library.removeCollection(collection.kind, collection.id);
      } else {
        library.saveCollection({ ...collection, trackIds });
      }
    }
    library.dropOrphans();
    this.active.get(trackId)?.abort.abort();
    this.changed();
  }

  pause(): void {
    this.paused = true;
    for (const { abort } of this.active.values()) abort.abort();
    this.changed();
  }

  resume(): void {
    const { library } = this.options;
    this.paused = false;
    this.problem = null;
    library.enqueue(
      [...library.queue.values()]
        .filter((entry) => entry.failed !== null)
        .map((entry) => entry.trackId),
    );
    this.changed();
    this.pump();
  }

  /** Startet alles, was wartet, solange der Server da ist. */
  pump(): void {
    if (this.paused || this.closed || !this.options.link.isOnline) return;
    for (const trackId of this.pendingIds()) {
      if (this.active.size >= PARALLEL) return;
      if (this.active.has(trackId)) continue;
      const item: Active = { abort: new AbortController(), progress: 0 };
      this.active.set(trackId, item);
      void this.run(trackId, item);
    }
    if (this.active.size === 0) void this.fetchMissingLyrics();
  }

  /**
   * Songtexte kommen nach der Musik: Fehlt einer, sucht ihn der Server im
   * Internet, und das dauert je Titel einige Sekunden.
   */
  private async fetchMissingLyrics(): Promise<void> {
    if (this.isFetchingLyrics) return;
    this.isFetchingLyrics = true;
    const { library, link } = this.options;
    const { signal } = this.lyricsAbort;
    try {
      for (const { track, lyrics } of [...library.tracks.values()]) {
        // Neue Musik geht vor; danach geht es hier von selbst weiter.
        if (this.closed || !link.isOnline || this.active.size > 0) return;
        if (lyrics || this.lyricsTried.has(track.id)) continue;
        this.lyricsTried.add(track.id);
        try {
          const path = `/api/v1/tracks/${encodeURIComponent(track.id)}/lyrics`;
          const ask = async (query: string) =>
            (
              (await link.getJson(`${path}${query}`, signal)) as {
                lyrics: TrackLyrics;
              }
            ).lyrics;
          const first = await ask('');
          const found = first.searchPending
            ? await ask('?refresh=true').catch(() => first)
            : first;
          if (this.closed) return;
          library.saveLyrics(track.id, { ...found, searchPending: false });
        } catch (error) {
          if (!(error instanceof OfflineError)) continue;
          this.lyricsTried.delete(track.id);
          return;
        }
      }
    } finally {
      this.isFetchingLyrics = false;
    }
  }

  /** Holt Playlists und Favoriten neu, damit Neues von selbst mitkommt. */
  async refresh(only?: CollectionKind): Promise<void> {
    const { library } = this.options;
    for (const { kind, id } of [...library.collections.values()]) {
      if (kind === 'track' || (only && kind !== only)) continue;
      try {
        await this.fetchCollection(kind, id);
      } catch (error) {
        if (error instanceof OfflineError) return;
        // Auf dem Server gelöscht: Was mitgenommen ist, bleibt trotzdem.
      }
      if (this.closed) return;
      const trackIds =
        library.collections.get(Library.collectionKey(kind, id))?.trackIds ??
        [];
      library.enqueue(trackIds.filter((item) => !library.queue.has(item)));
    }
    library.dropOrphans();
    this.changed();
    this.pump();
  }

  views(): CollectionView[] {
    const { library } = this.options;
    return [...library.collections.values()]
      .sort((a, b) => b.addedAt - a.addedAt)
      .map((collection) => {
        let done = 0;
        let bytes = 0;
        let failed = 0;
        let partial = 0;
        for (const id of collection.trackIds) {
          const stored = library.tracks.get(id);
          if (stored) {
            done += 1;
            bytes += stored.bytes;
          } else if (library.queue.get(id)?.failed) failed += 1;
          else partial += this.active.get(id)?.progress ?? 0;
        }
        const total = collection.trackIds.length;
        return {
          kind: collection.kind,
          id: collection.id,
          title: collection.title,
          subtitle: collection.subtitle,
          coverId: collection.coverId,
          albumId:
            collection.kind === 'album'
              ? collection.id
              : collection.kind === 'track'
                ? (library.tracks.get(collection.id)?.track.albumId ?? null)
                : null,
          total,
          done,
          failed,
          progress: total === 0 ? 1 : (done + partial) / total,
          bytes,
        };
      });
  }

  close(): void {
    this.closed = true;
    this.lyricsAbort.abort();
    for (const { abort } of this.active.values()) abort.abort();
    this.wake();
  }

  private pendingIds(): string[] {
    return [...this.options.library.queue.values()]
      .filter((entry) => entry.failed === null)
      .map((entry) => entry.trackId);
  }

  private wake(): void {
    const waiting = [...this.waiters];
    this.waiters.clear();
    for (const resolve of waiting) resolve();
  }

  private changed(): void {
    this.wake();
    if (!this.closed) this.options.onChange();
  }

  private async fetchCollection(
    kind: CollectionKind,
    id: string,
  ): Promise<void> {
    const { library, link } = this.options;
    const path = encodeURIComponent(id);
    if (kind === 'album') {
      const detail = (await link.getJson(
        `/api/v1/albums/${path}`,
      )) as AlbumDetailResponse;
      if (this.closed) return;
      library.saveAlbum({ album: detail.album, artists: detail.artists });
      library.saveCollection({
        kind,
        id,
        title: detail.album.title,
        subtitle: detail.artists.map((artist) => artist.artistName).join(', '),
        coverId: detail.album.coverArtPath ? detail.album.id : null,
        trackIds: detail.tracks.map((track) => track.id),
        detail: null,
      });
      if (detail.album.coverArtPath) await this.fetchCover(id);
      return;
    }
    if (kind === 'track') {
      const { track } = (await link.getJson(
        `/api/v1/tracks/${path}`,
      )) as TrackDetailResponse;
      if (this.closed) return;
      await this.saveList(kind, id, track.title, track.artistName ?? '', [
        track,
      ]);
      return;
    }
    if (kind === 'playlist') {
      const detail = (await link.getJson(
        `/api/v1/playlists/${path}`,
      )) as PlaylistDetailResponse;
      if (this.closed) return;
      const tracks = detail.entries.map((entry) => entry.track);
      await this.saveList(
        kind,
        id,
        detail.playlist.name,
        `Playlist, ${pluralTracks(tracks.length)}`,
        tracks,
        detail,
      );
      return;
    }
    const favorites = (await link.getJson(
      '/api/v1/favorites',
    )) as FavoritesResponse;
    if (this.closed) return;
    library.rememberResponse('/api/v1/favorites', JSON.stringify(favorites));
    await this.saveList(
      kind,
      FAVORITES_ID,
      'Favoriten',
      pluralTracks(favorites.tracks.length),
      favorites.tracks,
    );
  }

  private async saveList(
    kind: CollectionKind,
    id: string,
    title: string,
    subtitle: string,
    tracks: Track[],
    detail: unknown = null,
  ): Promise<void> {
    const front = tracks.find((track) => track.coverArtPath);
    const coverId = front ? (front.albumId ?? front.id) : null;
    this.options.library.saveCollection({
      kind,
      id,
      title,
      subtitle,
      coverId,
      trackIds: [...new Set(tracks.map((track) => track.id))],
      detail,
    });
    if (coverId) await this.fetchCover(coverId);
  }

  private async run(trackId: string, item: Active): Promise<void> {
    const { library } = this.options;
    try {
      await this.fetchTrack(trackId, item);
    } catch (error) {
      await fs.promises
        .rm(library.partialPath(trackId), { force: true })
        .catch(() => undefined);
      if (!this.closed) this.handleFailure(trackId, item, error);
    } finally {
      this.active.delete(trackId);
      if (!this.closed) {
        this.changed();
        this.pump();
      }
    }
  }

  private handleFailure(trackId: string, item: Active, error: unknown): void {
    const { library, link } = this.options;
    if (item.abort.signal.aborted || !link.isOnline) return;
    if (isDiskFull(error)) {
      this.problem =
        'Die Festplatte ist voll. Mach Platz und lade dann weiter.';
      this.paused = true;
      return;
    }
    if (error instanceof DesktopError && error.status === 401) {
      this.problem = 'Melde dich neu an, dann geht es weiter.';
      this.paused = true;
      return;
    }
    const entry = library.queue.get(trackId);
    if (!entry) return;
    const attempts = entry.attempts + 1;
    const gone = error instanceof DesktopError && error.status === 404;
    library.updateQueue({
      trackId,
      attempts,
      failed:
        gone || attempts >= MAX_ATTEMPTS
          ? gone
            ? 'Der Titel ist nicht mehr auf dem Server.'
            : error instanceof DesktopError
              ? error.message
              : 'Der Titel ließ sich nicht laden.'
          : null,
    });
  }

  private async fetchTrack(trackId: string, item: Active): Promise<void> {
    const { library, link } = this.options;
    const { signal } = item.abort;
    const path = `/api/v1/tracks/${encodeURIComponent(trackId)}`;
    const detail = (await link.getJson(path, signal)) as TrackDetailResponse;
    const { track } = detail;
    // Klangwerte sind Beigabe: Fehlen sie, spielt der Titel trotzdem.
    const [features] = await Promise.all([
      link
        .getJson(`${path}/features`, signal)
        .then((data) => (data as { features: TrackAudioFeatures }).features)
        .catch(() => null),
      this.fetchSurroundings(detail),
    ]);
    signal.throwIfAborted();

    const response = await link.request(
      `/api/stream/${encodeURIComponent(trackId)}?${streamQuery(track, this.options.getQuality())}`,
      { signal },
    );
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new DesktopError(
        'HTTP_ERROR',
        `Der Server hat mit ${String(response.status)} geantwortet.`,
        response.status,
      );
    }
    const announced = Number(response.headers.get('content-length')) || 0;
    const expected = announced || track.fileSizeBytes || 1;
    let received = 0;
    const partial = library.partialPath(trackId);
    const { body } = response;
    await pipeline(
      Readable.fromWeb(body as Parameters<typeof Readable.fromWeb>[0]),
      async function* (source: AsyncIterable<Uint8Array>) {
        for await (const chunk of source) {
          received += chunk.byteLength;
          item.progress = Math.min(0.99, received / expected);
          yield chunk;
        }
      },
      fs.createWriteStream(partial),
      { signal },
    );
    if (received === 0 || (announced > 0 && received !== announced)) {
      throw new DesktopError(
        'INCOMPLETE',
        `Der Titel kam nicht vollständig an (${String(received)} Bytes).`,
      );
    }
    // Inzwischen entfernt? Dann nichts mehr ablegen.
    if (!library.queue.has(trackId) || this.closed) {
      await fs.promises.rm(partial, { force: true });
      return;
    }
    await fs.promises.rename(partial, library.audioPath(trackId));
    if (this.closed) return;
    library.saveTrack(
      {
        track,
        artists: detail.artists,
        genres: detail.genres,
        lyrics: null,
        features,
      },
      response.headers.get('content-type') ?? 'audio/mpeg',
      received,
    );
  }

  /** Album, Künstler und Bilder, je einmal pro Lauf. */
  private async fetchSurroundings(detail: TrackDetailResponse): Promise<void> {
    const { library, link } = this.options;
    const { track } = detail;
    const once = (
      requests: Map<string, Promise<void>>,
      id: string,
      work: () => Promise<void>,
    ) => {
      const running = requests.get(id);
      if (running) return running;
      const started = work().catch(() => {
        requests.delete(id);
      });
      requests.set(id, started);
      return started;
    };
    const { albumId } = track;
    const jobs: Promise<void>[] = [];
    if (albumId && !library.albums.has(albumId)) {
      jobs.push(
        once(this.albumRequests, albumId, async () => {
          const data = (await link.getJson(
            `/api/v1/albums/${encodeURIComponent(albumId)}`,
          )) as AlbumDetailResponse;
          if (this.closed) return;
          library.saveAlbum({ album: data.album, artists: data.artists });
        }),
      );
    }
    const artistIds = new Set(detail.artists.map((credit) => credit.artistId));
    if (track.primaryArtistId) artistIds.add(track.primaryArtistId);
    for (const artistId of artistIds) {
      if (library.artists.has(artistId)) continue;
      jobs.push(
        once(this.artistRequests, artistId, async () => {
          const data = (await link.getJson(
            `/api/v1/artists/${encodeURIComponent(artistId)}`,
          )) as ArtistDetailResponse;
          if (this.closed) return;
          library.saveArtist(data.artist);
          if (data.artist.imagePath) await this.fetchCover(artistId);
        }),
      );
    }
    if (track.coverArtPath) jobs.push(this.fetchCover(albumId ?? track.id));
    await Promise.all(jobs);
  }

  private async fetchCover(id: string): Promise<void> {
    const { library, link } = this.options;
    if (library.findCover(id)) return;
    try {
      const response = await link.request(
        `/api/v1/cover/${encodeURIComponent(id)}?size=512`,
      );
      const mime = response.headers.get('content-type') ?? '';
      if (!response.ok || !mime.startsWith('image/')) {
        await response.body?.cancel();
        return;
      }
      const data = new Uint8Array(await response.arrayBuffer());
      if (!this.closed) await library.saveCover(id, mime, data);
    } catch {
      // Ohne Bild zeigt die Oberfläche ihren Platzhalter.
    }
  }
}
