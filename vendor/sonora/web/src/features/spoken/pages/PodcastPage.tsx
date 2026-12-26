import type { Podcast } from '@sonora/core';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useToast } from '../../../design-system/components.js';
import { SPRING } from '../../../studio/motion.js';
import { triggerHapticFeedback } from '../../../utils/gestures.js';
import { HOME_KEY, podcastKey, spokenApi } from '../api.js';
import { EpisodeRow } from '../EpisodeRow.js';
import { plural } from '../format.js';
import { Loading, Section, Trouble } from '../PageParts.js';
import { useSpokenLauncher } from '../player/useSpoken.js';
import { Prose } from '../Prose.js';
import { RibbonIcon } from '../room-icons.js';
import { SpokenCover } from '../SpokenCover.js';

export function PodcastPage({ id }: { id: string }) {
  const launcher = useSpokenLauncher();
  const query = useInfiniteQuery({
    queryKey: podcastKey(id),
    queryFn: ({ pageParam }) => spokenApi.podcast(id, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.episodes.length, 0);
      return last.episodes.length > 0 && loaded < last.total
        ? loaded
        : undefined;
    },
  });
  const podcast = query.data?.pages[0]?.podcast;
  if (!podcast) {
    return query.isError ? (
      <Trouble
        error={query.error}
        onRetry={() => {
          void query.refetch();
        }}
      />
    ) : (
      <Loading rows={5} />
    );
  }
  const episodes = query.data?.pages.flatMap((page) => page.episodes) ?? [];
  return (
    <article>
      <Head podcast={podcast} />
      <Section title={plural(podcast.episodeCount, 'Folge', 'Folgen')}>
        {podcast.lastError ? (
          <p role="status" className="kk-note !pt-0">
            Beim letzten Nachsehen hat der Anbieter nicht geantwortet. Die Liste
            kann älter sein.
          </p>
        ) : null}
        <ul>
          {episodes.map((episode, index) => (
            <EpisodeRow
              key={episode.id}
              episode={episode}
              index={index}
              launcher={launcher}
            />
          ))}
        </ul>
        {query.hasNextPage ? (
          <button
            type="button"
            className="kk-quiet st-focus mt-4"
            disabled={query.isFetchingNextPage}
            onClick={() => {
              void query.fetchNextPage();
            }}
          >
            {query.isFetchingNextPage ? 'Lädt …' : 'Ältere Folgen'}
          </button>
        ) : null}
      </Section>
    </article>
  );
}

function Head({ podcast }: { podcast: Podcast }) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const follow = useMutation({
    mutationFn: (isFollowing: boolean) =>
      spokenApi.follow(podcast.id, isFollowing),
    onSuccess: ({ podcast: next }) => {
      triggerHapticFeedback(10);
      void queryClient.invalidateQueries({ queryKey: podcastKey(podcast.id) });
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      pushToast(
        next.isSubscribed
          ? 'Abonniert. Neue Folgen kommen von selbst.'
          : 'Abo beendet',
        'success',
      );
    },
    onError: (err) => {
      pushToast(err.message, 'danger');
    },
  });
  const isFollowing = follow.isPending
    ? follow.variables
    : podcast.isSubscribed;
  return (
    <>
      <div className="kk-about">
        <motion.div
          className="kk-about__cover"
          initial={{ opacity: 0, rotate: -5, y: 18 }}
          animate={{ opacity: 1, rotate: -1.5, y: 0 }}
          transition={{ ...SPRING.bouncy, delay: 0.05 }}
        >
          <SpokenCover
            src={
              podcast.hasCover
                ? spokenApi.coverUrl('podcast', podcast.id, 512)
                : null
            }
            title={podcast.title}
            author={podcast.author}
            isSquare
            isEager
          />
        </motion.div>
        <div className="kk-about__text">
          <h1>{podcast.title}</h1>
          {podcast.author ? (
            <p className="kk-about__by">{podcast.author}</p>
          ) : null}
          <div className="kk-about__keys">
            <motion.button
              type="button"
              className={`${isFollowing ? 'kk-quiet' : 'kk-cta'} st-focus`}
              aria-pressed={isFollowing}
              disabled={follow.isPending}
              whileTap={{ scale: 0.96 }}
              transition={SPRING.bouncy}
              onClick={() => {
                follow.mutate(!podcast.isSubscribed);
              }}
            >
              <RibbonIcon size={18} isFilled={isFollowing} />
              {isFollowing ? 'Abonniert' : 'Abonnieren'}
            </motion.button>
          </div>
        </div>
      </div>
      {podcast.description ? (
        <Section title="Worum es geht">
          <Prose text={podcast.description} />
        </Section>
      ) : null}
    </>
  );
}
