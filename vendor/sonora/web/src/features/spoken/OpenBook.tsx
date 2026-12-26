import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { CSSProperties, ReactNode } from 'react';
import { clothFor } from './cloth.js';

const MAX_STACK_PX = 13;

/**
 * Das Buch auf dem Tisch. Links stapeln sich die gelesenen Seiten, rechts
 * liegt, was noch kommt. Beim Kapitelwechsel blättert es um. Podcasts liegen
 * als dünnes Heft da.
 */
export function OpenBook({
  title,
  isMagazine = false,
  share,
  leafKey,
  isForward = true,
  left,
  children,
}: {
  title: string;
  isMagazine?: boolean;
  /** Gehörter Anteil, 0 bis 1. */
  share: number;
  /** Ändert er sich, wird umgeblättert. */
  leafKey: string;
  isForward?: boolean;
  left: ReactNode;
  children: ReactNode;
}) {
  const isCalm = useReducedMotion() ?? false;
  const heard = Math.min(1, Math.max(0, share));
  return (
    <div
      className={`kk-book ${isMagazine ? 'kk-book--magazine' : ''}`}
      style={
        {
          '--kk-cloth': clothFor(title).base,
          '--kk-heard': `${(heard * MAX_STACK_PX).toFixed(1)}px`,
          '--kk-ahead': `${((1 - heard) * MAX_STACK_PX).toFixed(1)}px`,
        } as CSSProperties
      }
    >
      <span aria-hidden="true" className="kk-book__boards" />
      <span aria-hidden="true" className="kk-book__stack kk-book__stack--l" />
      <span aria-hidden="true" className="kk-book__stack kk-book__stack--r" />
      <div className="kk-page kk-page--l">{left}</div>
      <div className="kk-page kk-page--r">{children}</div>
      <AnimatePresence initial={false}>
        {isCalm ? null : (
          <motion.span
            key={leafKey}
            aria-hidden="true"
            className="kk-book__leaf"
            initial={{ rotateY: isForward ? 0 : -180, opacity: 1 }}
            animate={{
              rotateY: isForward ? -180 : 0,
              transitionEnd: { opacity: 0 },
            }}
            exit={{ opacity: 0, transition: { duration: 0 } }}
            transition={{ duration: 0.75, ease: [0.45, 0.05, 0.3, 1] }}
          />
        )}
      </AnimatePresence>
      <span aria-hidden="true" className="kk-book__gutter" />
      {isMagazine ? null : (
        <span aria-hidden="true" className="kk-book__ribbon" />
      )}
    </div>
  );
}
