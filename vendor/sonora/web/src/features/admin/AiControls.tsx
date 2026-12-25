import { motion } from 'motion/react';
import { SPRING } from '../../studio/motion.js';

/** Kleine Röhre in der Modellliste. Der Heizfaden glüht im gewählten Modell. */
export function Tube({
  isLit,
  fill,
  scale,
}: {
  isLit: boolean;
  /** Stand des Downloads von 0 bis 1, ohne Download `null`. */
  fill: number | null;
  scale: number;
}) {
  return (
    <svg
      viewBox="0 0 40 60"
      aria-hidden="true"
      className="h-[54px] w-9 flex-none overflow-visible"
      style={{
        transform: `scale(${String(scale)})`,
        transformOrigin: '50% 100%',
      }}
    >
      <motion.ellipse
        cx="20"
        cy="26"
        rx="20"
        ry="24"
        fill="#ff9d4d"
        initial={false}
        animate={{ opacity: isLit ? 0.28 : 0, scale: isLit ? 1 : 0.6 }}
        transition={SPRING.bouncy}
      />
      <path
        d="M8 46 V20 C8 9 14 9 17 4 A3 3 0 0 1 23 4 C26 9 32 9 32 20 V46 Z"
        fill="var(--st-surface)"
        fillOpacity="0.5"
        stroke="var(--st-text-3)"
        strokeWidth="1.5"
      />
      <motion.rect
        x="9.5"
        y="18"
        width="21"
        height="27"
        fill="#ff9d4d"
        initial={false}
        animate={{ scaleY: fill ?? 0, opacity: fill === null ? 0 : 0.65 }}
        style={{ originY: 1 }}
        transition={SPRING.glide}
      />
      <path
        d="M14 44 V26 M26 44 V26"
        stroke="var(--st-text-3)"
        strokeWidth="1.5"
      />
      <motion.path
        d="M14 26 Q17 16 20 25 Q23 34 26 26"
        fill="none"
        strokeWidth="2.4"
        strokeLinecap="round"
        initial={false}
        animate={{ stroke: isLit ? '#ff7a2f' : '#8a8b91' }}
        transition={{ duration: 0.5 }}
      />
      <rect x="6" y="45" width="28" height="9" rx="3" fill="#3a3b41" />
      <path
        d="M12 54 V59 M20 54 V59 M28 54 V59"
        stroke="#9c9ca0"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Drehknopf wie am Radio: Er rastet mit einem Klick bei „An“ ein. */
export function PowerKnob({
  isOn,
  disabled,
  onChange,
}: {
  isOn: boolean;
  disabled: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="ai-knob">
      <span aria-hidden="true" data-lit={!isOn}>
        Aus
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label="KI einschalten"
        disabled={disabled}
        onClick={() => {
          onChange(!isOn);
        }}
        className="ai-knob__button"
      >
        <motion.span
          className="ai-knob__cap"
          initial={false}
          animate={{ rotate: isOn ? 52 : -52 }}
          whileTap={{ scale: 0.94 }}
          transition={SPRING.bouncy}
        />
      </button>
      <span aria-hidden="true" data-lit={isOn}>
        An
      </span>
    </div>
  );
}
