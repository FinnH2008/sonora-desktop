import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useId } from 'react';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import type { AiModelId } from '../../shared/ai.js';
import {
  type RimLight,
  TUBE_FOOT,
  TUBE_HEAT,
  TUBE_SHAPES,
  type TubeGlow,
  type TubeShape,
} from './tubes.js';

/**
 * Eine Röhre auf dem Verstärker. Vor dem Laden ist sie nur ein Hauch von Glas,
 * dann wächst sie an einer glühenden Kante vom Sockel bis zur Spitze.
 */
export function Tube({
  model,
  glow,
  grown,
  isGrowing,
  rim,
}: {
  model: AiModelId;
  glow: TubeGlow;
  /** Wie weit sie schon da ist, von 0 bis 1. */
  grown: number;
  isGrowing: boolean;
  rim: RimLight | null;
}) {
  const id = useId();
  const shape = TUBE_SHAPES[model];
  const { glass, half, belly, top } = shape;
  const heat = TUBE_HEAT[glow];
  // Die Kante steht bei 0 am Sockel und bei 1 knapp über der Spitze.
  const edge = TUBE_FOOT - grown * (TUBE_FOOT - top + 6);
  return (
    <svg
      viewBox="0 0 120 216"
      aria-hidden="true"
      className="ki-tube"
      data-glow={glow}
    >
      <TubeInks id={id} />
      <defs>
        <clipPath id={`${id}glass`}>
          <path d={glass} />
        </clipPath>
        <clipPath id={`${id}grown`}>
          <motion.rect
            x="-20"
            width="160"
            height="240"
            initial={false}
            animate={{ y: edge }}
            transition={SPRING.glide}
          />
        </clipPath>
      </defs>

      <g stroke="#a6a29a" strokeWidth="3" strokeLinecap="round">
        {[-0.62, -0.21, 0.21, 0.62].map((side) => (
          <path key={side} d={`M${String(60 + side * half)} 208 v7`} />
        ))}
      </g>

      {/* Der Hauch: nur Kontur und eine Ahnung vom Innenleben. */}
      <motion.g
        initial={false}
        animate={{ opacity: grown >= 1 ? 0 : 1 }}
        transition={{ duration: 0.6 }}
      >
        <path d={glass} fill={`url(#${id}breath)`} />
        <path d={glass} fill="none" stroke={`url(#${id}hint)`} />
        {shape.plates.map(([x, y, width, height]) => (
          <rect
            key={x}
            x={x}
            y={y}
            width={width}
            height={height}
            rx="3"
            fill="#fff"
            fillOpacity="0.035"
          />
        ))}
      </motion.g>

      <g clipPath={`url(#${id}grown)`}>
        <g clipPath={`url(#${id}glass)`}>
          <Glow heat={heat}>
            <ellipse
              className="ki-halo"
              cx="60"
              cy="134"
              rx={belly * 1.6}
              ry="68"
              fill={`url(#${id}halo)`}
            />
          </Glow>
          <Plates id={id} shape={shape} heat={heat} />
          <rect
            x="0"
            y={top}
            width="120"
            height="52"
            fill={`url(#${id}silver)`}
          />
          <AnimatePresence>
            {glow === 'thinking' ? <Waves key="wellen" belly={belly} /> : null}
          </AnimatePresence>
          <path d={glass} fill={`url(#${id}shine)`} />
        </g>
        <path
          d={glass}
          fill="none"
          stroke="#fff"
          strokeOpacity="0.44"
          strokeWidth="1.4"
        />
        <path
          d={`M${String(60 - half * 0.74)} 176 V${String((shape.plates[0]?.[1] ?? 90) + 6)}`}
          stroke="#fff"
          strokeOpacity="0.5"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      </g>

      {/* Die Nachbarin glüht, und das Glas fängt ihr Licht. */}
      <motion.path
        d={glass}
        fill="none"
        stroke={`url(#${id}${rim?.side ?? 'left'})`}
        strokeWidth="2.2"
        initial={false}
        animate={{ opacity: rim ? rim.strength * (0.35 + grown * 0.6) : 0 }}
        transition={{ duration: 1.4 }}
      />

      <AnimatePresence>
        {isGrowing ? (
          <motion.g
            key="kante"
            initial={{ opacity: 0, y: edge }}
            animate={{ opacity: 1, y: edge }}
            exit={{ opacity: 0, y: edge - 8, transition: { duration: 0.7 } }}
            transition={SPRING.glide}
          >
            <Edge id={id} belly={belly} />
          </motion.g>
        ) : null}
      </AnimatePresence>

      <rect
        x={60 - half - 4}
        y="188"
        width={half * 2 + 8}
        height="21"
        rx="5"
        fill={`url(#${id}base)`}
        stroke="#fff"
        strokeOpacity="0.1"
      />
      <rect
        x={60 - half - 4}
        y="191"
        width={half * 2 + 8}
        height="2.4"
        fill={`url(#${id}brass)`}
      />
    </svg>
  );
}

