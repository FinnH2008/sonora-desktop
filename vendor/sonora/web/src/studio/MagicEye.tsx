import {
  motion,
  useAnimate,
  useAnimationFrame,
  useMotionTemplate,
  useReducedMotion,
  useSpring,
  useTransform,
} from 'motion/react';
import { type PointerEvent, useEffect, useRef } from 'react';
import './magic-eye.css';
import { SPRING } from './motion.js';

/** Was das magische Auge zeigt. */
export type EyeMood = 'off' | 'loading' | 'ready' | 'thinking' | 'trouble';

/** Vom Scheitel nach unten, einmal rechts und einmal links herum. */
const HALVES = [
  'M0 -52 A52 52 0 0 1 0 52',
  'M0 -52 A52 52 0 0 0 0 52',
] as const;

/** Feine Strahlen im Leuchtstoff. */
const RAYS = Array.from({ length: 72 }, (_, index) => {
  const angle = (index / 72) * Math.PI * 2;
  const at = (radius: number) =>
    `${(Math.cos(angle) * radius).toFixed(1)} ${(Math.sin(angle) * radius).toFixed(1)}`;
  return `M${at(22)} L${at(83)}`;
}).join('');

const COLOR: Readonly<Record<EyeMood, string>> = {
  off: '#4be08a',
  loading: '#4be08a',
  ready: '#4be08a',
  thinking: '#8dffb8',
  trouble: '#ffae4b',
};

/**
 * Magisches Auge: die Anzeigeröhre alter Radios und das Gesicht der KI. Der
 * dunkle Keil schließt sich, je besser der Empfang ist: beim Download, beim
 * Zuhören und ganz, wenn sie bereit ist. Beim Nachdenken zittert er.
 */
export function MagicEye({
  mood,
  progress,
  winks,
  gaze,
}: {
  mood: EyeMood;
  /** Empfang von 0 bis 1, solange `mood` auf `loading` steht. */
  progress: number;
  /** Zählt hoch, wenn das Auge zwinkern soll. */
  winks: number;
  /** Blickrichtung von -1 bis 1; ohne Angabe folgt der Blick dem Zeiger. */
  gaze?: { x: number; y: number } | undefined;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const lit = useSpring(0, { stiffness: 60, damping: 13 });
  const length = useTransform(lit, (value) =>
    (Math.min(1, Math.max(0, value)) * 100).toFixed(2),
  );
  const dash = useMotionTemplate`${length} 200`;
  const lookX = useSpring(0, SPRING.soft);
  const lookY = useSpring(0, SPRING.soft);
  const isOn = mood !== 'off';
  const wasOn = useRef(isOn);
  const started = useRef(0);

  useEffect(() => {
    lit.set(
      mood === 'off'
        ? 0
        : mood === 'loading'
          ? 0.08 + progress * 0.86
          : mood === 'trouble'
            ? 0.42
            : 0.97,
    );
  }, [lit, mood, progress]);

  const gazeX = gaze?.x ?? 0;
  const gazeY = gaze?.y ?? 0;
  useEffect(() => {
    if (reduceMotion) return;
    lookX.set(gazeX * 11);
    lookY.set(gazeY * 11);
  }, [gazeX, gazeY, lookX, lookY, reduceMotion]);

  // Beim Einschalten wärmt sich die Röhre auf und flackert dabei.
  useEffect(() => {
    if (wasOn.current === isOn) return;
    wasOn.current = isOn;
    void animate(
      '.eye__light',
      {
        opacity:
          isOn && !reduceMotion ? [0, 0.5, 0.15, 0.75, 0.4, 1] : isOn ? 1 : 0,
      },
      { duration: isOn && !reduceMotion ? 1.3 : 0.4, ease: 'easeOut' },
    );
  }, [animate, isOn, reduceMotion]);

  useEffect(() => {
    if (winks === 0 || reduceMotion) return;
    void animate(
      '.eye__glass',
      { scaleY: [1, 0.04, 1] },
      { duration: 0.34, ease: 'easeInOut' },
    );
  }, [animate, reduceMotion, winks]);

  useAnimationFrame((time) => {
    if (mood !== 'thinking' || reduceMotion) {
      started.current = 0;
      return;
    }
    started.current ||= time;
    const t = (time - started.current) / 1000;
    lit.set(0.66 + Math.sin(t * 2.1) * 0.2 + Math.sin(t * 5.3) * 0.1);
  });

  const look = (event: PointerEvent<HTMLDivElement>) => {
    if (reduceMotion) return;
    const box = event.currentTarget.getBoundingClientRect();
    lookX.set(((event.clientX - box.left) / box.width - 0.5) * 16);
    lookY.set(((event.clientY - box.top) / box.height - 0.5) * 16);
  };

  return (
    <div
      ref={scope}
      aria-hidden="true"
      className="eye"
      data-mood={mood}
      style={{ color: COLOR[mood] }}
      onPointerMove={look}
      onPointerLeave={() => {
        lookX.set(0);
        lookY.set(0);
      }}
    >
      <span className="eye__halo" />
      <div className="eye__rim">
        <div className="eye__glass">
          <svg viewBox="-90 -90 180 180">
            <circle r="86" fill="#07120c" />
            <circle r="52" fill="none" stroke="#12301f" strokeWidth="62" />
            <g className="eye__light" style={{ opacity: isOn ? 1 : 0 }}>
              {HALVES.map((d) => (
                <motion.path
                  key={d}
                  d={d}
                  pathLength={100}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="62"
                  style={{ strokeDasharray: dash }}
                />
              ))}
            </g>
            <path
              d={RAYS}
              stroke="#04140b"
              strokeOpacity="0.32"
              strokeWidth="1.3"
            />
            <circle r="83" fill="url(#eye-depth)" />
            <motion.g style={{ x: lookX, y: lookY }}>
              <circle r="25" fill="#0b0d0c" />
              <circle r="25" fill="url(#eye-cap)" />
              <circle cx="-8" cy="-9" r="4.5" fill="#fff" opacity="0.55" />
            </motion.g>
            <path
              d="M-62 -34 A70 70 0 0 1 -14 -69 A92 92 0 0 0 -62 -34 Z"
              fill="#fff"
              opacity="0.3"
            />
            <defs>
              <radialGradient id="eye-depth">
                <stop offset="0.24" stopColor="#000" stopOpacity="0.5" />
                <stop offset="0.45" stopColor="#000" stopOpacity="0" />
                <stop offset="0.78" stopColor="#000" stopOpacity="0" />
                <stop offset="1" stopColor="#000" stopOpacity="0.72" />
              </radialGradient>
              <radialGradient id="eye-cap" cx="0.35" cy="0.3">
                <stop offset="0" stopColor="#4a4f4c" />
                <stop offset="0.8" stopColor="#0b0d0c" />
              </radialGradient>
            </defs>
          </svg>
        </div>
      </div>
    </div>
  );
}
