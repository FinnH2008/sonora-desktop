import './admin.css';
import {
  AnimatePresence,
  motion,
  useAnimationFrame,
  useReducedMotion,
  useSpring,
} from 'motion/react';
import { type ReactNode, useEffect, useRef } from 'react';
import { usePlayer } from '../../player/PlayerContext.js';
import { SPRING } from '../../studio/motion.js';
import type { MachineJob, MachineState } from './admin-model.js';

const HUB = 30;
const FULL = 74;

/** Scheibe mit drei nierenförmigen Fenstern. */
const FLANGE = [
  'M0 -83 A83 83 0 1 1 0 83 A83 83 0 1 1 0 -83 Z',
  ...[0, 120, 240].map((turn) => {
    const at = (degree: number, radius: number) => {
      const angle = ((degree + turn) * Math.PI) / 180;
      return `${(Math.sin(angle) * radius).toFixed(1)} ${(-Math.cos(angle) * radius).toFixed(1)}`;
    };
    return `M${at(-42, 70)} A70 70 0 0 1 ${at(42, 70)} Q${at(38, 46)} ${at(28, 38)} A38 38 0 0 0 ${at(-28, 38)} Q${at(-38, 46)} ${at(-42, 70)} Z`;
  }),
].join(' ');

/** Weg des Bandes: linke Spule, Umlenkrollen, Tonkopf, rechte Spule. */
const TAPE_PATH = 'M24 140 L84 203 L150 208 H250 L316 203 L376 140';

/** Wie schnell sich die Spulen drehen (Grad je Sekunde bei halbem Wickel). */
const SPEED: Readonly<Record<MachineJob, number>> = {
  empty: 0,
  scan: 300,
  details: 170,
  analysis: 80,
  idle: 0,
};

function Reel({
  x,
  tapeRef,
  wheelRef,
}: {
  x: number;
  tapeRef: (node: SVGCircleElement | null) => void;
  wheelRef: (node: SVGGElement | null) => void;
}) {
  return (
    <g transform={`translate(${String(x)} 96)`}>
      <circle r="88" fill="#000" opacity="0.35" cy="6" />
      <circle r="84" fill="#0c0c0f" />
      <circle ref={tapeRef} r={HUB} fill="url(#tm-tape)" />
      <g ref={wheelRef}>
        {/* Flansch aus Metall mit drei Fenstern, durch die man das Band sieht. */}
        <path
          fillRule="evenodd"
          fill="url(#tm-metal)"
          d={FLANGE}
          opacity="0.97"
        />
        <circle r="83" fill="none" stroke="url(#tm-rim)" strokeWidth="3" />
        <circle r="27" fill="url(#tm-rim)" />
        <circle r="19" fill="#17181c" />
        {[0, 120, 240].map((angle) => (
          <g key={angle} transform={`rotate(${String(angle)})`}>
            <rect x="-3" y="-18" width="6" height="11" rx="2" fill="#dfe2e8" />
            <circle cy="-75" r="2.6" fill="#55585f" />
          </g>
        ))}
        <circle r="7" fill="url(#tm-metal)" />
      </g>
    </g>
  );
}

/** Zeigerinstrument: Die Nadel bewegt sich, solange etwas läuft. */
function Meter({
  x,
  label,
  needleRef,
}: {
  x: number;
  label: string;
  needleRef: (node: SVGLineElement | null) => void;
}) {
  return (
    <g transform={`translate(${String(x)} 226)`}>
      <rect width="104" height="58" rx="9" fill="url(#tm-rim)" />
      <rect x="4" y="4" width="96" height="50" rx="6" fill="url(#tm-dial)" />
      <path
        d="M16 34 Q52 8 88 34"
        fill="none"
        stroke="#3a3226"
        strokeWidth="1.5"
      />
      <path
        d="M70 18 Q81 24 88 34"
        fill="none"
        stroke="#d2432f"
        strokeWidth="4"
      />
      {[0, 1, 2, 3, 4, 5, 6].map((tick) => (
        <line
          key={tick}
          x1="52"
          y1="16"
          x2="52"
          y2="21"
          stroke="#3a3226"
          transform={`rotate(${String((tick - 3) * 15)} 52 60)`}
        />
      ))}
      <line
        ref={needleRef}
        x1="52"
        y1="54"
        x2="52"
        y2="16"
        stroke="#1b1712"
        strokeWidth="1.6"
        transform="rotate(-44 52 54)"
      />
      <circle cx="52" cy="54" r="4" fill="#1b1712" />
      <text x="52" y="44" textAnchor="middle" fontSize="8" fill="#3a3226">
        {label}
      </text>
    </g>
  );
}

