import { motion } from 'motion/react';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';

/** Unter der Anmeldung: bei welchem Server, und der Weg zu einem anderen. */
export function SignInBar({
  server,
  onSwitch,
}: {
  server: { origin: string; name: string };
  onSwitch: () => void;
}) {
  return (
    <motion.div
      className="sv-bar"
      initial={{ y: 70 }}
      animate={{ y: 0 }}
      exit={{ y: 70 }}
      transition={SPRING.glide}
    >
      <p className="min-w-0 truncate text-[14px] text-[var(--st-text-2)]">
        Server:{' '}
        <span className="font-semibold text-[var(--st-text)]">
          {new URL(server.origin).host}
        </span>
      </p>
      <button
        type="button"
        className="h-10 shrink-0 rounded-full bg-[var(--st-fill)] px-5 text-[14.5px] font-semibold"
        onClick={onSwitch}
      >
        Anderer Server
      </button>
    </motion.div>
  );
}
