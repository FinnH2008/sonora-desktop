import type { PodcastEpisode, SpokenContinue } from '@sonora/core';
import { motion } from 'motion/react';
import { useState } from 'react';
import { PlayIcon } from '../../../studio/icons.js';
import { SPRING, staggerDelay } from '../../../studio/motion.js';
import { getTimeOfDayGreeting } from '../../../utils/greeting.js';
import { spokenApi } from '../api.js';
import { EpisodeRow } from '../EpisodeRow.js';
import { friendlyDate, heardShare, remainingLabel } from '../format.js';
import { Lamp, Motes } from '../Lamp.js';
import { OpenBook } from '../OpenBook.js';
import { Loading, PageTitle, Section, Trouble } from '../PageParts.js';
import { SleepSheet } from '../player/PlayerSheets.js';
import { lampLight } from '../player/timeline.js';
import {
  type SpokenLauncher,
  useNow,
  useSpoken,
  useSpokenLauncher,
} from '../player/useSpoken.js';
import { ShelfIcon, TableMicIcon } from '../room-icons.js';
import { goTo } from '../route.js';
import { Shelf } from '../Spine.js';
import { SpokenCover } from '../SpokenCover.js';
import { useHome } from '../useHome.js';

/** Nachts klingt „Guten Morgen“ wie ein Vorwurf. */
const greeting = (hour = new Date().getHours()) =>
  hour >= 22 || hour < 5 ? 'Späte Stunde' : getTimeOfDayGreeting(hour);

const describe = (entry: SpokenContinue) =>
  entry.kind === 'book'
    ? {
        id: entry.book.id,
        title: entry.book.title,
        byline: entry.book.author ?? 'Hörbuch',
        cover: entry.book.hasCover
          ? spokenApi.coverUrl('book', entry.book.id, 512)
          : null,
        progress: entry.book.progress,
        durationSec: entry.book.durationSec,
      }
    : {
        id: entry.episode.id,
        title: entry.episode.title,
        byline: entry.episode.podcastTitle,
        cover: spokenApi.coverUrl('podcast', entry.episode.podcastId, 512),
        progress: entry.episode.progress,
        durationSec: entry.episode.durationSec,
      };

export function StartPage() {
  const home = useHome();
  const launcher = useSpokenLauncher();
  const { sleep } = useSpoken();
  const [isSleepOpen, setIsSleepOpen] = useState(false);
  const now = useNow(sleep?.kind === 'time', 5000);
  const { data } = home;
  const [first, ...others] = data?.continue ?? [];
  const isEmpty =
    data !== undefined &&
    !first &&
    data.books.length === 0 &&
    data.podcasts.length === 0;

  const resume = (entry: SpokenContinue) => {
    if (entry.kind === 'book') launcher.playBook(entry.book);
    else launcher.playEpisode(entry.episode);
    goTo({ page: 'player' });
  };

  return (
    <>
      <div className="kk-desk">
        <Motes />
        <Lamp
          light={lampLight(sleep, now)}
          label={
            sleep ? 'Licht aus: Timer läuft' : 'An der Kette ziehen: Licht aus'
          }
          onPull={() => {
            setIsSleepOpen(true);
          }}
        />
        <PageTitle
          subtitle={
            first
              ? 'Hier hast du aufgehört.'
              : isEmpty
                ? 'Mach es dir bequem. Womit fangen wir an?'
                : 'Such dir etwas aus.'
          }
        >
          {greeting()}
        </PageTitle>
        {first ? <Hero entry={first} onResume={resume} /> : null}
      </div>

      {home.isPending ? <Loading /> : null}
      {home.isError && !data ? (
        <Trouble
          error={home.error}
          onRetry={() => {
            void home.refetch();
          }}
        />
      ) : null}
      {isEmpty ? <FirstSteps /> : null}

      {others.length > 0 ? (
        <Section title="Auch angefangen">
          <div className="st-shelf kk-carousel">
            {others.map((entry, index) => (
              <ContinueCard
                key={describe(entry).id}
                entry={entry}
                index={index}
                onResume={resume}
              />
            ))}
          </div>
        </Section>
      ) : null}
      {data && data.newEpisodes.length > 0 ? (
        <NewEpisodes data={data.newEpisodes.slice(0, 5)} launcher={launcher} />
      ) : null}
      {data && data.books.length > 0 ? (
        <Section
          title="Dein Regal"
          action={{
            label: 'Alle ansehen',
            onClick: () => {
              goTo({ page: 'shelf' });
            },
          }}
        >
          <Shelf books={data.books.slice(0, 14)} />
        </Section>
      ) : null}

      <SleepSheet
        open={isSleepOpen}
        onClose={() => {
          setIsSleepOpen(false);
        }}
      />
    </>
  );
}

