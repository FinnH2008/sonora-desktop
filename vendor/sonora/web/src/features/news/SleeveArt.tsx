import type { ReactNode } from 'react';
import type { SleeveMotif } from './news.js';

/** Farben der Hüllen; `label` trägt auch das Etikett der Platte. */
export const SLEEVE_COLORS: Record<
  SleeveMotif,
  { paper: string; ink: string; label: string }
> = {
  spark: { paper: '#05040a', ink: '#f3efe8', label: '#ffb08a' },
  folder: { paper: '#2a130c', ink: '#fff2ea', label: '#ff8a5c' },
  wide: { paper: '#12101c', ink: '#f7f5ff', label: '#7ea6ff' },
  twins: { paper: '#1b1230', ink: '#fff7ef', label: '#ff9a6b' },
  puck: { paper: '#1a1630', ink: '#f3ecff', label: '#c9a7ff' },
  fingerprint: { paper: '#06191c', ink: '#e8fffb', label: '#4fe0c4' },
  onair: { paper: '#2a0a10', ink: '#fff1ea', label: '#ff5a4d' },
  menu: { paper: '#141029', ink: '#ffffff', label: '#ff8a5c' },
  guide: { paper: '#1a2340', ink: '#eef2ff', label: '#ffd27a' },
  intake: { paper: '#12261f', ink: '#eafff4', label: '#7be0ae' },
  signal: { paper: '#0e1526', ink: '#e6efff', label: '#ff7d6b' },
  tube: { paper: '#1c1014', ink: '#ffe9d3', label: '#ff8a3c' },
  disc: { paper: '#101114', ink: '#f4f1ea', label: '#ff6a3d' },
  lamp: { paper: '#0d211a', ink: '#f6ecd2', label: '#e8b34f' },
  cassette: { paper: '#f6c750', ink: '#1f1700', label: '#d9472f' },
  strings: { paper: '#1b0f0a', ink: '#f7ede6', label: '#ff6a3d' },
  skyline: { paper: '#141a3c', ink: '#eef0ff', label: '#ffc46b' },
  eye: { paper: '#06160e', ink: '#dcffe9', label: '#4fe08c' },
  festive: { paper: '#4a0f18', ink: '#fff0dc', label: '#f0b95a' },
  seals: { paper: '#1d1e22', ink: '#f3efe6', label: '#d9bf8c' },
  lyrics: { paper: '#0c3136', ink: '#e4fbf7', label: '#5fd6c8' },
  speakers: { paper: '#261545', ink: '#f2eaff', label: '#a98bff' },
  first: { paper: '#f26b3a', ink: '#1c1310', label: '#f2efe8' },
};

const HOUSES = [
  [0, 62],
  [22, 96],
  [40, 74],
  [66, 124],
  [84, 88],
  [108, 142],
  [128, 104],
  [152, 80],
  [170, 116],
] as const;
const LINES = [
  [52, 92],
  [68, 128],
  [84, 74],
  [100, 142],
  [116, 104],
] as const;
const LIGHTS = [
  [36, 60, 5],
  [62, 92, 9],
  [150, 44, 7],
  [172, 96, 12],
  [30, 122, 11],
  [96, 34, 4],
  [140, 128, 6],
  [74, 136, 4],
] as const;

function rays(count: number, inner: number, outer: number): string {
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    const point = (radius: number) =>
      `${(Math.cos(angle) * radius).toFixed(1)} ${(Math.sin(angle) * radius).toFixed(1)}`;
    return `M${point(inner)}L${point(outer)}`;
  }).join('');
}

/** Fünfzackiger Stern um den Nullpunkt. */
function star(radius: number): string {
  return Array.from({ length: 10 }, (_, index) => {
    const reach = index % 2 === 0 ? radius : radius * 0.44;
    const angle = (index / 10) * Math.PI * 2 - Math.PI / 2;
    return `${(Math.cos(angle) * reach).toFixed(1)},${(Math.sin(angle) * reach).toFixed(1)}`;
  }).join(' ');
}

