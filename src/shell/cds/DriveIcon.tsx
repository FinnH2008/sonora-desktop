import { motion } from 'motion/react';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import type { DiscInDrive } from '../../shared/disc.js';

const TONES: Partial<Record<DiscInDrive, string>> = {
  blank: 'var(--sn-success)',
  rewritable: 'var(--sn-warning)',
  used: 'var(--st-text-2)',
  other: 'var(--sn-danger)',
};

/** Ein Laufwerk: Ohne CD steht die Lade offen, mit CD fährt sie ein. */
export function DriveIcon({
  disc,
  isMissing,
}: {
  disc: DiscInDrive;
  isMissing: boolean;
}) {
  const isOpen = disc === 'empty';
  return (
    <svg
      width="56"
      height="44"
      viewBox="0 0 56 44"
      fill="none"
      aria-hidden="true"
      style={{ opacity: isMissing ? 0.45 : 1 }}
    >
      <motion.g
        initial={false}
        animate={{ y: isOpen ? 0 : -13, opacity: isMissing ? 0 : 1 }}
        transition={SPRING.soft}
      >
        <motion.ellipse
          cx="28"
          cy="30.5"
          rx="15"
          ry="5"
          stroke={TONES[disc] ?? 'currentColor'}
          strokeWidth="1.5"
          strokeDasharray={isOpen ? '3 3.4' : '100 0'}
          initial={false}
          animate={{ opacity: isOpen ? [0.35, 1, 0.35] : 0 }}
          transition={{ duration: 2.4, repeat: isOpen ? Infinity : 0 }}
        />
        <path
          d="M8 27.5h40l3.5 8.5a1.6 1.6 0 0 1-1.5 2.2H6A1.6 1.6 0 0 1 4.5 36z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          opacity={isOpen ? 1 : 0}
        />
      </motion.g>
      <rect
        x="4"
        y="6"
        width="48"
        height="19"
        rx="4"
        fill="var(--st-bg)"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M9 13h38"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.5"
      />
      <motion.circle
        cx="45"
        cy="19"
        r="1.8"
        fill={TONES[disc] ?? 'currentColor'}
        initial={false}
        animate={{ opacity: disc === 'busy' ? [0.2, 1, 0.2] : 1 }}
        transition={{ duration: 0.7, repeat: disc === 'busy' ? Infinity : 0 }}
      />
    </svg>
  );
}
