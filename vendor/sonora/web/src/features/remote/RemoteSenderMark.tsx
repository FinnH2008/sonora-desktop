import './remote.css';
import { AnimatePresence, motion } from 'motion/react';
import type { RemoteSender } from '../../player/useRemoteOrders.js';
import { SPRING } from '../../studio/motion.js';

/** Das Gerät in der Hand, von dem die Befehle kommen. */
function HandsetIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true">
      <rect
        x="7"
        y="2.5"
        width="10"
        height="19"
        rx="2.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <circle cx="12" cy="15.4" r="1.9" fill="currentColor" />
      <path
        d="M10 6.6h4M10 9.4h4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        opacity="0.6"
      />
    </svg>
  );
}

/** Kleines Zeichen in der Leiste, jeder Befehl schickt eine Welle los. */
export function RemoteSenderMark({ sender }: { sender: RemoteSender | null }) {
  return (
    <AnimatePresence initial={false}>
      {sender ? (
        <motion.span
          key="sender"
          role="img"
          aria-label={`${sender.name} steuert mit`}
          title={`${sender.name} steuert mit`}
          initial={{ width: 0, opacity: 0, scale: 0.4 }}
          animate={{ width: 34, opacity: 1, scale: 1 }}
          exit={{ width: 0, opacity: 0, scale: 0.4 }}
          transition={SPRING.bouncy}
          className="rm-mark"
        >
          <span
            key={sender.count}
            aria-hidden="true"
            className="rm-mark__wave"
          />
          <HandsetIcon />
        </motion.span>
      ) : null}
    </AnimatePresence>
  );
}