const DISC_RINGS = [
  ['#ff5c93', 34, 9],
  ['#ff6a3d', 43, 7],
  ['#ffc14d', 50.5, 6],
  ['#4fd1a5', 57, 5],
  ['#4d8dff', 62.5, 4],
] as const;

const MOTIFS: Record<SleeveMotif, ReactNode> = {
  // Ein Fingerabdruck aus Schallwellen.
  // Eine Mappe, in die Album, Künstler und Titel wandern.
  folder: (
    <g>
      <rect x="34" y="70" width="132" height="92" rx="14" fill="#a8482a" />
      <g className="nw-wave">
        <rect x="46" y="34" width="46" height="46" rx="8" fill="#ff5a7a" />
        <circle cx="114" cy="50" r="24" fill="#8b5cf6" />
        <rect x="128" y="72" width="48" height="20" rx="10" fill="#ffb02e" />
      </g>
      <rect x="34" y="96" width="132" height="66" rx="14" fill="#ff6a3d" />
      <rect x="70" y="124" width="60" height="9" rx="4.5" fill="#fff2ea" />
    </g>
  ),
  // Ein breiter Bildschirm, auf dem die Farben laufen.
  wide: (
    <g>
      <rect x="18" y="46" width="164" height="92" rx="12" fill="#3a3550" />
      <g className="nw-wave">
        <rect x="26" y="54" width="148" height="76" rx="6" fill="#2a2270" />
        <circle cx="52" cy="72" r="26" fill="#ff8a5c" />
        <circle cx="148" cy="108" r="30" fill="#8b5cf6" />
        <rect x="40" y="84" width="46" height="34" rx="6" fill="#f7f5ff" />
        <rect x="98" y="88" width="60" height="11" rx="5.5" fill="#f7f5ff" />
        <rect x="98" y="106" width="38" height="8" rx="4" fill="#f7f5ff" />
      </g>
      <rect x="84" y="140" width="32" height="14" fill="#3a3550" />
      <rect x="62" y="152" width="76" height="8" rx="4" fill="#3a3550" />
    </g>
  ),
  // Zwei Bildschirme, der neue schiebt sich vor den alten.
  twins: (
    <g>
      <rect x="34" y="46" width="68" height="112" rx="10" fill="#3a3348" />
      <g className="nw-wave">
        <rect x="88" y="34" width="78" height="128" rx="20" fill="#ff9a6b" />
        <circle cx="127" cy="80" r="24" fill="#fff7ef" />
        <rect x="104" y="120" width="46" height="10" rx="5" fill="#1b1230" />
        <rect x="112" y="138" width="30" height="7" rx="3.5" fill="#1b1230" />
      </g>
    </g>
  ),
  // Ein Puck, der Funkbögen nach oben schickt.
  puck: (
    <g fill="none" stroke="#f3ecff" strokeWidth="7" strokeLinecap="round">
      {[28, 52, 76].map((radius, index) => (
        <path
          key={radius}
          className="nw-wave"
          style={{ animationDelay: `${String(index * 0.25)}s` }}
          d={`M${String(100 - radius)} 128a${String(radius)} ${String(radius)} 0 0 1 ${String(radius * 2)} 0`}
        />
      ))}
      <ellipse cx="100" cy="156" rx="46" ry="18" fill="#c9a7ff" stroke="none" />
    </g>
  ),
  fingerprint: (
    <g stroke="#e8fffb" strokeWidth="6" strokeLinecap="round">
      {[22, 48, 82, 118, 140, 104, 132, 88, 56, 34, 62, 30].map(
        (height, index) => (
          <path
            key={index}
            className="nw-wave"
            style={{ animationDelay: `${String(index * 0.1)}s` }}
            d={`M${String(28 + index * 13)} ${String(100 - height / 2)}v${String(height)}`}
            stroke={index % 4 === 3 ? '#4fe0c4' : '#e8fffb'}
          />
        ),
      )}
    </g>
  ),
  // Ein Sendemast, der Ringe in die Nacht schickt.
  onair: (
    <g fill="none" stroke="#fff1ea" strokeLinecap="round">
      {[26, 48, 72].map((radius, index) => (
        <circle
          key={radius}
          className="nw-wave"
          style={{ animationDelay: `${String(index * 0.25)}s` }}
          cx="100"
          cy="72"
          r={radius}
          strokeWidth="5"
          opacity={0.85 - index * 0.25}
        />
      ))}
      <path d="M72 180L100 78l28 102M82 144h36M90 114h20" strokeWidth="7" />
      <circle cx="100" cy="72" r="11" fill="#ff5a4d" stroke="none" />
    </g>
  ),
  // Ein aufgeschlagenes Heft, das Lesezeichen zeigt die Stelle.
  // Lichtspuren laufen auf die Mitte zu und werden zum Klangzeichen.
  spark: (
    <g strokeLinecap="round">
      {Array.from({ length: 36 }, (_, index) => {
        const angle = (index / 36) * Math.PI * 2 + (index % 3) * 0.12;
        const near = 46 + (index % 4) * 6;
        const far = near + 18 + (index % 5) * 5;
        return (
          <line
            key={index}
            className="nw-wave"
            style={{ animationDelay: `${String((index % 9) * 0.14)}s` }}
            x1={100 + Math.cos(angle) * near}
            y1={100 + Math.sin(angle) * near}
            x2={100 + Math.cos(angle + 0.18) * far}
            y2={100 + Math.sin(angle + 0.18) * far}
            stroke={['#ffbe78', '#ff603c', '#be3cbe', '#465af0'][index % 4]}
            strokeWidth="4"
          />
        );
      })}
      {[20, 40, 54, 32, 16].map((height, index) => (
        <rect
          key={height}
          x={73 + index * 12}
          y={100 - height / 2}
          width="6"
          height={height}
          rx="3"
          fill="#f3efe8"
        />
      ))}
    </g>
  ),
  // Aus der kleinen Leiste wächst die große Fläche mit ihren Namen.
  menu: (
    <g>
      <circle cx="56" cy="52" r="58" fill="#ff5a36" opacity="0.8" />
      <circle cx="160" cy="92" r="54" fill="#8b2fc9" opacity="0.85" />
      <circle cx="80" cy="156" r="60" fill="#1746d1" opacity="0.85" />
      {[104, 132, 86, 118].map((width, index) => (
        <g
          key={width}
          className="nw-wave"
          style={{ animationDelay: `${String(index * 0.18)}s` }}
        >
          <rect
            x="34"
            y={34 + index * 27}
            width={width}
            height="15"
            rx="7.5"
            fill="#fff"
          />
        </g>
      ))}
      <rect x="62" y="150" width="76" height="24" rx="12" fill="#0b0b12" />
      {[84, 100, 116].map((x) => (
        <circle key={x} cx={x} cy="162" r="3.5" fill="#fff" />
      ))}
    </g>
  ),
  guide: (
    <g strokeLinecap="round" strokeLinejoin="round">
      <path
        d="M100 46C78 32 50 32 24 40V138C50 130 78 130 100 144C122 130 150 130 176 138V40C150 32 122 32 100 46Z"
        fill="#eef2ff"
      />
      <path d="M100 46V144" stroke="#1a2340" strokeWidth="3" />
      {[60, 76, 92, 108].map((y, index) => (
        <g key={y} stroke="#1a2340" strokeWidth="4" opacity="0.55">
          <path
            d={`M40 ${String(y)}Q62 ${String(y - 5)} 86 ${String(y + 2)}`}
          />
          <path
            d={`M114 ${String(y + 2)}Q138 ${String(y - 5)} ${String(160 - index * 8)} ${String(y)}`}
          />
        </g>
      ))}
      <g className="nw-wave">
        <path d="M136 34H156V92L146 82L136 92Z" fill="#ffd27a" />
      </g>
    </g>
  ),
  // Die CD dreht sich, ihre Titel wandern als Karten in die Sammlung.
  intake: (
    <g>
      <g transform="translate(74 74)">
        <circle r="58" fill="#cfd8d4" />
        <circle r="50" fill="none" stroke="#7be0ae" strokeWidth="7" />
        <circle r="40" fill="none" stroke="#ff6a3d" strokeWidth="5" />
        <g className="nw-reel">
          <path
            d="M0 0 56 -10A57 57 0 0 1 56 10Z M0 0-56 10A57 57 0 0 1-56-10Z"
            fill="#fff"
            opacity="0.35"
          />
        </g>
        <circle r="19" fill="#12261f" stroke="#8b9a94" strokeWidth="1.6" />
      </g>
      {['#ff5c93', '#ffc14d', '#4d8dff'].map((color, index) => (
        <g
          key={color}
          transform={`translate(${String(104 + index * 22)} ${String(72 + index * 24)}) rotate(${String(-10 + index * 9)})`}
        >
          <g
            className="nw-wave"
            style={{ animationDelay: `${String(index * 0.28)}s` }}
          >
            <rect width="34" height="34" rx="6" fill={color} />
            <circle cx="12" cy="24" r="4.4" fill="#12261f" />
            <path d="M16 24V9l10-2v5" stroke="#12261f" strokeWidth="2.6" />
          </g>
        </g>
      ))}
      <path d="M18 150h164" stroke="#eafff4" strokeWidth="6" />
    </g>
  ),
  // Das Handy vorn gibt den Takt an, auf dem Bildschirm dreht sich die Platte.
  signal: (
    <g fill="none" strokeLinecap="round">
      <path d="M126 134V152M100 153H152" stroke="#e6efff" strokeWidth="5" />
      <rect
        x="62"
        y="48"
        width="122"
        height="84"
        rx="10"
        fill="#1d2a49"
        stroke="#e6efff"
        strokeWidth="3"
      />
      <circle cx="146" cy="90" r="30" fill="#080c17" />
      <circle cx="146" cy="90" r="22" stroke="#33446e" strokeWidth="1.6" />
      <circle cx="146" cy="90" r="11" fill="#ff7d6b" />
      <circle cx="146" cy="90" r="2.4" fill="#080c17" />
      {[13, 25, 37].map((radius, index) => (
        <path
          key={radius}
          className="nw-wave"
          style={{ animationDelay: `${String(index * 0.28)}s` }}
          d={`M${String(68 + radius * 0.34)} ${String(88 - radius * 0.94)}A${String(radius)} ${String(radius)} 0 0 1 ${String(68 + radius * 0.94)} ${String(88 + radius * 0.34)}`}
          stroke="#ff7d6b"
          strokeWidth={6 - index}
        />
      ))}
      <g transform="translate(46 122) rotate(16)">
        <rect
          x="-23"
          y="-40"
          width="46"
          height="80"
          rx="10"
          fill="#ff7d6b"
          stroke="#0e1526"
          strokeWidth="5"
        />
        <path d="M-7-28H7" stroke="#0e1526" strokeWidth="3.4" />
        <path d="M-6-9V13L12 2Z" fill="#0e1526" transform="translate(-2 1)" />
      </g>
    </g>
  ),
  // Eine Röhre in der Sprechblase: Die KI wohnt im Gerät und redet mit.
  tube: (
    <g transform="translate(114 82)">
      <path
        d="M-34-68H34A38 38 0 0 1 72-30V22A38 38 0 0 1 34 60H4L-30 88-26 60H-34A38 38 0 0 1-72 22V-30A38 38 0 0 1-34-68Z"
        fill="#3a1b1c"
      />
      <circle className="nw-glow" r="52" cy="-6" fill="#ff7a2f" />
      <path
        d="M-23 40V-14C-23-34-9-38-4-43Q-1-46 0-54 1-46 4-43C9-38 23-34 23-14V40Z"
        fill="#2a1416"
        fillOpacity="0.55"
        stroke="#ffe9d3"
        strokeWidth="2.4"
      />
      <path
        d="M-8 38V-17Q0-29 8-17V38"
        fill="none"
        stroke="#ffc27a"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <rect x="-14" y="-10" width="28" height="36" rx="3" fill="#4d3436" />
      <path
        d="M0-3V6M0 12V20"
        stroke="#ffc27a"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <rect x="-28" y="38" width="56" height="16" rx="5" fill="#12090b" />
      <path d="M-28 43H28" stroke="#d9a55f" strokeWidth="2.4" />
    </g>
  ),
  disc: (
    <g transform="translate(112 90)">
      <circle r="84" fill="#2a2f35" />
      <circle r="82" fill="none" stroke="#d6dde2" strokeWidth="2.4" />
      {DISC_RINGS.map(([color, radius, width]) => (
        <circle
          key={color}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={width - 1}
        />
      ))}
      <g className="nw-reel">
        <path
          d="M0 0 82 -14A83 83 0 0 1 82 14Z M0 0-82 14A83 83 0 0 1-82-14Z"
          fill="#fff"
          opacity="0.2"
        />
      </g>
      <circle r="66" fill="none" stroke="#ffb27a" strokeWidth="1.6" />
      <circle className="nw-light" cx="46.7" cy="46.7" r="4.6" fill="#fff1df" />
      <circle r="27" fill="#101114" stroke="#8b949b" strokeWidth="1.6" />
      <circle r="10" fill="#101114" stroke="#d6dde2" strokeWidth="2" />
    </g>
  ),
  lamp: (
    <>
      <path className="nw-glow" d="M66 78h92l42 96H24Z" fill="#e8b34f" />
      <path d="M0 146h200v28H0Z" fill="#5a3d26" />
      <rect x="109" y="30" width="6" height="110" fill="#d9a441" />
      <circle cx="112" cy="28" r="6" fill="#f0c566" />
      <path
        d="M52 80c0-28 18-42 44-42h32c26 0 44 14 44 42Z"
        fill="#2b8a5e"
        stroke="#0d211a"
        strokeWidth="2"
      />
      <path
        d="M66 66c4-13 14-18 28-18"
        fill="none"
        stroke="#bfe8cf"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path d="M52 80h120v5H52Z" fill="#fff0c4" />
      <path
        d="M146 86v26"
        stroke="#f0c566"
        strokeWidth="2.4"
        strokeDasharray="0.1 4.4"
        strokeLinecap="round"
      />
      <circle cx="146" cy="116" r="4" fill="#f0c566" />
      <path d="M84 146c2-9 12-12 28-12s26 3 28 12Z" fill="#d9a441" />
    </>
  ),
  cassette: (
    <g transform="translate(100 88) rotate(-8)">
      <rect x="-84" y="-54" width="168" height="108" rx="11" fill="#1f1700" />
      <path
        d="M-70 -44h140v72h-140Z"
        fill="#fff3cf"
        stroke="#1f1700"
        strokeLinejoin="round"
      />
      <path d="M-70 -28h140" stroke="#d9472f" strokeWidth="7" />
      <rect x="-50" y="-16" width="100" height="36" rx="18" fill="#1f1700" />
      {[-28, 28].map((x) => (
        <g key={x} transform={`translate(${String(x)} 2)`}>
          <g className="nw-reel">
            <circle r="12" fill="#fff3cf" />
            <path d={rays(6, 4, 9)} stroke="#1f1700" strokeWidth="3" />
          </g>
        </g>
      ))}
      <path d="M-44 54l7 -18h74l7 18Z" fill="#3a2d08" />
    </g>
  ),
  strings: (
    <g fill="none" strokeWidth="2.6" strokeLinecap="round">
      {['#cdbfd6', '#e9a08a', '#ff6a3d', '#e08a62', '#d8c7b2'].map(
        (color, index) => (
          <path
            key={color}
            stroke={color}
            d={`M-4 ${String(48 + index * 7)}L132 ${String(66 + index * 17)}L204 ${String(48 + index * 7)}`}
            strokeLinejoin="round"
          />
        ),
      )}
      <circle cx="132" cy="150" r="5" fill="#ff6a3d" stroke="none" />
    </g>
  ),
  skyline: (
    <>
      <circle cx="146" cy="58" r="19" fill="#ffc46b" />
      {HOUSES.map(([x, height], index) => (
        <g key={x}>
          <rect
            x={x}
            y={200 - height}
            width="30"
            height={height}
            fill={index % 2 === 0 ? '#2c3a86' : '#4a3a97'}
          />
          {[12, 26, 40].map((down, row) => (
            <rect
              key={down}
              className="nw-window"
              style={{ animationDelay: `${String(index * 0.7 + row * 1.3)}s` }}
              x={x + (row % 2 === 0 ? 6 : 17)}
              y={200 - height + down}
              width="6"
              height="6"
              fill="#ffdf9e"
            />
          ))}
        </g>
      ))}
    </>
  ),
  eye: (
    <g transform="translate(108 92)">
      <circle r="58" fill="#0b3a22" />
      <path
        d="M0 0L50.2 29A58 58 0 1 1 -50.2 29Z"
        fill="#4fe08c"
        className="nw-eye"
      />
      <circle r="58" fill="none" stroke="#8dffbd" strokeWidth="1.5" />
      <circle r="17" fill="#06160e" />
    </g>
  ),
  festive: (
    <>
      {LIGHTS.map(([x, y, r], index) => (
        <circle
          key={x}
          className="nw-light"
          style={{ animationDelay: `${String(index * 0.45)}s` }}
          cx={x}
          cy={y}
          r={r}
          fill={index % 3 === 0 ? '#e2574c' : '#f0b95a'}
          opacity="0.75"
        />
      ))}
      <polygon points={star(34)} transform="translate(112 84)" fill="#f0b95a" />
    </>
  ),
  seals: (
    <g transform="translate(100 88)">
      {[
        ['-34 10', '#5b5e66'],
        ['34 10', '#c7cad1'],
        ['0 -14', '#d9bf8c'],
      ].map(([at, color]) => (
        <g key={at} transform={`translate(${at ?? ''})`}>
          <circle r="33" fill={color} />
          <path d={rays(40, 24, 30)} stroke="#1d1e22" strokeWidth="1" />
          <circle r="19" fill="none" stroke="#1d1e22" strokeWidth="1.6" />
          <circle r="4" fill="#1d1e22" />
        </g>
      ))}
    </g>
  ),
  lyrics: (
    <>
      {LINES.map(([y, width], index) => (
        <rect
          key={y}
          className={index === 2 ? 'nw-sung' : undefined}
          x="18"
          y={y}
          width={width}
          height="8"
          rx="4"
          fill={index === 2 ? '#aef5ea' : '#2b6b6c'}
        />
      ))}
    </>
  ),
  speakers: (
    <g transform="translate(100 88)" fill="none" stroke="#a98bff">
      <circle r="15" fill="#a98bff" stroke="none" />
      {[28, 42, 56, 70].map((radius, index) => (
        <circle
          key={radius}
          className="nw-wave"
          style={{ animationDelay: `${String(index * 0.28)}s` }}
          r={radius}
          strokeWidth={5 - index}
          opacity={1 - index * 0.2}
        />
      ))}
    </g>
  ),
  first: (
    <g transform="translate(112 92)">
      <circle r="64" fill="#1c1310" />
      <circle r="50" fill="none" stroke="#4a3f3a" strokeWidth="2.5" />
      <circle r="38" fill="none" stroke="#4a3f3a" strokeWidth="2.5" />
      <circle r="24" fill="#f2efe8" />
      <circle r="6" fill="#1c1310" />
    </g>
  ),
};

/** Die Hülle einer Version: Motiv, Name der App und die Versionsnummer. */
export function SleeveArt({
  motif,
  version,
}: {
  motif: SleeveMotif;
  version: string;
}) {
  const { paper, ink } = SLEEVE_COLORS[motif];
  return (
    <svg viewBox="0 0 200 200" className="nw-art" aria-hidden="true">
      <rect width="200" height="200" fill={paper} />
      <g transform={motif === 'skyline' ? undefined : 'translate(0 26)'}>
        {MOTIFS[motif]}
      </g>
      <text x="187" y="25" textAnchor="end" fill={ink} fontSize="12">
        Sonora
      </text>
      <text
        x="12"
        y="50"
        fill={ink}
        fontSize="48"
        fontWeight="700"
        letterSpacing="-2"
        className="st-display"
      >
        {version}
      </text>
    </svg>
  );
}
