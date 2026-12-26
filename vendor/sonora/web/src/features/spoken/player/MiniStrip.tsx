import { motion } from 'motion/react';
import { PauseIcon, PlayIcon } from '../../../studio/icons.js';
import { SPRING } from '../../../studio/motion.js';
import { triggerHapticFeedback } from '../../../utils/gestures.js';
import { spokenApi } from '../api.js';
import { roughDuration } from '../format.js';
import { SkipIcon } from '../room-icons.js';
import { SpokenCover } from '../SpokenCover.js';
import { spokenPlayer } from './instance.js';
import { itemChapters, SKIP_SEC, type SpokenItem } from './spoken-player.js';
import {
  useSpoken,
  useSpokenChapterIndex,
  useSpokenSecond,
} from './useSpoken.js';

/** Titel, Untertitel und Bild, egal ob Buch oder Folge. */
export function itemLabels(item: SpokenItem, coverSize: 256 | 512 = 256) {
  return item.kind === 'book'
    ? {
        title: item.book.title,
        byline: item.book.author ?? 'Hörbuch',
        cover: item.book.hasCover
          ? spokenApi.coverUrl('book', item.book.id, coverSize)
          : null,
      }
    : {
        title: item.episode.title,
        byline: item.episode.podcastTitle,
        cover: spokenApi.coverUrl('podcast', item.episode.podcastId, coverSize),
      };
}

/** Der schmale Streifen über der Leiste: was läuft und wie weit. */
export function MiniStrip({ onOpen }: { onOpen: () => void }) {
  const player = spokenPlayer();
  const { item, isPlaying, isWaiting, durationSec } = useSpoken();
  const second = useSpokenSecond();
  const chapterIndex = useSpokenChapterIndex();
  if (!item) return null;
  const { title, byline, cover } = itemLabels(item);
  const chapters = itemChapters(item);
  const chapter = chapters.length > 1 ? chapters[chapterIndex]?.title : null;
  const left = roughDuration(Math.max(0, durationSec - second));
  return (
    <motion.div
      className="kk-strip"
      initial={{ y: 40, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 40, opacity: 0 }}
      transition={SPRING.soft}
    >
      <button
        type="button"
        className="kk-strip__open st-focus"
        aria-label={`${title}, Player öffnen`}
        onClick={onOpen}
      >
        <SpokenCover
          src={cover}
          title={title}
          isSquare={item.kind === 'episode'}
          isEager
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">
            {title}
          </span>
          <span className="block truncate text-[13px] text-[var(--st-text-2)]">
            {[chapter ?? byline, left ? `noch ${left}` : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </button>
      <button
        type="button"
        aria-label="30 Sekunden zurück"
        className="kk-round st-focus"
        onClick={() => {
          player.skip(-SKIP_SEC);
        }}
      >
        <SkipIcon isForward={false} size={28} />
      </button>
      <motion.button
        type="button"
        aria-label={isPlaying ? 'Anhalten' : 'Weiterhören'}
        aria-busy={isWaiting}
        whileTap={{ scale: 0.88 }}
        transition={SPRING.bouncy}
        className="kk-strip__play st-focus"
        onClick={() => {
          triggerHapticFeedback(10);
          player.toggle();
        }}
      >
        {isPlaying ? <PauseIcon size={20} /> : <PlayIcon size={20} />}
        {isWaiting ? <span aria-hidden="true" className="kk-spin" /> : null}
      </motion.button>
      <span
        aria-hidden="true"
        className="kk-strip__line"
        style={{
          transform: `scaleX(${(durationSec > 0 ? second / durationSec : 0).toFixed(4)})`,
        }}
      />
    </motion.div>
  );
}
