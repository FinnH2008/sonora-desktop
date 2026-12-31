import type { Audiobook } from '@sonora/core';
import { motion } from 'motion/react';
import { useState } from 'react';
import { SegmentedControl } from '../../../design-system/components.js';
import { SPRING, staggerDelay } from '../../../studio/motion.js';
import { spokenApi } from '../api.js';
import { FolderCard } from '../FolderCard.js';
import {
  heardShare,
  plural,
  remainingLabel,
  roughDuration,
} from '../format.js';
import { Loading, PageTitle, Section, Trouble } from '../PageParts.js';
import { goTo } from '../route.js';
import { Shelf } from '../Spine.js';
import { SpokenCover } from '../SpokenCover.js';
import { useHome } from '../useHome.js';

const LOOK_KEY = 'sonora:kopfkino-shelf';
type Look = 'spines' | 'covers';

function loadLook(): Look {
  try {
    return localStorage.getItem(LOOK_KEY) === 'covers' ? 'covers' : 'spines';
  } catch {
    return 'spines';
  }
}

const GROUPS: readonly {
  title: string;
  matches: (book: Audiobook) => boolean;
}[] = [
  {
    title: 'Angefangen',
    matches: ({ progress }) =>
      progress !== null && !progress.isFinished && progress.positionSec > 0,
  },
  {
    title: 'Noch vor dir',
    matches: ({ progress }) =>
      progress === null || (!progress.isFinished && progress.positionSec <= 0),
  },
  {
    title: 'Zu Ende gehört',
    matches: ({ progress }) => progress?.isFinished === true,
  },
];

export function ShelfPage({ isAdmin }: { isAdmin: boolean }) {
  const home = useHome();
  const [look, setLook] = useState(loadLook);
  const books = home.data?.books ?? [];
  const total = books.reduce((sum, { durationSec }) => sum + durationSec, 0);
  return (
    <>
      <PageTitle
        subtitle={
          books.length > 0
            ? `${plural(books.length, 'Buch', 'Bücher')}, zusammen ${roughDuration(total)}`
            : undefined
        }
      >
        Dein Regal
      </PageTitle>
      {books.length > 1 ? (
        <div className="pb-2 pt-4">
          <SegmentedControl
            ariaLabel="Darstellung"
            value={look}
            onChange={(next) => {
              setLook(next);
              try {
                localStorage.setItem(LOOK_KEY, next);
              } catch {
                // Dann gilt es nur bis zum nächsten Start.
              }
            }}
            options={[
              { value: 'spines', label: 'Buchrücken' },
              { value: 'covers', label: 'Umschläge' },
            ]}
          />
        </div>
      ) : null}
      {home.isPending ? <Loading /> : null}
      {home.isError && !home.data ? (
        <Trouble
          error={home.error}
          onRetry={() => {
            void home.refetch();
          }}
        />
      ) : null}
      {GROUPS.map(({ title, matches }) => {
        const group = books.filter(matches);
        if (group.length === 0) return null;
        return (
          <Section key={title} title={title}>
            {look === 'spines' ? (
              <Shelf books={group} />
            ) : (
              <div className="kk-grid">
                {group.map((book, index) => (
                  <BookTile key={book.id} book={book} index={index} />
                ))}
              </div>
            )}
          </Section>
        );
      })}
      {home.data ? (
        <>
          {books.length === 0 ? (
            <div className="kk-empty">
              <div aria-hidden="true" className="kk-shelf kk-shelf--empty" />
              <p className="kk-serif text-[22px]">Dein Regal ist noch leer.</p>
              <button
                type="button"
                className="kk-cta st-focus"
                onClick={() => {
                  goTo({ page: 'search', tab: 'books' });
                }}
              >
                Freie Hörbücher ansehen
              </button>
            </div>
          ) : null}
          <FolderCard folder={home.data.folder} isAdmin={isAdmin} />
        </>
      ) : null}
    </>
  );
}

function BookTile({ book, index }: { book: Audiobook; index: number }) {
  const share = heardShare(book.progress, book.durationSec);
  return (
    <motion.button
      type="button"
      className="kk-card st-focus"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      whileTap={{ scale: 0.96 }}
      onClick={() => {
        goTo({ page: 'book', id: book.id });
      }}
    >
      <SpokenCover
        src={book.hasCover ? spokenApi.coverUrl('book', book.id, 512) : null}
        title={book.title}
        author={book.author}
      />
      {share > 0 ? (
        <span className="kk-card__bar">
          <span style={{ transform: `scaleX(${share.toFixed(3)})` }} />
        </span>
      ) : null}
      <span className="kk-card__title">{book.title}</span>
      <span className="kk-card__meta">
        {remainingLabel(book.progress, book.durationSec)}
      </span>
    </motion.button>
  );
}
