import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useState } from 'react';
import {
  type NavDirection,
  resolveNavDirection,
  SPRING,
  viewTransitionFrames,
} from './motion.js';

type StageDirection = NavDirection | 'fade';

const variants = {
  enter: (dir: StageDirection) =>
    dir === 'fade'
      ? { opacity: 0, x: 0, y: 0, scale: 1, filter: 'blur(0px)' }
      : { ...viewTransitionFrames(dir).initial, filter: 'blur(6px)' },
  center: {
    opacity: 1,
    x: 0,
    y: 0,
    scale: 1,
    filter: 'blur(0px)',
    transition: { ...SPRING.glide, opacity: { duration: 0.22 } },
  },
  exit: (dir: StageDirection) =>
    dir === 'fade'
      ? { opacity: 0, transition: { duration: 0.12 } }
      : {
          ...viewTransitionFrames(dir).exit,
          filter: 'blur(4px)',
          transition: { duration: 0.14, ease: [0.4, 0, 1, 1] as const },
        },
};

/**
 * Bühne für Ansichtswechsel: tiefer hinein gleitet von rechts, zurück von
 * links, zwischen gleichrangigen Bereichen steigt die Ansicht sanft auf.
 */
export function ViewStage({
  activeKey,
  depth,
  preferFade,
  children,
}: {
  activeKey: string;
  /** 0 = Bereich, 1 = Detailseite (Album, Künstler). */
  depth: number;
  /** Bei Cover-Flügen nur überblenden, damit das Cover führt. */
  preferFade: boolean;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [track, setTrack] = useState<{
    key: string;
    depth: number;
    direction: StageDirection;
  }>({ key: activeKey, depth, direction: 'lateral' });
  if (track.key !== activeKey) {
    setTrack({
      key: activeKey,
      depth,
      direction: preferFade ? 'fade' : resolveNavDirection(track.depth, depth),
    });
  }

  if (reduceMotion) return <div>{children}</div>;

  return (
    <AnimatePresence mode="wait" initial={false} custom={track.direction}>
      <motion.div
        key={activeKey}
        custom={track.direction}
        variants={variants}
        initial="enter"
        animate="center"
        exit="exit"
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}
