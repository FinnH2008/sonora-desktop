import {
  countOccasion,
  fitsOccasion,
  getOccasion,
  lowestAudioQuality,
  mixOccasion,
  type Occasion,
  type OccasionCandidate,
  OccasionQuerySchema,
  OCCASIONS,
  rankOccasionFiller,
  resolveAudioQuality,
} from '@sonora/core';
import type {
  Album,
  Artist,
  AudioCodec,
  Favorite,
  FavoritesResponse,
  GalaxyResponse,
  OccasionDetailResponse,
  OccasionSummary,
  PlayHistoryResponse,
  PlaylistDetailResponse,
  Track,
  UserPlayQueueState,
  UserTrackRating,
} from '@sonora/core';
import { json } from './http.js';
import type { Library, StoredTrack } from './library.js';

/**
 * Antwortet an Stelle des Servers aus der mitgenommenen Musik. Listen, Suche
 * und Detailseiten enthalten nur, was auch wirklich spielt. Was es hier nicht
 * gibt, ist `null`; dann sagt die App, dass sie die Verbindung braucht.
 */

const CODEC_LABELS: Record<AudioCodec, string> = {
  flac: 'FLAC',
  mp3: 'MP3',
  aac: 'AAC',
  vorbis: 'Ogg Vorbis',
  opus: 'Opus',
  wav: 'WAV',
};

/** Zwischenspiele und ganze DJ-Sets halten einen Abend nur auf. */
const FILLER_MS = { min: 75_000, max: 12 * 60_000 };

const collator = new Intl.Collator('de', {
  sensitivity: 'base',
  numeric: true,
});

