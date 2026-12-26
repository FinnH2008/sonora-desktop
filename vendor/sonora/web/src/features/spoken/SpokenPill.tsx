import './room.css';
import { AnimatePresence, motion } from 'motion/react';
import { PauseIcon, PlayIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { itemLabels } from './player/MiniStrip.js';
import { spokenPlayer } from './player/instance.js';
import { useSpoken } from './player/useSpoken.js';
import { openRoom } from './route.js';
import { SpokenCover } from './SpokenCover.js';

/** Läuft etwas aus dem Kopfkino weiter, hält die Musik diese Tür offen. */
export default function SpokenPill({ isVisible }: { isVisible: boolean }) {
  const { item, isPlaying } = useSpoken();
  const labels = item ? itemLabels(item) : null;
  return (
    <AnimatePresence>
      {labels && isVisible ? (
        <motion.aside
          aria-label="Kopfkino"
          className="kk-pill st-glass"
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 30 }}
          transition={SPRING.soft}
        >
          <button
            type="button"
            className="kk-pill__open st-focus"
            aria-label={`${labels.title}, Kopfkino öffnen`}
            onClick={() => {
              openRoom({ page: 'player' });
            }}
          >
            <SpokenCover
              src={labels.cover}
              title={labels.title}
              isSquare={item?.kind === 'episode'}
              isEager
            />
            <span className="truncate">{labels.title}</span>
          </button>
          <button
            type="button"
            className="kk-round st-focus"
            aria-label={isPlaying ? 'Anhalten' : 'Weiterhören'}
            onClick={() => {
              spokenPlayer().toggle();
            }}
          >
            {isPlaying ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
          </button>
        </motion.aside>
      ) : null}
    </AnimatePresence>
  );
}
