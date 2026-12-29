import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useState } from 'react';
import { MagicEye } from '../../studio/MagicEye.js';
import { SPRING } from '../../studio/motion.js';

const DREAM_MS = 3400;
/** Wo die Träume aufsteigen, abwechselnd links und rechts vom Auge. */
const DREAM_PLACES = ['12%', '58%', '24%', '66%'] as const;

/**
 * Noch denkt hier niemand mit: Das Auge schläft und träumt von Wünschen. Wer
 * auf den Knopf zeigt, weckt es schon halb.
 */
export function SleepingEye({
  dreams,
  children,
  action,
}: {
  dreams: readonly string[];
  children: ReactNode;
  action?: ReactNode;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [step, setStep] = useState(0);
  const [isStirring, setStirring] = useState(false);
  const [winks, setWinks] = useState(0);

  useEffect(() => {
    if (reduceMotion || isStirring) return;
    const timer = setInterval(() => {
      setStep((count) => count + 1);
    }, DREAM_MS);
    return () => {
      clearInterval(timer);
    };
  }, [isStirring, reduceMotion]);

  const dream = dreams[step % Math.max(1, dreams.length)];
  return (
    <div className="wi wi-nap" data-stirring={isStirring}>
      <div className="wi-dreams" aria-hidden="true">
        <AnimatePresence>
          {dream && !isStirring ? (
            <motion.span
              key={step}
              style={{ left: DREAM_PLACES[step % DREAM_PLACES.length] }}
              initial={{ opacity: 0, y: 46, scale: 0.86, rotate: -3 }}
              animate={{ opacity: 0.62, y: 0, scale: 1, rotate: 0 }}
              exit={{ opacity: 0, y: -54, scale: 1.06, rotate: 2 }}
              transition={{ duration: 2.6, ease: 'easeInOut' }}
            >
              {dream}
            </motion.span>
          ) : null}
        </AnimatePresence>
      </div>
      <motion.div
        className="wi-nap__eye"
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={SPRING.soft}
        onPointerDown={() => {
          setWinks((count) => count + 1);
        }}
      >
        <MagicEye
          mood={isStirring ? 'loading' : 'off'}
          progress={0.7}
          winks={winks}
          gaze={isStirring ? { x: 0, y: 0.9 } : { x: 0, y: 0.4 }}
        />
      </motion.div>
      <motion.div
        className="wi-nap__say"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ ...SPRING.soft, delay: 0.12 }}
      >
        {children}
        {action ? (
          <div
            className="mt-6"
            onPointerEnter={() => {
              setStirring(true);
            }}
            onPointerLeave={() => {
              setStirring(false);
            }}
            onFocus={() => {
              setStirring(true);
            }}
            onBlur={() => {
              setStirring(false);
            }}
          >
            {action}
          </div>
        ) : null}
      </motion.div>
    </div>
  );
}
