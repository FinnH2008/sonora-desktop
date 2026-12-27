import { motion } from 'motion/react';
import type { ReactNode } from 'react';

export function RoundButton({
  children,
  onClick,
  primary = false,
  disabled = false,
}: {
  children: ReactNode;
  onClick: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.95 }}
      disabled={disabled}
      onClick={onClick}
      className={`h-11 shrink-0 rounded-full px-5 text-[15px] font-semibold transition-[background-color,opacity] duration-200 disabled:opacity-35 ${
        primary
          ? 'bg-[var(--st-text)] text-[var(--st-bg)]'
          : 'bg-[var(--st-fill)] text-[var(--st-text)] hover:bg-[var(--st-hairline-strong)]'
      }`}
    >
      {children}
    </motion.button>
  );
}