function fold(value: string | null | undefined): string {
  return (value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function matches(needle: string, ...fields: (string | null | undefined)[]) {
  const haystack = fields.map(fold).join(' ');
  return fold(needle)
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

function isLossless(track: Track): boolean {
  return (
    track.codec === 'flac' ||
    track.codec === 'wav' ||
    track.container.toUpperCase() === 'ALAC'
  );
}

function hasQuality(track: Track, quality: string): boolean {
  const lossless = isLossless(track);
  if (quality === 'lossy') return !lossless;
  if (quality === 'lossless') return lossless;
  return (
    lossless &&
    ((track.bitsPerSample ?? 0) > 16 || (track.sampleRateHz ?? 0) > 48_000)
  );
}

function byDisc(a: Track, b: Track): number {
  return (
    a.discNumber - b.discNumber ||
    (a.trackNumber ?? 9999) - (b.trackNumber ?? 9999) ||
    collator.compare(a.title, b.title)
  );
}

function page<T>(items: T[], query: URLSearchParams) {
  const start = Number(/^mit-(\d+)$/.exec(query.get('cursor') ?? '')?.[1] ?? 0);
  const limit = Math.min(500, Math.max(1, Number(query.get('limit')) || 50));
  const end = start + limit;
  return {
    items: items.slice(start, end),
    nextCursor: end < items.length ? `mit-${String(end)}` : null,
    total: items.length,
  };
}

export class OfflineCatalog {
  constructor(private readonly library: Library) {}

  /** Beantwortet eine Leseanfrage oder liefert `null`. */
  answer(path: string, query: URLSearchParams): Response | null {
    const [resource = '', rawId, sub] = path
      .replace(/^\/api\/v1\//, '')
      .split('/');
    const id = rawId === undefined ? undefined : decodeURIComponent(rawId);
    if (sub === undefined && id === undefined) {
      const list = this.list(resource, query);
      return list === null ? null : json(list);
    }
    if (id === undefined) return null;
    const detail =
      sub === undefined
        ? this.detail(resource, id, query)
        : resource === 'tracks'
          ? this.trackPart(id, sub)
          : null;
    if (detail !== null) return json(detail);
    if (path === '/api/v1/discover/hubs') return json(this.hubs());
    if (path === '/api/v1/history/continue') {
      return json(this.filterItems(path));
    }
    if (path === '/api/v1/player/state') return this.playerState();
    if (path === '/api/v1/ai-playlists/status') {
      // Ein Download, der beim Trennen lief, stünde sonst für immer still.
      const status = this.library.recallResponse(path);
      return status === undefined
        ? null
        : json({ ...(status as object), download: null, wish: null });
    }
    return null;
  }

  /** Klangwerte und Jahre für mehrere Titel; der Server nimmt das als POST an. */
  features(trackIds: readonly string[]): Response {
    const stored = trackIds.flatMap((id) => this.library.tracks.get(id) ?? []);
    const years = stored.flatMap(({ track }) => {
      const year = this.library.albums.get(track.albumId ?? '')?.album
        .releaseYear;
      return year ? [[track.id, year] as const] : [];
    });
    return json({
      items: stored.flatMap(({ features }) => features ?? []),
      years: Object.fromEntries(years),
    });
  }

  /** Setzt oder entfernt einen Favoriten in der gemerkten Liste. */
  patchFavorite(
    entityType: 'track' | 'album' | 'artist',
    entityId: string,
    starred: boolean,
    userId: string,
  ): Favorite {
    const current = this.rememberedFavorites();
    const favorite: Favorite = {
      id: `offline-${entityType}-${entityId}`,
      userId,
      entityType,
      trackId: entityType === 'track' ? entityId : null,
      albumId: entityType === 'album' ? entityId : null,
      artistId: entityType === 'artist' ? entityId : null,
      createdAt: new Date().toISOString(),
    };
    const isOther = (item: { id: string }) => item.id !== entityId;
    const next: FavoritesResponse = {
      favorites: current.favorites.filter(
        (item) => (item.trackId ?? item.albumId ?? item.artistId) !== entityId,
      ),
      tracks: current.tracks.filter(isOther),
      albums: current.albums.filter(isOther),
      artists: current.artists.filter(isOther),
    };
    if (starred) {
      next.favorites.unshift(favorite);
      const track = this.library.tracks.get(entityId)?.track;
      const album = this.library.albums.get(entityId)?.album;
      const artist = this.library.artists.get(entityId);
      if (entityType === 'track' && track) next.tracks.unshift(track);
      if (entityType === 'album' && album) next.albums.unshift(album);
      if (entityType === 'artist' && artist) next.artists.unshift(artist);
    }
    this.library.rememberResponse('/api/v1/favorites', JSON.stringify(next));
    return favorite;
  }

  patchRating(
    trackId: string,
    rating: number | null,
    userId: string,
  ): UserTrackRating | null {
    const remembered = this.library.recallResponse('/api/v1/ratings') as
      { ratings: UserTrackRating[] } | undefined;
    const ratings = (remembered?.ratings ?? []).filter(
      (item) => item.trackId !== trackId,
    );
    const entry = rating
      ? { userId, trackId, rating, updatedAt: new Date().toISOString() }
      : null;
    if (entry) ratings.push(entry);
    this.library.rememberResponse(
      '/api/v1/ratings',
      JSON.stringify({ ratings }),
    );
    return entry;
  }

  savePlayerState(
    userId: string,
    body: {
      currentTrackId: string | null;
      positionMs?: number;
      queueTrackIds: string[];
      clientName?: string | null;
    },
  ): UserPlayQueueState {
    const find = (id: string) => this.library.tracks.get(id)?.track;
    const queueTracks = body.queueTrackIds
      .map(find)
      .filter((track) => track !== undefined);
    const state: UserPlayQueueState = {
      userId,
      currentTrackId: body.currentTrackId,
      currentTrack: body.currentTrackId
        ? (find(body.currentTrackId) ?? null)
        : null,
      positionMs: body.positionMs ?? 0,
      queueTrackIds: queueTracks.map((track) => track.id),
      queueTracks,
      updatedByClient: body.clientName ?? null,
      updatedAt: new Date().toISOString(),
    };
    this.library.rememberResponse(
      '/api/v1/player/state',
      JSON.stringify(state),
    );
    return state;
  }

  private list(resource: string, query: URLSearchParams): unknown {
    switch (resource) {
      case 'tracks':
        return page(this.listTracks(query), query);
      case 'albums':
        return page(this.listAlbums(query), query);
      case 'artists':
        return page(this.listArtists(query), query);
      case 'search':
        return this.search(query);
      case 'genres':
        return { genres: this.genres(query.get('libraryId')) };
      case 'codecs':
        return { codecs: this.codecs(query.get('libraryId')) };
      case 'libraries':
        return this.libraries();
      case 'playlists':
        return { playlists: this.playlists().map((item) => item.playlist) };
      case 'favorites':
        return this.favorites();
      case 'history':
        return this.filterItems('/api/v1/history');
      case 'occasions':
        return {
          occasions: OCCASIONS.map((item) => this.occasionSummary(item)),
        };
      case 'galaxy':
        return this.galaxy();
      case 'smart-playlists':
        return { smartPlaylists: [] };
      case 'collections':
        return { collections: [] };
      case 'jams':
        return { items: [] };
      default:
        return null;
    }
  }

  private detail(
    resource: string,
    id: string,
    query: URLSearchParams,
  ): unknown {
    if (resource === 'tracks') {
      const stored = this.library.tracks.get(id);
      return stored
        ? {
            track: stored.track,
            artists: stored.artists,
            genres: stored.genres,
          }
        : null;
    }
    if (resource === 'occasions') return this.occasion(id, query);
    if (resource === 'albums') {
      const stored = this.library.albums.get(id);
      return stored
        ? {
            ...stored,
            tracks: this.all((item) => item.track.albumId === id).sort(byDisc),
          }
        : null;
    }
    if (resource === 'artists') {
      const artist = this.library.artists.get(id);
      if (!artist) return null;
      const ofArtist = new URLSearchParams({ artistId: id });
      return {
        artist,
        albums: this.listAlbums(ofArtist),
        tracks: this.listTracks(ofArtist),
      };
    }
    if (resource === 'playlists') {
      return this.playlists().find((item) => item.playlist.id === id) ?? null;
    }
    return null;
  }

  private trackPart(id: string, part: string): unknown {
    const stored = this.library.tracks.get(id);
    if (!stored) return null;
    if (part === 'lyrics') {
      return {
        lyrics: stored.lyrics ?? {
          trackId: id,
          source: 'none',
          isSynced: false,
          instrumental: false,
          rawLyrics: null,
          lines: [],
          fetchedAt: new Date(stored.addedAt).toISOString(),
        },
      };
    }
    if (part === 'features' && stored.features) {
      return { trackId: id, features: stored.features };
    }
    return null;
  }

  /** Lieder für ein Fest aus dem Koffer; dieselbe Auswahl wie auf dem Server. */
  private occasionSongs(occasion: Occasion) {
    const christmas = getOccasion('weihnachten');
    const matches: OccasionCandidate[] = [];
    const fillers: OccasionCandidate[] = [];
    for (const {
      track,
      artists,
      genres,
      features,
    } of this.library.tracks.values()) {
      const about = {
        title: track.title,
        albumTitle:
          this.library.albums.get(track.albumId ?? '')?.album.title ?? '',
        artistName: artists.map((credit) => credit.artistName).join(' '),
        genres: genres.map((genre) => genre.name),
      };
      const candidate = {
        id: track.id,
        title: track.title,
        artistId: track.primaryArtistId,
      };
      if (fitsOccasion(occasion, about)) {
        matches.push(candidate);
        continue;
      }
      const isEveningLength =
        track.durationMs <= 1000 ||
        (track.durationMs >= FILLER_MS.min &&
          track.durationMs <= FILLER_MS.max);
      if (!isEveningLength) continue;
      if (christmas && fitsOccasion(christmas, about)) continue;
      const fit = rankOccasionFiller(occasion, {
        genres: about.genres,
        sound: features,
      });
      if (fit > 0) fillers.push({ ...candidate, fit });
    }
    return { matches, fillers };
  }

  private occasionSummary(occasion: Occasion): OccasionSummary {
    const { id, name, description } = occasion;
    const { matches, fillers } = this.occasionSongs(occasion);
    return {
      id,
      name,
      description,
      ...countOccasion(occasion, matches, fillers),
    };
  }

  private occasion(
    id: string,
    query: URLSearchParams,
  ): OccasionDetailResponse | null {
    const occasion = OCCASIONS.find((item) => item.id === id);
    const wanted = OccasionQuerySchema.safeParse(Object.fromEntries(query));
    if (!occasion || !wanted.success) return null;
    const { matches, fillers } = this.occasionSongs(occasion);
    const mixed = mixOccasion(
      occasion,
      matches,
      wanted.data.only ? [] : fillers,
      { day: new Date().toISOString().slice(0, 10), mix: wanted.data.mix },
    );
    const tracks = mixed.tracks.flatMap(
      (item) => this.library.tracks.get(item.id)?.track ?? [],
    );
    const { name, description } = occasion;
    return {
      occasion: {
        id: occasion.id,
        name,
        description,
        trackCount: tracks.length,
        matchCount: mixed.matchCount,
      },
      tracks,
    };
  }

  private all(keep: (item: StoredTrack) => boolean): Track[] {
    const found: Track[] = [];
    for (const item of this.library.tracks.values()) {
      if (keep(item)) found.push(item.track);
    }
    return found;
  }

  private byArtist(item: StoredTrack, artistId: string): boolean {
    return (
      item.track.primaryArtistId === artistId ||
      item.artists.some((credit) => credit.artistId === artistId)
    );
  }

  private listTracks(query: URLSearchParams): Track[] {
    const get = (name: string) => query.get(name);
    const onlyFavorites = ['true', '1'].includes(get('favoritesOnly') ?? '');
    const favorites = onlyFavorites
      ? new Set(this.rememberedFavorites().tracks.map((track) => track.id))
      : null;
    const libraryId = get('libraryId');
    const albumId = get('albumId');
    const artistId = get('artistId');
    const genreId = get('genreId');
    const codec = get('codec');
    const quality = get('quality');
    const q = get('q');
    const tracks = this.all(
      (item) =>
        (!libraryId || item.track.libraryId === libraryId) &&
        (!albumId || item.track.albumId === albumId) &&
        (!artistId || this.byArtist(item, artistId)) &&
        (!genreId || item.genres.some((genre) => genre.id === genreId)) &&
        (!codec || item.track.codec === codec) &&
        (!quality || hasQuality(item.track, quality)) &&
        (!favorites || favorites.has(item.track.id)) &&
        (!q ||
          matches(
            q,
            item.track.title,
            item.track.artistName,
            item.track.albumTitle,
          )),
    );
    const addedAt = (track: Track) =>
      this.library.tracks.get(track.id)?.addedAt ?? 0;
    switch (get('sortBy')) {
      case 'recent':
        return tracks.sort((a, b) => addedAt(b) - addedAt(a));
      case 'quality':
        return tracks.sort(
          (a, b) =>
            Number(isLossless(b)) - Number(isLossless(a)) ||
            (b.sampleRateHz ?? 0) - (a.sampleRateHz ?? 0) ||
            (b.bitrateKbps ?? 0) - (a.bitrateKbps ?? 0),
        );
      case 'year': {
        const year = (track: Track) =>
          this.library.albums.get(track.albumId ?? '')?.album.releaseYear ?? 0;
        return tracks.sort((a, b) => year(b) - year(a) || byDisc(a, b));
      }
      default:
        return albumId
          ? tracks.sort(byDisc)
          : tracks.sort((a, b) => collator.compare(a.title, b.title));
    }
  }

  private listAlbums(query: URLSearchParams): Album[] {
    const tracksByAlbum = new Map<string, StoredTrack[]>();
    for (const item of this.library.tracks.values()) {
      const albumId = item.track.albumId;
      if (!albumId) continue;
      const list = tracksByAlbum.get(albumId);
      if (list) list.push(item);
      else tracksByAlbum.set(albumId, [item]);
    }
    const get = (name: string) => query.get(name);
    const artistId = get('artistId');
    const genreId = get('genreId');
    const libraryId = get('libraryId');
    const codec = get('codec');
    const quality = get('quality');
    const q = get('q');
    const year = get('year');
    const releaseType = get('releaseType');
    const compilation = get('isCompilation');
    const newest = new Map<string, number>();
    const albums: Album[] = [];
    for (const [id, items] of tracksByAlbum) {
      const stored = this.library.albums.get(id);
      if (!stored) continue;
      const { album, artists } = stored;
      const some = (test: (item: StoredTrack) => boolean) => items.some(test);
      if (
        (artistId &&
          album.albumArtistId !== artistId &&
          !artists.some((credit) => credit.artistId === artistId) &&
          !some((item) => this.byArtist(item, artistId))) ||
        (genreId &&
          !some((item) => item.genres.some((genre) => genre.id === genreId))) ||
        (libraryId && !some((item) => item.track.libraryId === libraryId)) ||
        (codec && !some((item) => item.track.codec === codec)) ||
        (quality && !some((item) => hasQuality(item.track, quality))) ||
        (year && album.releaseYear !== Number(year)) ||
        (releaseType && (album.releaseType ?? 'album') !== releaseType) ||
        (compilation &&
          album.isCompilation !== ['true', '1'].includes(compilation)) ||
        (q &&
          !matches(
            q,
            album.title,
            ...artists.map((credit) => credit.artistName),
          ))
      ) {
        continue;
      }
      newest.set(id, Math.max(...items.map((item) => item.addedAt)));
      albums.push({
        ...album,
        // Vor 1.3.0 Gepacktes kennt sein Siegel noch nicht.
        quality:
          album.quality ??
          lowestAudioQuality(
            items.map((item) => resolveAudioQuality(item.track)),
          ),
      });
    }
    switch (get('sortBy')) {
      case 'recent':
        return albums.sort(
          (a, b) => (newest.get(b.id) ?? 0) - (newest.get(a.id) ?? 0),
        );
      case 'year':
        return albums.sort(
          (a, b) => (b.releaseYear ?? 0) - (a.releaseYear ?? 0),
        );
      default:
        return albums.sort((a, b) =>
          collator.compare(a.sortTitle ?? a.title, b.sortTitle ?? b.title),
        );
    }
  }

  private listArtists(query: URLSearchParams): Artist[] {
    const q = query.get('q');
    const libraryId = query.get('libraryId');
    const present = new Set<string>();
    for (const item of this.library.tracks.values()) {
      if (libraryId && item.track.libraryId !== libraryId) continue;
      if (item.track.primaryArtistId) present.add(item.track.primaryArtistId);
      for (const credit of item.artists) present.add(credit.artistId);
    }
    return [...present]
      .map((id) => this.library.artists.get(id))
      .filter((artist) => artist !== undefined)
      .filter((artist) => !q || matches(q, artist.name))
      .sort((a, b) =>
        collator.compare(a.sortName ?? a.name, b.sortName ?? b.name),
      );
  }

  private search(query: URLSearchParams) {
    const limit = Math.min(100, Number(query.get('limit')) || 25);
    return {
      query: query.get('q') ?? '',
      artists: this.listArtists(query).slice(0, limit),
      albums: this.listAlbums(query).slice(0, limit),
      tracks: this.listTracks(query).slice(0, limit),
    };
  }

  private genres(libraryId: string | null) {
    const found = new Map<
      string,
      { id: string; name: string; tracks: number; albums: Set<string> }
    >();
    for (const { track, genres } of this.library.tracks.values()) {
      if (libraryId && track.libraryId !== libraryId) continue;
      for (const genre of genres) {
        const entry = found.get(genre.id) ?? {
          ...genre,
          tracks: 0,
          albums: new Set<string>(),
        };
        entry.tracks += 1;
        if (track.albumId) entry.albums.add(track.albumId);
        found.set(genre.id, entry);
      }
    }
    return [...found.values()]
      .sort((a, b) => b.tracks - a.tracks)
      .map(({ id, name, tracks, albums }) => ({
        id,
        name,
        trackCount: tracks,
        albumCount: albums.size,
      }));
  }

  private codecs(libraryId: string | null) {
    const found = new Map<
      AudioCodec,
      { tracks: number; albums: Set<string> }
    >();
    for (const { track } of this.library.tracks.values()) {
      if (libraryId && track.libraryId !== libraryId) continue;
      const entry = found.get(track.codec) ?? {
        tracks: 0,
        albums: new Set<string>(),
      };
      entry.tracks += 1;
      if (track.albumId) entry.albums.add(track.albumId);
      found.set(track.codec, entry);
    }
    return [...found].map(([codec, { tracks, albums }]) => ({
      codec,
      label: CODEC_LABELS[codec],
      trackCount: tracks,
      albumCount: albums.size,
    }));
  }

  private libraries(): unknown {
    const remembered = this.library.recallResponse('/api/v1/libraries') as
      { libraries: { id: string }[] } | undefined;
    if (!remembered) return null;
    return {
      libraries: remembered.libraries
        .map((entry) => {
          const tracks = this.all((item) => item.track.libraryId === entry.id);
          return {
            ...entry,
            trackCount: tracks.length,
            albumCount: new Set(tracks.map((track) => track.albumId)).size,
          };
        })
        .filter((entry) => entry.trackCount > 0),
    };
  }

  private playlists(): PlaylistDetailResponse[] {
    return [...this.library.collections.values()]
      .filter((collection) => collection.kind === 'playlist')
      .map((collection) => {
        const detail = collection.detail as PlaylistDetailResponse;
        return {
          playlist: detail.playlist,
          entries: detail.entries.filter(({ track }) =>
            this.library.tracks.has(track.id),
          ),
        };
      });
  }

  private rememberedFavorites(): FavoritesResponse {
    return (
      (this.library.recallResponse('/api/v1/favorites') as
        FavoritesResponse | undefined) ?? {
        favorites: [],
        tracks: [],
        albums: [],
        artists: [],
      }
    );
  }

  private favorites(): FavoritesResponse {
    const remembered = this.rememberedFavorites();
    const albumIds = new Set(
      this.all(() => true).map((track) => track.albumId),
    );
    return {
      favorites: remembered.favorites,
      tracks: remembered.tracks.filter((t) => this.library.tracks.has(t.id)),
      albums: remembered.albums.filter((album) => albumIds.has(album.id)),
      artists: remembered.artists.filter((a) => this.library.artists.has(a.id)),
    };
  }

  private filterItems(key: string): PlayHistoryResponse {
    const remembered = this.library.recallResponse(key) as
      PlayHistoryResponse | undefined;
    return {
      items: (remembered?.items ?? []).filter(({ track }) =>
        this.library.tracks.has(track.id),
      ),
    };
  }

  private playerState(): Response | null {
    const state = this.library.recallResponse('/api/v1/player/state') as
      UserPlayQueueState | undefined;
    if (!state) return null;
    const has = (track: Track) => this.library.tracks.has(track.id);
    const queueTracks = state.queueTracks.filter(has);
    const currentTrack =
      state.currentTrack && has(state.currentTrack) ? state.currentTrack : null;
    return json({
      ...state,
      currentTrack,
      currentTrackId: currentTrack?.id ?? null,
      queueTracks,
      queueTrackIds: queueTracks.map((track) => track.id),
    });
  }

  private galaxy(): GalaxyResponse | null {
    const remembered = this.library.recallResponse('/api/v1/galaxy') as
      GalaxyResponse | undefined;
    if (!remembered) return null;
    const stars = remembered.stars.filter((star) =>
      this.library.tracks.has(star.id),
    );
    return {
      ...remembered,
      stars,
      regions: stars.length ? remembered.regions : [],
    };
  }

  private hubs() {
    const recent = new URLSearchParams({ sortBy: 'recent' });
    const decades = new Map<number, { albums: number; tracks: number }>();
    const albums = this.listAlbums(recent);
    for (const album of albums) {
      if (album.releaseYear === null) continue;
      const decade = Math.floor(album.releaseYear / 10) * 10;
      const entry = decades.get(decade) ?? { albums: 0, tracks: 0 };
      entry.albums += 1;
      entry.tracks += this.all((t) => t.track.albumId === album.id).length;
      decades.set(decade, entry);
    }
    const remembered = this.library.recallResponse('/api/v1/discover/hubs') as
      { mostPlayedTracks: Track[]; forgottenGems: Track[] } | undefined;
    const has = (track: Track) => this.library.tracks.has(track.id);
    return {
      recentlyAddedAlbums: albums.slice(0, 20),
      mostPlayedTracks: (remembered?.mostPlayedTracks ?? []).filter(has),
      forgottenGems: (remembered?.forgottenGems ?? []).filter(has),
      moodHubs: [],
      decades: [...decades]
        .sort(([a], [b]) => b - a)
        .map(([decade, counts]) => ({
          decade,
          label: `${String(decade)}er`,
          albumCount: counts.albums,
          trackCount: counts.tracks,
        })),
      genres: this.genres(null),
      collections: [],
    };
  }
}
