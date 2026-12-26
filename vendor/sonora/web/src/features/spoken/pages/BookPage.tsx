import type { AudiobookDetail } from '@sonora/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useState } from 'react';
import { useToast } from '../../../design-system/components.js';
import { PauseIcon, PlayIcon } from '../../../studio/icons.js';
import { SPRING, staggerDelay } from '../../../studio/motion.js';
import { triggerHapticFeedback } from '../../../utils/gestures.js';
import { bookKey, HOME_KEY, spokenApi } from '../api.js';
import { clothFor } from '../cloth.js';
import { clock, plural, remainingLabel } from '../format.js';
import { Loading, Section, Trouble } from '../PageParts.js';
import { applyProgress, spokenPlayer } from '../player/instance.js';
import { chapterAt } from '../player/timeline.js';
import {
  useSpoken,
  useSpokenChapterIndex,
  useSpokenLauncher,
} from '../player/useSpoken.js';
import { Prose } from '../Prose.js';
import { RibbonIcon } from '../room-icons.js';
import { goTo } from '../route.js';
import { SpokenCover } from '../SpokenCover.js';

/** So viele Kapitel stehen gleich da, der Rest auf Wunsch. */
const FIRST_CHAPTERS = 40;

export function BookPage({ id }: { id: string }) {
  const query = useQuery({
    queryKey: bookKey(id),
    queryFn: () => spokenApi.book(id),
  });
  if (query.data) return <Book book={query.data.book} />;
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

function Book({ book }: { book: AudiobookDetail }) {
  const launcher = useSpokenLauncher();
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { item, isPlaying } = useSpoken();
  const playingChapter = useSpokenChapterIndex();
  const [showsAll, setShowsAll] = useState(false);
  const isCurrent = item?.kind === 'book' && item.book.id === book.id;
  const isRunning = isCurrent && isPlaying;

  const shelve = useMutation({
    mutationFn: (isOnShelf: boolean) => spokenApi.shelve(book.id, isOnShelf),
    onSuccess: (data) => {
      triggerHapticFeedback(10);
      queryClient.setQueryData(bookKey(book.id), data);
      void queryClient.invalidateQueries({ queryKey: HOME_KEY });
      pushToast(
        data.book.isOnShelf
          ? 'Steht jetzt in deinem Regal'
          : 'Aus dem Regal genommen',
        'success',
      );
    },
    onError: (err) => {
      pushToast(err.message, 'danger');
    },
  });
  const mark = useMutation({
    mutationFn: (isFinished: boolean) =>
      spokenApi.saveProgress({
        kind: 'book',
        id: book.id,
        positionSec: isFinished ? book.durationSec : 0,
        isFinished,
      }),
    onSuccess: ({ progress }) => {
      if (isCurrent) spokenPlayer().stop();
      applyProgress(queryClient, { kind: 'book', book }, progress);
    },
    onError: (err) => {
      pushToast(err.message, 'danger');
    },
  });

  const { progress } = book;
  const isBegun =
    progress !== null && !progress.isFinished && progress.positionSec > 0;
  const chapterIndex = isCurrent
    ? playingChapter
    : isBegun
      ? (chapterAt(book.chapters, progress.positionSec, book.durationSec)
          ?.index ?? -1)
      : -1;
  const chapterName = book.chapters[chapterIndex]?.title;
  const facts = [
    remainingLabel(null, book.durationSec),
    book.chapters.length > 1
      ? plural(book.chapters.length, 'Kapitel', 'Kapitel')
      : null,
    book.year ? String(book.year) : null,
    book.source === 'librivox' ? 'LibriVox' : null,
  ].filter(Boolean);
  const shownChapters = showsAll
    ? book.chapters
    : book.chapters.slice(0, Math.max(FIRST_CHAPTERS, chapterIndex + 10));

  return (
    <article>
      <div className="kk-about">
        <motion.div
          className="kk-volume3d"
          style={{ ['--kk-cloth' as string]: clothFor(book.title).base }}
          initial={{ rotateY: 32, x: -20, opacity: 0 }}
          animate={{ rotateY: 0, x: 0, opacity: 1 }}
          transition={{ ...SPRING.glide, delay: 0.05 }}
        >
          <span aria-hidden="true" className="kk-volume3d__pages" />
          <motion.span
            className="kk-volume3d__cover"
            initial={{ rotateY: 0 }}
            animate={{ rotateY: -24 }}
            transition={{ ...SPRING.glide, delay: 0.4 }}
          >
            <SpokenCover
              src={
                book.hasCover ? spokenApi.coverUrl('book', book.id, 512) : null
              }
              title={book.title}
              author={book.author}
              isEager
            />
          </motion.span>
        </motion.div>
        <div className="kk-about__text">
          <h1>{book.title}</h1>
          {book.author ? <p className="kk-about__by">{book.author}</p> : null}
          {book.narrator ? (
            <p className="text-[15px] text-[var(--st-text-2)]">
              Gelesen von {book.narrator}
            </p>
          ) : null}
          <p className="mt-1.5 text-[14px] text-[var(--st-text-2)]">
            {facts.join(' · ')}
          </p>
          <div className="kk-about__keys">
            <motion.button
              type="button"
              className="kk-cta st-focus"
              whileTap={{ scale: 0.96 }}
              transition={SPRING.bouncy}
              aria-busy={launcher.loadingId === book.id}
              onClick={() => {
                if (isRunning) {
                  spokenPlayer().pause();
                  return;
                }
                launcher.playBook(book);
                goTo({ page: 'player' });
              }}
            >
              {isRunning ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
              {isRunning
                ? 'Anhalten'
                : isBegun || isCurrent
                  ? 'Weiterhören'
                  : progress?.isFinished
                    ? 'Noch einmal hören'
                    : 'Anfangen'}
            </motion.button>
            {book.source === 'librivox' ? (
              <motion.button
                type="button"
                className="kk-quiet st-focus"
                aria-pressed={book.isOnShelf}
                disabled={shelve.isPending}
                whileTap={{ scale: 0.96 }}
                transition={SPRING.bouncy}
                onClick={() => {
                  shelve.mutate(!book.isOnShelf);
                }}
              >
                <RibbonIcon size={18} isFilled={book.isOnShelf} />
                {book.isOnShelf ? 'Im Regal' : 'Ins Regal'}
              </motion.button>
            ) : null}
          </div>
          {isBegun ? (
            <p className="mt-3 text-[14px] text-[var(--st-text-2)]">
              {[
                chapterName ? `Du bist bei „${chapterName}“` : null,
                remainingLabel(progress, book.durationSec),
              ]
                .filter(Boolean)
                .join(', ')}
            </p>
          ) : null}
        </div>
      </div>

      {book.description ? (
        <Section title="Worum es geht">
          <Prose text={book.description} />
        </Section>
      ) : null}

      {book.chapters.length > 1 ? (
        <Section title="Kapitel">
          <ol>
            {shownChapters.map((chapter, index) => {
              const end =
                book.chapters[index + 1]?.startSec ?? book.durationSec;
              const isHere = index === chapterIndex;
              const isHeard =
                progress?.isFinished === true ||
                (chapterIndex >= 0 && index < chapterIndex);
              return (
                <motion.li
                  key={`${String(index)}-${String(chapter.startSec)}`}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
                >
                  <button
                    type="button"
                    aria-current={isHere}
                    data-heard={isHeard || undefined}
                    className="kk-chapter st-focus"
                    onClick={() => {
                      launcher.playBook(book, chapter.startSec);
                    }}
                  >
                    <span className="kk-chapter__number">
                      {isHere && isRunning ? <Voice /> : index + 1}
                    </span>
                    <span className="min-w-0 flex-1">{chapter.title}</span>
                    <span className="st-tabular shrink-0 text-[14px] text-[var(--st-text-2)]">
                      {clock(Math.max(0, end - chapter.startSec))}
                    </span>
                  </button>
                </motion.li>
              );
            })}
          </ol>
          {shownChapters.length < book.chapters.length ? (
            <button
              type="button"
              className="kk-quiet st-focus mt-3"
              onClick={() => {
                setShowsAll(true);
              }}
            >
              Alle {book.chapters.length} Kapitel zeigen
            </button>
          ) : null}
        </Section>
      ) : null}

      <div className="flex flex-wrap gap-x-5 gap-y-1 pt-8">
        {progress && (progress.positionSec > 0 || progress.isFinished) ? (
          <button
            type="button"
            className="kk-link st-focus"
            disabled={mark.isPending}
            onClick={() => {
              mark.mutate(false);
            }}
          >
            Von vorn beginnen
          </button>
        ) : null}
        {progress?.isFinished ? null : (
          <button
            type="button"
            className="kk-link st-focus"
            disabled={mark.isPending}
            onClick={() => {
              mark.mutate(true);
            }}
          >
            Als gehört abhaken
          </button>
        )}
      </div>
    </article>
  );
}

/** Drei Striche, die mitsprechen. */
function Voice() {
  return (
    <span aria-hidden="true" className="kk-voice">
      <span />
      <span />
      <span />
    </span>
  );
}