/** Mechanisches Zählwerk: Jede Ziffer rollt einzeln. */
export function TapeCounter({
  value,
  label,
}: {
  value: number;
  label: string;
}) {
  const digits = String(Math.max(0, Math.round(value))).padStart(5, '0');
  return (
    <span className="tape-counter" role="img" aria-label={label}>
      {digits.split('').map((digit, index) => (
        <span key={digits.length - index} className="tape-counter__cell">
          <motion.span
            className="tape-counter__strip"
            initial={false}
            animate={{ y: `${String(Number(digit) * -10)}%` }}
            transition={{
              ...SPRING.glide,
              delay: (digits.length - index) * 0.04,
            }}
          >
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((number) => (
              <span key={number}>{number}</span>
            ))}
          </motion.span>
        </span>
      ))}
    </span>
  );
}

/**
 * Der Server als Bandmaschine. Das Band wandert mit dem echten Fortschritt von
 * links nach rechts; im Leerlauf laufen die Spulen mit der Musik mit.
 */
export function TapeMachine({
  state,
  trackCount,
  children,
}: {
  state: MachineState;
  trackCount: number;
  children: ReactNode;
}) {
  const { isPlaying } = usePlayer();
  const reduceMotion = useReducedMotion() ?? false;
  const fill = useSpring(state.progress, { stiffness: 40, damping: 16 });
  const speed = useSpring(0, { stiffness: 30, damping: 14 });
  const leftWheel = useRef<SVGGElement | null>(null);
  const rightWheel = useRef<SVGGElement | null>(null);
  const leftTape = useRef<SVGCircleElement | null>(null);
  const rightTape = useRef<SVGCircleElement | null>(null);
  const angles = useRef({ left: 0, right: 40 });
  const flow = useRef<SVGPathElement | null>(null);
  const capstan = useRef<SVGGElement | null>(null);
  const needles = useRef<(SVGLineElement | null)[]>([null, null]);
  const travel = useRef(0);
  const isWorking = state.job !== 'idle' && state.job !== 'empty';

  useEffect(() => {
    fill.set(state.progress);
  }, [fill, state.progress]);
  useEffect(() => {
    speed.set(
      reduceMotion
        ? 0
        : isWorking
          ? SPEED[state.job]
          : isPlaying && state.job === 'idle'
            ? 45
            : 0,
    );
  }, [isPlaying, isWorking, reduceMotion, speed, state.job]);

  useAnimationFrame((time, delta) => {
    const done = Math.min(1, Math.max(0, fill.get()));
    // Der Wickel wächst in der Fläche, nicht im Radius.
    const area = (part: number) =>
      Math.sqrt(HUB * HUB + part * (FULL * FULL - HUB * HUB));
    const isEmpty = state.job === 'empty';
    const left = isEmpty ? HUB : area(1 - done);
    const right = isEmpty ? HUB : area(done);
    leftTape.current?.setAttribute('r', left.toFixed(1));
    rightTape.current?.setAttribute('r', right.toFixed(1));
    // Zeiger: ruhen links, schlagen aus, solange das Band läuft.
    const drive = Math.min(1, speed.get() / 170);
    needles.current.forEach((needle, side) => {
      const wobble =
        Math.sin(time / (137 + side * 31)) * 0.55 +
        Math.sin(time / (59 + side * 17) + side * 2) * 0.45;
      const angle = -44 + drive * (50 + wobble * 26);
      needle?.setAttribute('transform', `rotate(${angle.toFixed(1)} 52 54)`);
    });
    const step = (speed.get() * Math.min(delta, 60)) / 1000;
    if (Math.abs(step) < 0.002) return;
    travel.current = (travel.current - step * 0.6) % 1000;
    flow.current?.setAttribute('stroke-dashoffset', travel.current.toFixed(1));
    capstan.current?.setAttribute(
      'transform',
      `rotate(${((-travel.current * 11) % 360).toFixed(1)})`,
    );
    angles.current.left = (angles.current.left - (step * 50) / left) % 360;
    angles.current.right = (angles.current.right - (step * 50) / right) % 360;
    leftWheel.current?.setAttribute(
      'transform',
      `rotate(${angles.current.left.toFixed(2)})`,
    );
    rightWheel.current?.setAttribute(
      'transform',
      `rotate(${angles.current.right.toFixed(2)})`,
    );
  });

  return (
    <section
      aria-label="Was der Server gerade macht"
      className="tape"
      data-working={isWorking}
    >
      <div className="tape__deck">
        <svg viewBox="0 0 400 296" aria-hidden="true" className="tape__svg">
          <defs>
            {/* Flüssiges Metall: Die Lichtkanten wandern über die Fläche. */}
            <linearGradient
              id="tm-metal"
              gradientUnits="userSpaceOnUse"
              x1="-90"
              y1="-90"
              x2="90"
              y2="90"
            >
              <stop offset="0" stopColor="#f7f9fc" />
              <stop offset="0.18" stopColor="#8b92a0" />
              <stop offset="0.34" stopColor="#ffffff" />
              <stop offset="0.5" stopColor="#a8aebb" />
              <stop offset="0.64" stopColor="#4f5664" />
              <stop offset="0.8" stopColor="#eef0f5" />
              <stop offset="1" stopColor="#8e95a4" />
              {reduceMotion ? null : (
                <animateTransform
                  attributeName="gradientTransform"
                  type="rotate"
                  from="0"
                  to="360"
                  dur={isWorking ? '4s' : '14s'}
                  repeatCount="indefinite"
                />
              )}
            </linearGradient>
            <linearGradient id="tm-rim" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="0.35" stopColor="#767d8b" />
              <stop offset="0.6" stopColor="#e4e7ee" />
              <stop offset="1" stopColor="#535a67" />
            </linearGradient>
            <radialGradient id="tm-tape">
              <stop offset="0.35" stopColor="#6d3f28" />
              <stop offset="0.75" stopColor="#3f2619" />
              <stop offset="1" stopColor="#5a3523" />
            </radialGradient>
            <linearGradient id="tm-dial" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#fff3d6" />
              <stop offset="1" stopColor="#e9cf9c" />
            </linearGradient>
          </defs>
          <Reel
            x={92}
            tapeRef={(node) => {
              leftTape.current = node;
            }}
            wheelRef={(node) => {
              leftWheel.current = node;
            }}
          />
          <Reel
            x={308}
            tapeRef={(node) => {
              rightTape.current = node;
            }}
            wheelRef={(node) => {
              rightWheel.current = node;
            }}
          />
          <path
            d={TAPE_PATH}
            fill="none"
            stroke="#8a5539"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <path
            ref={flow}
            d={TAPE_PATH}
            fill="none"
            stroke="#ffd2a8"
            strokeWidth="1.4"
            strokeDasharray="3 15"
            className="tape__flow"
          />
          {[84, 316].map((x) => (
            <g key={x} transform={`translate(${String(x)} 194)`}>
              <circle r="10" fill="url(#tm-rim)" />
              <circle r="3" fill="#17181c" />
            </g>
          ))}
          <rect
            x="150"
            y="178"
            width="100"
            height="34"
            rx="12"
            fill="url(#tm-metal)"
          />
          <rect x="172" y="202" width="56" height="7" rx="2" fill="#17181c" />
          <circle cx="200" cy="191" r="6" className="tape__lamp" />
          <g transform="translate(272 199)">
            <g ref={capstan}>
              <circle r="8" fill="url(#tm-rim)" />
              <path d="M0 -6 V6 M-6 0 H6" stroke="#3a3f4a" strokeWidth="1.5" />
            </g>
          </g>
          <Meter
            x={88}
            label="LINKS"
            needleRef={(node) => {
              needles.current[0] = node;
            }}
          />
          <Meter
            x={208}
            label="RECHTS"
            needleRef={(node) => {
              needles.current[1] = node;
            }}
          />
        </svg>
      </div>
      <div className="tape__panel">
        <div className="tape__say">
          <div role="status" className="min-w-0">
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={state.headline}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -14, transition: { duration: 0.14 } }}
                transition={SPRING.soft}
                className="st-display text-[28px] font-extrabold leading-[1.1] sm:text-[34px]"
              >
                {state.headline}
              </motion.p>
            </AnimatePresence>
            <p className="mt-2 break-words text-[15px] text-[#b9babf]">
              {state.detail}
            </p>
          </div>
          <AnimatePresence initial={false}>
            {state.percent !== null ? (
              <motion.p
                key="prozent"
                role="progressbar"
                aria-label={state.headline}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={state.percent}
                className="tape__percent st-display st-tabular"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={SPRING.snappy}
              >
                {state.percent}
                <span aria-hidden="true"> %</span>
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>
        <div className="tape__track" data-on={isWorking} aria-hidden="true">
          <motion.div
            className="h-full origin-left rounded-full bg-[#ff8a5c]"
            initial={false}
            animate={{ scaleX: isWorking ? state.progress : 0 }}
            transition={SPRING.glide}
          />
        </div>
        <div className="flex items-center gap-3">
          <TapeCounter
            value={trackCount}
            label={`${trackCount.toLocaleString('de-DE')} Titel in der Sammlung`}
          />
          <span aria-hidden="true" className="text-[14px] text-[#b9babf]">
            Titel
          </span>
        </div>
        {children}
      </div>
    </section>
  );
}

/** Taste der Bandmaschine. Sie bleibt unten, solange ihre Arbeit läuft. */
export function TapeKey({
  label,
  icon,
  percent = null,
  isDown = false,
  disabled = false,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  /** Stand der Arbeit dieser Taste. */
  percent?: number | null;
  isDown?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      data-down={isDown}
      onClick={onClick}
      className="tape-key"
    >
      <span aria-hidden="true" className="flex items-center justify-between">
        {icon}
        {percent !== null ? (
          <span className="st-tabular text-[15px] font-bold">{percent} %</span>
        ) : null}
      </span>
      <span>{label}</span>
    </button>
  );
}
