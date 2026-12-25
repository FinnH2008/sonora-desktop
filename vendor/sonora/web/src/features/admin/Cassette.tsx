import './backup.css';
import { useAnimationFrame, useReducedMotion, useSpring } from 'motion/react';
import { useEffect, useRef } from 'react';

const HUB = 17;
const FULL = 44;
const CENTERS = [108, 212] as const;

/**
 * Eine Kassette. Das Band wandert mit `progress` von der linken auf die rechte
 * Spule; `speed` in Grad je Sekunde, negativ spult zurück.
 */
export function Cassette({
  color,
  title,
  note,
  progress,
  speed,
  className = '',
}: {
  color: string;
  title: string;
  note: string;
  progress: number;
  speed: number;
  className?: string;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const fill = useSpring(progress, { stiffness: 45, damping: 16 });
  const turn = useSpring(0, { stiffness: 40, damping: 16 });
  const tapes = useRef<(SVGCircleElement | null)[]>([]);
  const wheels = useRef<(SVGGElement | null)[]>([]);
  const angles = useRef([0, 30]);

  useEffect(() => {
    fill.set(progress);
  }, [fill, progress]);
  useEffect(() => {
    turn.set(reduceMotion ? 0 : speed);
  }, [reduceMotion, speed, turn]);

  useAnimationFrame((_, delta) => {
    const done = Math.min(1, Math.max(0, fill.get()));
    const step = (turn.get() * Math.min(delta, 60)) / 1000;
    [1 - done, done].forEach((part, index) => {
      // Der Wickel wächst in der Fläche, nicht im Radius.
      const radius = Math.sqrt(HUB ** 2 + part * (FULL ** 2 - HUB ** 2));
      tapes.current[index]?.setAttribute('r', radius.toFixed(1));
      if (Math.abs(step) < 0.002) return;
      const angle = ((angles.current[index] ?? 0) - (step * 30) / radius) % 360;
      angles.current[index] = angle;
      wheels.current[index]?.setAttribute(
        'transform',
        `rotate(${angle.toFixed(2)})`,
      );
    });
  });

  return (
    <svg
      viewBox="0 0 320 206"
      aria-hidden="true"
      className={`cassette ${className}`.trim()}
    >
      <rect x="2" y="2" width="316" height="202" rx="18" fill="#1e1f23" />
      <rect
        x="2.75"
        y="2.75"
        width="314.5"
        height="200.5"
        rx="17"
        fill="none"
        stroke="#ffffff24"
        strokeWidth="1.5"
      />
      {[16, 304].flatMap((x) =>
        [16, 190].map((y) => (
          <circle
            key={`${String(x)}-${String(y)}`}
            cx={x}
            cy={y}
            r="4"
            fill="#0d0d0f"
            stroke="#ffffff2e"
          />
        )),
      )}
      <path
        d="M28 24a8 8 0 0 1 8-8h248a8 8 0 0 1 8 8v122a8 8 0 0 1-8 8H36a8 8 0 0 1-8-8Z"
        fill={color}
      />
      <text x="42" y="40" className="cassette__title">
        {title}
      </text>
      <text x="42" y="57" className="cassette__note">
        {note}
      </text>
      <path d="M28 66h264" stroke="#17161a33" strokeWidth="1.5" />
      <rect x="62" y="74" width="196" height="70" rx="35" fill="#17161a" />
      <clipPath id="cassette-window">
        <rect x="66" y="78" width="188" height="62" rx="31" />
      </clipPath>
      <g clipPath="url(#cassette-window)">
        {CENTERS.map((x, index) => (
          <g key={x} transform={`translate(${String(x)} 109)`}>
            <circle
              ref={(node) => {
                tapes.current[index] = node;
              }}
              r={HUB}
              fill="#5a3a2a"
            />
            <g
              ref={(node) => {
                wheels.current[index] = node;
              }}
            >
              <circle r="17" fill="#f4f2ee" />
              <circle r="11" fill="#17161a" />
              {[0, 60, 120, 180, 240, 300].map((angle) => (
                <rect
                  key={angle}
                  transform={`rotate(${String(angle)})`}
                  x="-2"
                  y="-12"
                  width="4"
                  height="6"
                  rx="1"
                  fill="#f4f2ee"
                />
              ))}
            </g>
          </g>
        ))}
      </g>
      <path d="M78 204l12-36h140l12 36Z" fill="#141518" stroke="#ffffff1f" />
      <circle cx="116" cy="188" r="5" fill="#0a0a0c" stroke="#ffffff2e" />
      <circle cx="204" cy="188" r="5" fill="#0a0a0c" stroke="#ffffff2e" />
    </svg>
  );
}