function NewEpisodes({
  data,
  launcher,
}: {
  data: readonly PodcastEpisode[];
  launcher: SpokenLauncher;
}) {
  return (
    <Section
      title="Neue Folgen"
      action={{
        label: 'Alle Podcasts',
        onClick: () => {
          goTo({ page: 'podcasts' });
        },
      }}
    >
      <ul>
        {data.map((episode, index) => (
          <EpisodeRow
            key={episode.id}
            episode={episode}
            index={index}
            launcher={launcher}
            hasCover
          />
        ))}
      </ul>
    </Section>
  );
}

function Hero({
  entry,
  onResume,
}: {
  entry: SpokenContinue;
  onResume: (entry: SpokenContinue) => void;
}) {
  const { title, byline, cover, progress, durationSec } = describe(entry);
  const share = heardShare(progress, durationSec);
  return (
    <motion.button
      type="button"
      className="kk-hero st-focus"
      aria-label={`${title} weiterhören, ${remainingLabel(progress, durationSec)}`}
      initial={{ opacity: 0, y: 30, rotateX: 24 }}
      animate={{ opacity: 1, y: 0, rotateX: 0 }}
      transition={{ ...SPRING.glide, delay: 0.12 }}
      whileTap={{ scale: 0.985 }}
      onClick={() => {
        onResume(entry);
      }}
    >
      <OpenBook
        title={title}
        isMagazine={entry.kind === 'episode'}
        share={share}
        leafKey="hero"
        left={
          <SpokenCover
            src={cover}
            title={title}
            author={byline}
            isSquare={entry.kind === 'episode'}
            isEager
          />
        }
      >
        <span className="kk-page__kicker">
          {entry.kind === 'book'
            ? byline
            : friendlyDate(entry.episode.publishedAt)}
        </span>
        <span className="kk-page__title">{title}</span>
        <span className="kk-page__resume">
          <PlayIcon size={15} />
          Weiterhören
        </span>
        <span className="kk-page__folio">
          {remainingLabel(progress, durationSec)}
        </span>
      </OpenBook>
    </motion.button>
  );
}

function ContinueCard({
  entry,
  index,
  onResume,
}: {
  entry: SpokenContinue;
  index: number;
  onResume: (entry: SpokenContinue) => void;
}) {
  const { title, byline, cover, progress, durationSec } = describe(entry);
  return (
    <motion.button
      type="button"
      className="kk-card st-focus"
      aria-label={`${title} weiterhören`}
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index, 0.05) }}
      whileTap={{ scale: 0.96 }}
      onClick={() => {
        onResume(entry);
      }}
    >
      <SpokenCover
        src={cover}
        title={title}
        author={byline}
        isSquare={entry.kind === 'episode'}
      />
      <span className="kk-card__bar">
        <span
          style={{
            transform: `scaleX(${heardShare(progress, durationSec).toFixed(3)})`,
          }}
        />
      </span>
      <span className="kk-card__title">{title}</span>
      <span className="kk-card__meta">
        {remainingLabel(progress, durationSec)}
      </span>
    </motion.button>
  );
}

const STEPS = [
  {
    icon: <TableMicIcon size={26} />,
    title: 'Podcast suchen',
    text: 'Abonnieren, und neue Folgen kommen von selbst.',
    route: { page: 'search', tab: 'podcasts' },
  },
  {
    icon: <ShelfIcon size={26} />,
    title: 'Freies Hörbuch holen',
    text: 'Tausende Klassiker, vorgelesen von Freiwilligen.',
    route: { page: 'search', tab: 'books' },
  },
] as const;

function FirstSteps() {
  return (
    <div className="kk-steps">
      {STEPS.map(({ icon, title, text, route }, index) => (
        <motion.button
          key={title}
          type="button"
          className="kk-step st-focus"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            ...SPRING.soft,
            delay: 0.25 + staggerDelay(index, 0.08),
          }}
          whileTap={{ scale: 0.98 }}
          onClick={() => {
            goTo(route);
          }}
        >
          <span className="kk-step__icon">{icon}</span>
          <span className="kk-serif text-[21px] leading-tight">{title}</span>
          <span className="text-[15px] text-[var(--st-text-2)]">{text}</span>
        </motion.button>
      ))}
    </div>
  );
}
