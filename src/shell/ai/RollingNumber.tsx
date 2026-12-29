import { motion } from 'motion/react';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';

const DIGITS = Array.from({ length: 10 }, (_, digit) => digit);

/** Eine Zahl, deren Ziffern sich wie an einem Zählwerk weiterdrehen. */
export function RollingNumber({ value }: { value: number }) {
  const digits = String(value).split('');
  return (
    <span className="ki-roll">
      <span className="sr-only">{value}</span>
      {digits.map((digit, index) => (
        <span
          // Von rechts gezählt bleibt jede Stelle dieselbe Walze.
          key={digits.length - index}
          aria-hidden="true"
          className="ki-wheel"
        >
          <motion.span
            initial={{ y: '0%' }}
            animate={{ y: `${String(Number(digit) * -10)}%` }}
            transition={SPRING.soft}
          >
            {DIGITS.map((item) => (
              <span key={item}>{item}</span>
            ))}
          </motion.span>
        </span>
      ))}
    </span>
  );
}
