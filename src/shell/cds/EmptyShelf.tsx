import { motion } from 'motion/react';
import { useMemo } from 'react';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import { AskTube } from './AskTube.js';
import { DATA_END } from './disc-geometry.js';
import { type DiscLook, DiscSurface } from './DiscSurface.js';

const COLORS = [
  '#ff6a3d',
  '#ffc14d',
  '#4fd1a5',
  '#4d8dff',
  '#b36bff',
  '#ff5c93',
];
/** Zwölf ausgedachte Titel, damit die Scheibe zeigt, was gleich passiert. */
const LENGTHS = [3.1, 2.4, 3.6, 2.2, 3, 2.7, 3.4, 2.1, 2.9, 2.5, 3.2, 1.9];

/** Noch keine CD: Die Scheibe lädt dazu ein. */
export function EmptyShelf({
  onStart,
  onAskAi,
  onRip,
}: {
  onStart: () => void;
  onAskAi: () => void;
  onRip: () => void;
}) {
  const look = useMemo<DiscLook>(() => {
    let from = 25;
    return {
      rings: LENGTHS.map((width, index) => {
        const ring = {
          from,
          to: from + width,
          color: COLORS[index % COLORS.length] ?? '#ff6a3d',
        };
        from += width;
        return ring;
      }),
      hovered: -1,
      burnt: 0,
      laser: null,
      plan: 0.7,
      reveal: DATA_END,
      isSpinning: false,
    };
  }, []);
  return (
    <div className="cd-empty">
      <motion.div
        className="cd-empty-disc"
        initial={{ y: 120, rotate: -24, opacity: 0 }}
        animate={{ y: 0, rotate: 0, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 60, damping: 14 }}
      >
        <DiscSurface look={look} />
      </motion.div>
      <motion.div
        initial={{ opacity: 0, x: 40 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ ...SPRING.glide, delay: 0.15 }}
      >
        <h2 className="st-display text-[clamp(38px,5vw,72px)] font-semibold leading-[1.02] [text-wrap:balance]">
          Brenn deine erste CD
        </h2>
        <p className="mb-8 mt-5 max-w-[42ch] text-[17px] leading-relaxed text-[var(--st-text-2)]">
          Such eine Playlist oder ein Album aus und leg einen Rohling ein.
          Sonora gestaltet die Hülle dazu und merkt sich jede CD in deinem
          Regal.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            className="bt-burn !h-[52px] !rounded-full !px-8 !text-[16px]"
            onClick={onStart}
          >
            Musik aussuchen
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.95 }}
            transition={SPRING.snappy}
            className="cd-ask"
            onClick={onAskAi}
          >
            <AskTube />
            Von der KI zusammenstellen
          </motion.button>
          <motion.button
            type="button"
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.95 }}
            transition={SPRING.snappy}
            className="cd-ask"
            onClick={onRip}
          >
            Musik-CD einlesen
          </motion.button>
        </div>
      </motion.div>
    </div>
  );
}