/** Wird langsam hell und schneller dunkel, wie ein Heizfaden. */
function Glow({ heat, children }: { heat: number; children: ReactNode }) {
  return (
    <motion.g
      initial={false}
      animate={{ opacity: heat }}
      transition={{ duration: heat > 0 ? 1.8 : 0.8, ease: 'easeOut' }}
    >
      {children}
    </motion.g>
  );
}

function Plates({
  id,
  shape: { plates, half },
  heat,
}: {
  id: string;
  shape: TubeShape;
  heat: number;
}) {
  const [, y = 90, , height = 60] = plates[0] ?? [];
  return (
    <>
      {plates.map(([x, top, width, tall]) => {
        const wire = `M${String(x + width * 0.3)} ${String(top + tall + 9)} V${String(top - 7)} Q${String(x + width / 2)} ${String(top - 15)} ${String(x + width * 0.7)} ${String(top - 7)} V${String(top + tall + 9)}`;
        const windows = [0.24, 0.6].map((place) => (
          <rect
            key={place}
            x={x + width / 2 - 2.5}
            y={top + tall * place}
            width="5"
            height={tall * 0.18}
            rx="2.5"
          />
        ));
        return (
          <g key={x}>
            <path d={wire} fill="none" stroke="#6b6d75" strokeWidth="2.4" />
            <Glow heat={heat}>
              <g className="ki-filament" fill="none" strokeLinecap="round">
                <path
                  d={wire}
                  stroke="#ff7a2f"
                  strokeOpacity="0.45"
                  strokeWidth="6"
                />
                <path d={wire} stroke="#ffd9a0" strokeWidth="2.4" />
              </g>
            </Glow>
            <rect
              x={x}
              y={top}
              width={width}
              height={tall}
              rx="3"
              fill={`url(#${id}plate)`}
            />
            {[0.18, 0.82].map((place) => (
              <path
                key={place}
                d={`M${String(x + width * place)} ${String(top + 2)} v${String(tall - 4)}`}
                stroke="#0e0e11"
                strokeOpacity="0.55"
                strokeWidth="1.2"
              />
            ))}
            <g fill="#121215">{windows}</g>
            <Glow heat={heat}>
              <g className="ki-filament" fill="#ffab5e">
                {windows}
              </g>
            </Glow>
          </g>
        );
      })}
      {/* Glimmerscheiben halten alles in der Mitte. */}
      {[y - 3, y + height + 3].map((at) => (
        <path
          key={at}
          d={`M${String(60 - half * 0.86)} ${String(at)} H${String(60 + half * 0.86)}`}
          stroke="#d9cfbf"
          strokeOpacity="0.5"
          strokeWidth="2"
        />
      ))}
    </>
  );
}

/** Beim Nachdenken steigen Lichtringe durch das Glas. */
function Waves({ belly }: { belly: number }) {
  return (
    <motion.g
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.5 }}
    >
      {[0, 1, 2].map((index) => (
        <ellipse
          key={index}
          className="ki-wave"
          cx="60"
          cy="184"
          rx={belly * 1.05}
          ry={belly * 0.28}
          fill="none"
          stroke="#ffd9a0"
          strokeWidth="2.4"
          style={{ animationDelay: `${String(index * -0.6)}s` }}
        />
      ))}
    </motion.g>
  );
}

