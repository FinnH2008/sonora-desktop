import { triggerHapticFeedback } from '../../utils/gestures.js';

/**
 * Die Bibliothekslampe. An ihrer Kette hängt der Schlaf-Timer: Je näher die
 * Nacht rückt, desto weniger Licht gibt sie.
 */
export function Lamp({
  light = 1,
  label,
  onPull,
}: {
  /** 0 bis 1 */
  light?: number;
  label: string;
  onPull: () => void;
}) {
  return (
    <button
      type="button"
      className="kk-lamp st-focus"
      aria-label={label}
      title={label}
      onClick={() => {
        triggerHapticFeedback(12);
        onPull();
      }}
    >
      <svg viewBox="0 0 132 128" aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id="kk-shade" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#0f4a34" />
            <stop offset="0.55" stopColor="#1f7a54" />
            <stop offset="1" stopColor="#49b483" />
          </linearGradient>
          <linearGradient id="kk-brass" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#8a6524" />
            <stop offset="0.45" stopColor="#f0cf83" />
            <stop offset="1" stopColor="#7a571d" />
          </linearGradient>
        </defs>
        <rect
          x="63.5"
          y="6"
          width="5"
          height="108"
          rx="2.5"
          fill="url(#kk-brass)"
        />
        <circle cx="66" cy="7" r="4.5" fill="url(#kk-brass)" />
        <path d="M38 122c0-6 12.5-10 28-10s28 4 28 10z" fill="url(#kk-brass)" />
        <g className="kk-lamp__chain">
          <path
            d="M88 56v30"
            stroke="#e2bd6b"
            strokeWidth="1.8"
            strokeDasharray="0.1 3.6"
            strokeLinecap="round"
          />
          <circle cx="88" cy="90" r="3.4" fill="#f0cf83" />
        </g>
        <ellipse
          className="kk-lamp__bulb"
          cx="66"
          cy="55"
          rx="42"
          ry="6"
          fill="#fff1c9"
          style={{ opacity: light }}
        />
        <path
          d="M16 54C17 30 32 20 50 20h32c18 0 33 10 34 34 .2 2.2-1.3 3-3 3H19c-1.7 0-3.2-.8-3-3Z"
          fill="url(#kk-shade)"
        />
        <path
          d="M27 45c2-11 10-17 23-18"
          stroke="#c8f3dd"
          strokeOpacity="0.55"
          strokeWidth="3"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
    </button>
  );
}

/** Staub im Lampenlicht. */
export function Motes() {
  return (
    <div aria-hidden="true" className="kk-motes">
      {Array.from({ length: 7 }, (_, index) => (
        <span key={index} />
      ))}
    </div>
  );
}
