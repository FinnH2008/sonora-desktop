import './room-door.css';
import { motion } from 'motion/react';
import { useEffect } from 'react';
import { ForwardIcon } from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { openRoom } from './route.js';
import { preloadRoom } from './SpokenGate.js';

const SPINES = [
  { color: '#6b2a30', width: 13, height: 50 },
  { color: '#d8cdb4', width: 9, height: 43 },
  { color: '#27405f', width: 17, height: 56 },
  { color: '#8a5a22', width: 11, height: 47 },
  { color: '#2f5d62', width: 14, height: 53 },
];

/** Die Tür ins Kopfkino: Durch den Spalt fällt Lampenlicht auf ein Regal. */
export function RoomDoor({ onOpen }: { onOpen: () => void }) {
  useEffect(preloadRoom, []);
  return (
    <motion.button
      type="button"
      data-tour="spoken-room"
      className="kk-door st-focus"
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.soft}
      whileTap={{ scale: 0.97 }}
      onClick={() => {
        triggerHapticFeedback(12);
        onOpen();
        openRoom();
      }}
    >
      <span aria-hidden="true" className="kk-door__light" />
      <span aria-hidden="true" className="kk-door__books">
        {SPINES.map(({ color, width, height }, index) => (
          <motion.span
            key={color}
            style={{ background: color, width, height }}
            initial={{ y: -26, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{
              ...SPRING.bouncy,
              delay: 0.18 + staggerDelay(index, 0.05),
            }}
          />
        ))}
      </span>
      <span className="relative min-w-0 flex-1">
        <span className="kk-door__name">Kopfkino</span>
        <span className="block truncate text-[14px] text-[#b9c9bf]">
          Podcasts und Hörbücher
        </span>
      </span>
      <ForwardIcon size={20} className="relative shrink-0" />
    </motion.button>
  );
}
