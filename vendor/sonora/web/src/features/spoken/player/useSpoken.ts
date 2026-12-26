import type { Audiobook, PodcastEpisode } from '@sonora/core';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { useToast } from '../../../design-system/components.js';
import { triggerHapticFeedback } from '../../../utils/gestures.js';
import { bookKey, spokenApi } from '../api.js';
import { spokenPlayer } from './instance.js';
import { itemId, type SpokenItem, type SpokenState } from './spoken-player.js';

export function useSpoken(): SpokenState {
  const player = spokenPlayer();
  return useSyncExternalStore(player.subscribe, player.getState);
}

/** Die Stelle auf die Sekunde; nur dort verwenden, wo sie zu sehen ist. */
export function useSpokenSecond(): number {
  const player = spokenPlayer();
  return useSyncExternalStore(player.subscribeTime, () =>
    Math.floor(player.getPosition()),
  );
}

/** Kapitelwechsel, ohne bei jeder Sekunde neu zu zeichnen. */
export function useSpokenChapterIndex(): number {
  const player = spokenPlayer();
  return useSyncExternalStore(
    player.subscribeTime,
    () => player.chapter?.index ?? -1,
  );
}

/** Uhr für den Schlaf-Timer. */
export function useNow(isRunning: boolean, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!isRunning) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      clearInterval(timer);
    };
  }, [isRunning, everyMs]);
  return now;
}

export interface SpokenLauncher {
  /** Kennung von dem, was gerade geholt wird. */
  loadingId: string | null;
  playBook: (book: Pick<Audiobook, 'id'>, fromSec?: number) => void;
  playEpisode: (episode: PodcastEpisode, fromSec?: number) => void;
}

/** Startet Bücher und Folgen dort, wo zuletzt ein Gerät aufgehört hat. */
export function useSpokenLauncher(): SpokenLauncher {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const launch = useCallback(
    (id: string, find: () => Promise<SpokenItem>, fromSec?: number) => {
      const player = spokenPlayer();
      triggerHapticFeedback(10);
      const { item } = player.getState();
      if (item && itemId(item) === id) {
        player.start(item, fromSec);
        return;
      }
      player.unlock();
      setLoadingId(id);
      find()
        .then((found) => {
          player.start(found, fromSec);
        })
        .catch((err: unknown) => {
          pushToast(
            err instanceof Error
              ? err.message
              : 'Das lässt sich gerade nicht abspielen.',
            'danger',
          );
        })
        .finally(() => {
          setLoadingId((current) => (current === id ? null : current));
        });
    },
    [pushToast],
  );

  const playBook = useCallback<SpokenLauncher['playBook']>(
    ({ id }, fromSec) => {
      launch(
        id,
        async () => {
          const data = await queryClient.fetchQuery({
            queryKey: bookKey(id),
            queryFn: () => spokenApi.book(id),
            staleTime: 0,
          });
          return { kind: 'book', book: data.book };
        },
        fromSec,
      );
    },
    [launch, queryClient],
  );
  const playEpisode = useCallback<SpokenLauncher['playEpisode']>(
    (episode, fromSec) => {
      launch(
        episode.id,
        async () => {
          const fresh = await spokenApi
            .episode(episode.id)
            .catch(() => ({ episode }));
          return { kind: 'episode', episode: fresh.episode };
        },
        fromSec,
      );
    },
    [launch],
  );
  return { loadingId, playBook, playEpisode };
}
