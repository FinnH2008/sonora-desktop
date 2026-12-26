import type { Audiobook } from '@sonora/core';
import { motion } from 'motion/react';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { spineFor } from './cloth.js';
import { heardShare, remainingLabel } from './format.js';
import { goTo } from './route.js';

/** Ein Buchrücken. Je länger das Hörbuch, desto dicker das Buch. */
export function Spine({ book, index }: { book: Audiobook; index: number }) {
  const shape = spineFor(book);
  const share = heardShare(book.progress, book.durationSec);
  const about = [
    book.title,
    book.author,
    remainingLabel(book.progress, book.durationSec),
  ].filter(Boolean);
  return (
    <motion.button
      type="button"
      className="kk-spine st-focus"
      data-bands={shape.bands}
      aria-label={about.join(', ')}
      title={about.join(' · ')}
      style={{
        ['--kk-cloth' as string]: shape.base,
        ['--kk-foil' as string]: shape.foil,
        width: shape.widthPx,
        height: shape.heightPx,
      }}
      initial={{ y: -36, opacity: 0, rotate: index % 2 ? 2.5 : -2.5 }}
      animate={{ y: 0, opacity: 1, rotate: 0 }}
      transition={{ ...SPRING.bouncy, delay: staggerDelay(index, 0.04, 0.5) }}
      whileHover={{ y: -12 }}
      whileFocus={{ y: -12 }}
      whileTap={{ y: -26 }}
      onClick={() => {
        goTo({ page: 'book', id: book.id });
      }}
    >
      <span className="kk-spine__title">{book.title}</span>
      {share > 0 && share < 1 ? (
        <span
          aria-hidden="true"
          className="kk-spine__ribbon"
          style={{ height: `${String(12 + Math.round(share * 30))}px` }}
        />
      ) : null}
    </motion.button>
  );
}

/** Ein Brett voller Bücher; was nicht passt, kommt auf das nächste. */
export function Shelf({ books }: { books: readonly Audiobook[] }) {
  return (
    <div className="kk-shelf">
      {books.map((book, index) => (
        <span key={book.id} className="kk-shelf__slot">
          <Spine book={book} index={index} />
        </span>
      ))}
    </div>
  );
}