/** Die glühende Kante, an der das Glas gerade entsteht. */
function Edge({ id, belly }: { id: string; belly: number }) {
  return (
    <>
      <ellipse
        className="ki-edge-glow"
        cx="60"
        cy="0"
        rx={belly * 1.9}
        ry="26"
        fill={`url(#${id}heat)`}
      />
      <ellipse
        cx="60"
        cy="0"
        rx={belly * 0.98}
        ry={belly * 0.17}
        fill="#ff9440"
        fillOpacity="0.28"
        stroke="#ffe6c2"
        strokeWidth="1.8"
      />
      {[-0.7, -0.3, 0.12, 0.45, 0.8].map((side, index) => (
        <circle
          key={side}
          className="ki-spark"
          cx={60 + side * belly}
          cy="-2"
          r={index % 2 === 0 ? 1.3 : 0.9}
          fill="#ffd9a0"
          style={{
            animationDelay: `${String(index * -0.43)}s`,
            animationDuration: `${String(1.5 + (index % 3) * 0.35)}s`,
          }}
        />
      ))}
    </>
  );
}

/** Alle Verläufe an einer Stelle; `id` hält die vier Röhren auseinander. */
function TubeInks({ id }: { id: string }) {
  const across = { x1: 0, x2: 1, y1: 0, y2: 0 };
  const down = { x1: 0, x2: 0, y1: 0, y2: 1 };
  return (
    <defs>
      <linearGradient id={`${id}shine`} {...across}>
        <stop offset="0" stopColor="#fff" stopOpacity="0.26" />
        <stop offset="0.16" stopColor="#fff" stopOpacity="0.05" />
        <stop offset="0.74" stopColor="#fff" stopOpacity="0.02" />
        <stop offset="1" stopColor="#fff" stopOpacity="0.2" />
      </linearGradient>
      <linearGradient id={`${id}breath`} {...across}>
        <stop offset="0" stopColor="#fff" stopOpacity="0.09" />
        <stop offset="0.3" stopColor="#fff" stopOpacity="0.01" />
        <stop offset="0.8" stopColor="#fff" stopOpacity="0.01" />
        <stop offset="1" stopColor="#fff" stopOpacity="0.07" />
      </linearGradient>
      <linearGradient id={`${id}hint`} {...down}>
        <stop offset="0" stopColor="#fff" stopOpacity="0.42" />
        <stop offset="1" stopColor="#fff" stopOpacity="0.1" />
      </linearGradient>
      <linearGradient id={`${id}silver`} {...down}>
        <stop offset="0" stopColor="#dfe3ea" stopOpacity="0.8" />
        <stop offset="0.55" stopColor="#6d727c" stopOpacity="0.36" />
        <stop offset="1" stopColor="#6d727c" stopOpacity="0" />
      </linearGradient>
      <linearGradient id={`${id}plate`} {...across}>
        <stop offset="0" stopColor="#26272c" />
        <stop offset="0.35" stopColor="#55575f" />
        <stop offset="0.6" stopColor="#3a3b42" />
        <stop offset="1" stopColor="#1b1c20" />
      </linearGradient>
      <linearGradient id={`${id}base`} {...across}>
        <stop offset="0" stopColor="#0e0d0e" />
        <stop offset="0.3" stopColor="#3a3639" />
        <stop offset="0.65" stopColor="#1d1b1d" />
        <stop offset="1" stopColor="#0b0a0b" />
      </linearGradient>
      <linearGradient id={`${id}brass`} {...across}>
        <stop offset="0" stopColor="#5d4c33" />
        <stop offset="0.32" stopColor="#f0d6a6" />
        <stop offset="0.7" stopColor="#a5875a" />
        <stop offset="1" stopColor="#4a3c29" />
      </linearGradient>
      <linearGradient id={`${id}left`} {...across}>
        <stop offset="0" stopColor="#ff9a4d" />
        <stop offset="0.4" stopColor="#ff9a4d" stopOpacity="0" />
      </linearGradient>
      <linearGradient id={`${id}right`} {...across}>
        <stop offset="0.6" stopColor="#ff9a4d" stopOpacity="0" />
        <stop offset="1" stopColor="#ff9a4d" />
      </linearGradient>
      <radialGradient id={`${id}halo`}>
        <stop offset="0" stopColor="#ffb469" stopOpacity="0.95" />
        <stop offset="0.45" stopColor="#ff7a2f" stopOpacity="0.5" />
        <stop offset="1" stopColor="#ff5a1f" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}heat`}>
        <stop offset="0" stopColor="#ffb469" stopOpacity="0.7" />
        <stop offset="1" stopColor="#ff6a24" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}
