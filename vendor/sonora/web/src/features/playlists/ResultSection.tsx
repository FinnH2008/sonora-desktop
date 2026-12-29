import type { Track } from '@sonora/core';
import { motion } from 'motion/react';
import { Fragment, type ReactNode, useEffect, useRef } from 'react';
import { PlusIcon } from '../../components/StudioIcons.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { HeroPlayButton } from '../../studio/CatalogParts.js';
import { PlayIcon } from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import {
  describeTracks,
  type PlaylistUi,
  trackCoverUrl,
} from './playlist-helpers.js';
import './wish.css';
import { PlaylistExperience } from './course/PlaylistExperience.js';

/** Die ersten Cover fallen herab und fächern sich auf. */
function CoverFan({ tracks }: { tracks: readonly Track[] }) {
  const albums = new Map(
    tracks
      .filter((track) => track.coverArtPath)
      .map((track) => [track.albumId ?? track.id, track]),
  );
  const picked = [...albums.values()].slice(0, 5);
  if (picked.length < 3) return null;
  return (
    <div aria-hidden="true" className="wi-fan">
      {picked.map((track, index) => {
        const place = index - (picked.length - 1) / 2;
        return (
          <motion.img
            key={track.id}
            src={trackCoverUrl(track, '256') ?? ''}
            alt=""
            initial={{ opacity: 0, y: -90, x: 0, rotate: -20 }}
            animate={{
              opacity: 1,
              y: Math.abs(place) * 5,
              x: index * 46,
              rotate: place * 6,
            }}
            transition={{ ...SPRING.bouncy, delay: 0.12 + index * 0.08 }}
          />
        );
      })}
    </div>
  );
}

/** Der Name steigt Wort für Wort auf. */
export function RisingTitle({ title }: { title: string }) {
  return (
    <h2 className="st-display text-balance text-[30px] font-bold leading-[1.08] sm:text-[44px]">
      {title.split(' ').map((word, index) => (
        <Fragment key={`${title}-${String(index)}`}>
          <motion.span
            initial={{ opacity: 0, y: '0.5em' }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              ...SPRING.soft,
              delay: 0.35 + staggerDelay(index, 0.07),
            }}
            className="inline-block"
          >
            {word}
          </motion.span>{' '}
        </Fragment>
      ))}
    </h2>
  );
}

/** Fertige Auswahl: steigt auf, rollt in Sicht, lässt sich spielen und sichern. */
export function ResultSection({
  title,
  tracks,
  badges,
  ui,
  children,
  onSave,
}: {
  title: string;
  tracks: readonly Track[];
  badges?: readonly (string | null)[] | undefined;
  ui: PlaylistUi;
  children?: ReactNode;
  onSave: () => void;
}) {
  const player = usePlayer();
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const reduced = window.matchMedia(
      '(prefers-reduced-motion: reduce)',
    ).matches;
    ref.current?.scrollIntoView({
      block: 'start',
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [tracks]);

  return (
    <motion.section
      ref={ref}
      aria-label={title}
      initial={{ opacity: 0, y: 36 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.soft}
      className="scroll-mt-20 border-t border-[var(--st-hairline)] pt-8"
    >
      <CoverFan key={tracks[0]?.id ?? 'leer'} tracks={tracks} />
      <RisingTitle title={title} />
      <p className="st-tabular mt-1 text-[14px] text-[var(--st-text-2)]">
        {tracks.length > 0 ? describeTracks(tracks) : 'Nichts gefunden'}
      </p>
      {children}
      {tracks.length > 0 ? (
        <>
          <div className="mt-5 flex gap-2">
            <HeroPlayButton
              label="Abspielen"
              icon={<PlayIcon size={19} />}
              onClick={() => {
                player.playTrackList([...tracks], 0, ui.buildMeta(tracks));
              }}
            />
            <HeroPlayButton
              label="Sichern"
              tone="soft"
              icon={<PlusIcon className="h-[18px] w-[18px]" />}
              onClick={onSave}
            />
          </div>
          <div className="mt-6">
            <PlaylistExperience
              label={title}
              tracks={tracks}
              badges={badges}
              ui={ui}
            />
          </div>
        </>
      ) : null}
    </motion.section>
  );
}
