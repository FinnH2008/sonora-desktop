import type {
  AudiobookDetail,
  AudiobookFolder,
  FreeAudiobook,
  FreeAudiobookSearchQuery,
  OpenPodcastRequest,
  Podcast,
  PodcastDetailResponse,
  PodcastEpisode,
  PodcastSuggestion,
  SaveSpokenProgressRequest,
  SpokenHomeResponse,
  SpokenKind,
  SpokenProgress,
} from '@sonora/core';
import { sonoraApi } from '../../client.js';

const BASE = '/api/v1/spoken';
const at = (...segments: string[]) =>
  `${BASE}/${segments.map(encodeURIComponent).join('/')}`;
const send = (method: 'POST' | 'PUT' | 'DELETE', body?: unknown) => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const { request } = sonoraApi;

export const SPOKEN_KEY = 'spoken';
export const HOME_KEY = [SPOKEN_KEY, 'home'] as const;
export const bookKey = (id: string) => [SPOKEN_KEY, 'book', id] as const;
export const podcastKey = (id: string) => [SPOKEN_KEY, 'podcast', id] as const;

export const spokenApi = {
  home: () => request<SpokenHomeResponse>(at('home')),
  refresh: () => request<{ status: string }>(at('refresh'), send('POST')),

  searchPodcasts: (q: string, signal?: AbortSignal) =>
    request<{ items: PodcastSuggestion[] }>(
      `${at('podcasts', 'search')}?${new URLSearchParams({ q }).toString()}`,
      signal ? { signal } : {},
    ),
  openPodcast: (body: OpenPodcastRequest) =>
    request<{ podcast: Podcast }>(at('podcasts'), send('POST', body)),
  podcast: (id: string, offset = 0) =>
    request<PodcastDetailResponse>(
      `${at('podcasts', id)}?offset=${String(offset)}`,
    ),
  follow: (id: string, isFollowing: boolean) =>
    request<{ podcast: Podcast }>(
      at('podcasts', id, 'subscription'),
      send(isFollowing ? 'PUT' : 'DELETE'),
    ),
  episode: (id: string) =>
    request<{ episode: PodcastEpisode }>(at('episodes', id)),

  searchBooks: (query: FreeAudiobookSearchQuery, signal?: AbortSignal) =>
    request<{ items: FreeAudiobook[] }>(
      `${at('books', 'search')}?${new URLSearchParams(query).toString()}`,
      signal ? { signal } : {},
    ),
  openBook: (identifier: string) =>
    request<{ book: AudiobookDetail }>(
      at('books'),
      send('POST', { identifier }),
    ),
  book: (id: string) => request<{ book: AudiobookDetail }>(at('books', id)),
  shelve: (id: string, isOnShelf: boolean) =>
    request<{ book: AudiobookDetail }>(
      at('books', id, 'shelf'),
      send(isOnShelf ? 'PUT' : 'DELETE'),
    ),
  setFolder: (path: string | null) =>
    request<{ folder: AudiobookFolder }>(at('folder'), send('PUT', { path })),

  /** Übersteht auch das Schließen der App. */
  saveProgress: (body: SaveSpokenProgressRequest) =>
    request<{ progress: SpokenProgress }>(at('progress'), {
      ...send('PUT', body),
      keepalive: true,
    }),

  coverUrl: (kind: SpokenKind | 'podcast', id: string, size: 256 | 512) =>
    sonoraApi.getMediaUrl(
      at(kind === 'book' ? 'books' : 'podcasts', id, 'cover'),
      {
        size,
      },
    ),
  /** Bilder aus der Suche holt der Server, nicht der Browser. */
  artUrl: (url: string) => sonoraApi.getMediaUrl(at('art'), { url }),
  bookPartUrl: (id: string, index: number) =>
    sonoraApi.getMediaUrl(at('books', id, 'parts', String(index), 'audio')),
  episodeUrl: (id: string) =>
    sonoraApi.getMediaUrl(at('episodes', id, 'audio')),
};
