import type { AiWishProgress } from '@sonora/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { sonoraApi } from '../../client.js';
import { CountUp } from '../../studio/CountUp.js';
import { MagicEye } from '../../studio/MagicEye.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import {
  EYE_LAYOUT_ID,
  fillRing,
  receptionOf,
  replyTo,
  resolveMoodAura,
} from './wish-model.js';
import './wish.css';

const RING_SIZE = 14;

type WishPhase = AiWishProgress['phase'];

/** So schnell dreht sich der Ring; 1 ist eine Runde in 30 Sekunden. */
const RING_RATE: Readonly<Record<WishPhase, number>> = {
  waking: 0.6,
  reading: 1.6,
  choosing: 3.4,
};

/**
 * Eine Hälfte des Coverrings. Die ferne liegt hinter dem Auge, die nahe davor;
 * beide drehen sich gleich, so ziehen die Cover einmal ganz herum.
 */
function RingHalf({
  side,
  covers,
  rate,
}: {
  side: 'far' | 'near';
  covers: readonly string[];
  rate: number;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    for (const animation of ref.current?.getAnimations() ?? []) {
      animation.updatePlaybackRate(rate);
    }
  }, [rate]);
  return (
    <motion.div
      aria-hidden="true"
      className="wi-scene"
      data-side={side}
      initial={{ opacity: 0, scale: 0.4 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.7 }}
      transition={SPRING.glide}
    >
      <div className="wi-tilt">
        <div ref={ref} className="wi-ring">
          {covers.map((id, index) => (
            <span
              key={index}
              className="wi-card"
              style={
                {
                  '--wi-turn': `${String((index / covers.length) * 360)}deg`,
                } as CSSProperties
              }
            >
              <motion.img
                key={id}
                src={sonoraApi.getCoverUrl(id, '256')}
                alt=""
                initial={{ opacity: 0, y: -26 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  ...SPRING.soft,
                  delay: staggerDelay(index, 0.05, 0.7),
                }}
              />
            </span>
          ))}
        </div>
      </div>
    </motion.div>
  );
}

/** Zählt weiter, solange die KI arbeitet: Wort für Wort, Blick für Blick. */
function useSteps(isRunning: boolean): number {
  const [step, setStep] = useState(0);
  useEffect(() => {
    setStep(0);
    if (!isRunning) return;
    const timer = window.setInterval(() => {
      setStep((prev) => prev + 1);
    }, 300);
    return () => {
      window.clearInterval(timer);
    };
  }, [isRunning]);
  return step;
}

const STATUS: Readonly<Record<WishPhase, string>> = {
  waking: 'Modell wird geladen',
  reading: 'Anfrage wird gelesen',
  choosing: 'Stellt die Reihenfolge zusammen',
};

const BLOBS = [
  { left: '-18%', top: '-30%' },
  { left: '42%', top: '-10%' },
  { left: '8%', top: '30%' },
] as const;

/**
 * Bühne für den Wunsch. Beim Tippen hört das magische Auge zu; beim Aussuchen
 * rückt es in die Mitte, liest Wort für Wort, und die Cover kreisen um es.
 */
export function WishStage({
  text,
  isBusy,
  progress,
  libraryCovers,
  artistNames,
  winks,
  children,
}: {
  text: string;
  isBusy: boolean;
  /** Stand vom Server: `null` ist noch unbekannt, ältere Server melden nie etwas. */
  progress: AiWishProgress | null | undefined;
  /** Album-IDs mit Cover, für den Ring vor der engeren Wahl. */
  libraryCovers: readonly string[];
  artistNames: readonly string[];
  winks: number;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const aura = resolveMoodAura(text);
  const phase = progress?.phase ?? (progress === null ? 'waking' : 'reading');
  const step = useSteps(isBusy && !reduceMotion);
  const words = text.trim().split(/\s+/);
  // Nach dem letzten Wort eine kurze Pause, dann liest das Auge noch einmal.
  const readUpTo = reduceMotion ? words.length : step % (words.length + 4);
  const chosen = progress?.coverIds ?? [];
  const covers = fillRing(
    phase === 'choosing' && chosen.length > 0 ? chosen : libraryCovers,
    RING_SIZE,
  );
  const reception = receptionOf(text);
  const reply = replyTo(text, artistNames);

  const gaze = !isBusy
    ? { x: text ? reception * 1.4 - 0.7 : 0, y: text ? 0.8 : 0 }
    : phase === 'reading'
      ? { x: Math.min(1, (readUpTo / words.length) * 2 - 1), y: 0.7 }
      : phase === 'choosing'
        ? { x: Math.cos(step * 2.4), y: Math.sin(step * 2.4) * 0.6 }
        : { x: 0, y: 0 };

  return (
    <div
      className="wi ai-glow"
      data-busy={isBusy}
      style={{ '--wi-speed': `${String(aura.speedSeconds)}s` } as CSSProperties}
    >
      {aura.colors.map((color, index) => (
        <span
          key={index}
          aria-hidden="true"
          className="wi-blob"
          style={
            {
              left: BLOBS[index]?.left,
              top: BLOBS[index]?.top,
              '--wi-color': color,
              animationDelay: `${String(index * -2.3)}s`,
            } as CSSProperties
          }
        />
      ))}

      <AnimatePresence>
        {isBusy ? (
          <RingHalf
            key="far"
            side="far"
            covers={covers}
            rate={RING_RATE[phase]}
          />
        ) : null}
      </AnimatePresence>
      <motion.div layoutId={EYE_LAYOUT_ID} className="wi-eye">
        <MagicEye
          mood={
            isBusy
              ? phase === 'waking'
                ? 'loading'
                : 'thinking'
              : text.trim()
                ? 'loading'
                : 'ready'
          }
          progress={isBusy ? 0.3 : reception}
          winks={winks}
          gaze={gaze}
        />
      </motion.div>
      <AnimatePresence>
        {isBusy ? (
          <RingHalf
            key="near"
            side="near"
            covers={covers}
            rate={RING_RATE[phase]}
          />
        ) : null}
      </AnimatePresence>

      <div className="wi-write" inert={isBusy}>
        <p className="wi-reply">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={reply}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 10 }}
              transition={{ duration: 0.18 }}
            >
              {reply}
            </motion.span>
          </AnimatePresence>
        </p>
        {children}
      </div>

      <div className="wi-say" role="status">
        <AnimatePresence mode="wait">
          {!isBusy ? null : phase === 'choosing' && progress?.name ? (
            <motion.div
              key="name"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -14 }}
              transition={SPRING.soft}
            >
              <p className="wi-name">{progress.name}</p>
              <p className="wi-note">
                {progress.found ? (
                  <>
                    <CountUp value={progress.found} />
                    <span className="sr-only">{progress.found}</span> Titel in
                    der engeren Wahl.{' '}
                  </>
                ) : null}
                {STATUS.choosing}
              </p>
            </motion.div>
          ) : (
            <motion.div
              key="words"
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -14 }}
              transition={SPRING.soft}
            >
              <p className="wi-words" aria-hidden="true">
                {words.map((word, index) => (
                  <span
                    key={index}
                    data-lit={phase === 'reading' && index < readUpTo}
                  >
                    {word}{' '}
                  </span>
                ))}
              </p>
              <p className="wi-note">
                {progress === null ? 'Einen Moment' : STATUS[phase]}
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
