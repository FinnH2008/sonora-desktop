import type { Podcast } from '@sonora/core';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useToast } from '../../../design-system/components.js';
import { SPRING, staggerDelay } from '../../../studio/motion.js';
import { HOME_KEY, spokenApi } from '../api.js';
import { EpisodeRow } from '../EpisodeRow.js';
import { friendlyDate, plural } from '../format.js';
import { Loading, PageTitle, Section, Trouble } from '../PageParts.js';
import { useSpokenLauncher } from '../player/useSpoken.js';
import { goTo } from '../route.js';
import { SpokenCover } from '../SpokenCover.js';
import { useHome } from '../useHome.js';

/** So lange braucht der Server ungefähr, um überall nachzusehen. */
const LOOK_AGAIN_MS = 4000;

export function PodcastsPage() {
  const home = useHome();
  const launcher = useSpokenLauncher();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const refresh = useMutation({
    mutationFn: async () => {
      await spokenApi.refresh();
      await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
      await queryClient.invalidateQueries({ queryKey: HOME_KEY });
    },
    onError: (err) => {
      pushToast(err.message, 'danger');
    },
  });
  const podcasts = home.data?.podcasts ?? [];
  const episodes = home.data?.newEpisodes ?? [];
  const goSearch = () => {
    goTo({ page: 'search', tab: 'podcasts' });
  };
  return (
    <>
      <PageTitle
        subtitle={
          podcasts.length > 0
            ? `${plural(podcasts.length, 'Podcast', 'Podcasts')} abonniert`
            : undefined
        }
      >
        Podcasts
      </PageTitle>
      {home.isPending ? <Loading /> : null}
      {home.isError && !home.data ? (
        <Trouble
          error={home.error}
          onRetry={() => {
            void home.refetch();
          }}
        />
      ) : null}
      {home.data && podcasts.length === 0 ? (
        <div className="kk-empty">
          <p className="kk-serif text-[22px]">Noch kein Podcast abonniert.</p>
          <p className="max-w-[34ch] text-[15px] text-[var(--st-text-2)]">
            Such nach einem Namen oder einem Thema. Neue Folgen liegen dann von
            selbst hier.
          </p>
          <button type="button" className="kk-cta st-focus" onClick={goSearch}>
            Podcast suchen
          </button>
        </div>
      ) : null}
      {podcasts.length > 0 ? (
        <Section
          title="Abonniert"
          action={{ label: 'Weitere suchen', onClick: goSearch }}
        >
          <div className="kk-grid kk-grid--square">
            {podcasts.map((podcast, index) => (
              <PodcastTile key={podcast.id} podcast={podcast} index={index} />
            ))}
          </div>
        </Section>
      ) : null}
      {podcasts.length > 0 ? (
        <Section
          title="Neue Folgen"
          action={{
            label: refresh.isPending ? 'Sieht nach …' : 'Nachsehen',
            onClick: () => {
              if (!refresh.isPending) refresh.mutate();
            },
          }}
        >
          {episodes.length > 0 ? (
            <ul>
              {episodes.map((episode, index) => (
                <EpisodeRow
                  key={episode.id}
                  episode={episode}
                  index={index}
                  launcher={launcher}
                  hasCover
                />
              ))}
            </ul>
          ) : (
            <p className="py-3 text-[15px] text-[var(--st-text-2)]">
              Du bist auf dem neuesten Stand.
            </p>
          )}
        </Section>
      ) : null}
    </>
  );
}

function PodcastTile({ podcast, index }: { podcast: Podcast; index: number }) {
  return (
    <motion.button
      type="button"
      className="kk-card st-focus"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      whileTap={{ scale: 0.96 }}
      onClick={() => {
        goTo({ page: 'podcast', id: podcast.id });
      }}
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
      />
      <span className="kk-card__title">{podcast.title}</span>
      <span className="kk-card__meta">
        {podcast.latestEpisodeAt
          ? friendlyDate(podcast.latestEpisodeAt)
          : plural(podcast.episodeCount, 'Folge', 'Folgen')}
      </span>
    </motion.button>
  );
}
