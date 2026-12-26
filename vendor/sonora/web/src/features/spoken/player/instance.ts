import type {
  AudiobookDetail,
  PodcastDetailResponse,
  SpokenContinue,
  SpokenHomeResponse,
  SpokenKind,
  SpokenProgress,
} from '@sonora/core';
import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { bookKey, HOME_KEY, podcastKey, spokenApi } from '../api.js';
import { itemId, SpokenPlayer, type SpokenItem } from './spoken-player.js';

const RATE_KEY = 'sonora:kopfkino-rate:';

function loadRate(kind: SpokenKind): number {
  try {
    const rate = Number(localStorage.getItem(RATE_KEY + kind));
    return Number.isFinite(rate) && rate >= 0.5 && rate <= 3 ? rate : 1;
  } catch {
    return 1;
  }
}

function storeRate(kind: SpokenKind, rate: number): void {
  try {
    localStorage.setItem(RATE_KEY + kind, String(rate));
  } catch {
    // Dann gilt es nur bis zum nächsten Start.
  }
}

/** Trägt die neue Stelle überall ein, wo sie zu sehen ist. */
export function applyProgress(
  queryClient: Pick<QueryClient, 'setQueryData'>,
  item: SpokenItem,
  progress: SpokenProgress,
): void {
  const id = itemId(item);
  const mark = <T extends { id: string; progress: SpokenProgress | null }>(
    entry: T,
  ): T => (entry.id === id ? { ...entry, progress } : entry);

  queryClient.setQueryData<SpokenHomeResponse>(HOME_KEY, (home) => {
    if (!home) return home;
    const others = home.continue.filter(
      (entry) => (entry.kind === 'book' ? entry.book : entry.episode).id !== id,
    );
    const now: SpokenContinue =
      item.kind === 'book'
        ? { kind: 'book', book: { ...item.book, progress } }
        : { kind: 'episode', episode: { ...item.episode, progress } };
    const isWorthResuming = !progress.isFinished && progress.positionSec > 0;
    return {
      ...home,
      continue: isWorthResuming ? [now, ...others] : others,
      newEpisodes: home.newEpisodes.map(mark),
      books: home.books.map(mark),
    };
  });
  if (item.kind === 'book') {
    queryClient.setQueryData<{ book: AudiobookDetail }>(bookKey(id), (data) =>
      data ? { book: mark(data.book) } : data,
    );
    return;
  }
  queryClient.setQueryData<InfiniteData<PodcastDetailResponse>>(
    podcastKey(item.episode.podcastId),
    (data) =>
      data
        ? {
            ...data,
            pages: data.pages.map((page) => ({
              ...page,
              episodes: page.episodes.map(mark),
            })),
          }
        : data,
  );
}

let player: SpokenPlayer | null = null;

/** Ein Abspieler für die ganze App; er überlebt den Weg zurück zur Musik. */
export function spokenPlayer(): SpokenPlayer {
  if (player) return player;
  const created = new SpokenPlayer({
    createAudio: () => {
      const audio = new Audio();
      // Auf der Seite sieht auch der Neustart nach einem Update, dass es läuft.
      document.body.append(audio);
      return audio;
    },
    getUrl: (item, partIndex) =>
      item.kind === 'book'
        ? spokenApi.bookPartUrl(item.book.id, partIndex)
        : spokenApi.episodeUrl(item.episode.id),
    save: (progress) => spokenApi.saveProgress(progress),
    fetchProgress: async (item) =>
      item.kind === 'book'
        ? (await spokenApi.book(item.book.id)).book.progress
        : (await spokenApi.episode(item.episode.id)).episode.progress,
    getArtwork: (item) =>
      item.kind === 'book'
        ? item.book.hasCover
          ? spokenApi.coverUrl('book', item.book.id, 512)
          : null
        : spokenApi.coverUrl('podcast', item.episode.podcastId, 512),
    loadRate,
    storeRate,
  });
  window.addEventListener('pagehide', () => {
    created.save();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') created.save();
  });
  player = created;
  return created;
}
