import type { PodcastEpisode } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { spokenApi } from './api.js';
import { friendlyDate, heardShare, remainingLabel } from './format.js';
import { spokenPlayer } from './player/instance.js';
import { type SpokenLauncher, useSpoken } from './player/useSpoken.js';
import { PlayRing } from './PlayRing.js';
import { SpokenCover } from './SpokenCover.js';

/** Eine Folge. Antippen klappt auf, worum es geht. */
export function EpisodeRow({
  episode,
  index,
  launcher,
  hasCover = false,
}: {
  episode: PodcastEpisode;
  index: number;
  launcher: SpokenLauncher;
  /** Zeigt Bild und Namen des Podcasts, wenn mehrere gemischt sind. */
  hasCover?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { item, isPlaying, isWaiting } = useSpoken();
  const isCurrent = item?.kind === 'episode' && item.episode.id === episode.id;
  const isRunning = isCurrent && isPlaying;
  const meta = [
    friendlyDate(episode.publishedAt),
    remainingLabel(episode.progress, episode.durationSec),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <motion.li
      className="kk-row"
      data-current={isCurrent || undefined}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index % 50) }}
    >
      <div className="flex items-center gap-3.5">
        <button
          type="button"
          aria-expanded={isOpen}
          className="kk-row__text st-focus"
          onClick={() => {
            setIsOpen((open) => !open);
          }}
        >
          {hasCover ? (
            <SpokenCover
              src={spokenApi.coverUrl('podcast', episode.podcastId, 256)}
              title={episode.podcastTitle}
              isSquare
            />
          ) : null}
          <span className="min-w-0 flex-1">
            {hasCover ? (
              <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                {episode.podcastTitle}
              </span>
            ) : null}
            <span className="kk-row__title">{episode.title}</span>
            <span className="mt-0.5 block text-[13px] text-[var(--st-text-2)]">
              {meta}
            </span>
          </span>
        </button>
        <PlayRing
          share={heardShare(episode.progress, episode.durationSec)}
          isPlaying={isRunning}
          isLoading={
            launcher.loadingId === episode.id || (isCurrent && isWaiting)
          }
          label={
            isRunning ? `${episode.title} anhalten` : `${episode.title} hören`
          }
          onClick={() => {
            if (isRunning) spokenPlayer().pause();
            else launcher.playEpisode(episode);
          }}
        />
      </div>
      <AnimatePresence initial={false}>
        {isOpen ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.28, ease: [0.2, 0.9, 0.25, 1] }}
            className="overflow-hidden"
          >
            <p className="kk-prose pb-2 pt-3">
              {episode.description?.trim() ??
                'Zu dieser Folge steht nichts weiter dabei.'}
            </p>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.li>
  );
}
