import { motion } from 'motion/react';
import { PauseIcon, PlayIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';

const RADIUS = 20;
const LENGTH = 2 * Math.PI * RADIUS;

/** Abspielknopf, dessen Rand zeigt, wie weit man schon ist. */
export function PlayRing({
  share,
  isPlaying,
  isLoading,
  label,
  onClick,
}: {
  share: number;
  isPlaying: boolean;
  isLoading: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.88 }}
      transition={SPRING.bouncy}
      className="kk-ring st-focus"
      aria-label={label}
      aria-busy={isLoading}
      onClick={onClick}
    >
      <svg viewBox="0 0 44 44" aria-hidden="true" focusable="false">
        <circle cx="22" cy="22" r={RADIUS} className="kk-ring__track" />
        <circle
          cx="22"
          cy="22"
          r={RADIUS}
          className={isLoading ? 'kk-ring__spin' : 'kk-ring__share'}
          strokeDasharray={LENGTH}
          strokeDashoffset={LENGTH * (1 - (isLoading ? 0.25 : share))}
        />
      </svg>
      {isPlaying ? <PauseIcon size={17} /> : <PlayIcon size={17} />}
    </motion.button>
  );
}
