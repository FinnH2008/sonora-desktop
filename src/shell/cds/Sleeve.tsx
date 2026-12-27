import type { CSSProperties, ReactNode } from 'react';
import {
  type DiscPlan,
  type DiscTrack,
  type SleeveStyle,
  trackSize,
} from '../../shared/disc.js';
import {
  formatLength,
  inkOn,
  layOutMosaic,
  layOutTracks,
  titleSize,
} from './sleeve-model.js';
import type { DiscArt } from './useDiscArt.js';

/**
 * Die Hülle in echten Maßen. Alle Größen sind Millimeter: `--mm` ist auf dem
 * Schirm ein Teil der Breite, beim Drucken ein wirklicher Millimeter.
 */
export interface SleeveProps {
  plan: DiscPlan;
  art: DiscArt;
}

function mm(value: number): string {
  return `calc(var(--mm) * ${value.toFixed(3)})`;
}

function vars(values: Record<string, string>): CSSProperties {
  return values as CSSProperties;
}

function totalOf(tracks: readonly DiscTrack[]): string {
  const minutes = Math.round(
    tracks.reduce((sum, { durationMs }) => sum + durationMs, 0) / 60_000,
  );
  return minutes < 100
    ? `${String(minutes)} Minuten`
    : `${String(Math.floor(minutes / 60))} Stunden ${String(minutes % 60)} Minuten`;
}

/** Ringe wie auf der Scheibe: jeder Titel einer, so breit wie er lang ist. */
function Rings({
  plan,
  art,
  center,
  from,
  to,
}: SleeveProps & { center: [number, number]; from: number; to: number }) {
  const sizes = plan.tracks.map((track) => trackSize(track, plan.format));
  const all = sizes.reduce((sum, size) => sum + size, 0) || 1;
  let used = 0;
  return (
    <svg
      viewBox="0 0 120 120"
      preserveAspectRatio="xMidYMid slice"
      className="sl-fill"
    >
      {plan.tracks.map((track, index) => {
        const start = from + (to - from) * (used / all);
        used += sizes[index] ?? 0;
        const end = from + (to - from) * (used / all);
        return (
          <circle
            key={track.id}
            cx={center[0]}
            cy={center[1]}
            r={(start + end) / 2}
            fill="none"
            stroke={art.colorOf(track)}
            strokeWidth={Math.max(0.15, (end - start) * 0.86)}
          />
        );
      })}
    </svg>
  );
}

/** Nur das Bild, ohne Schrift. */
function Picture({
  plan,
  art,
  style,
  isRound,
}: SleeveProps & { style: SleeveStyle; isRound: boolean }) {
  const { covers, colors, washes } = art;
  const first = covers[0];
  if (style === 'cover' && first) {
    return <img src={first} alt="" className="sl-fill" draggable={false} />;
  }
  if (style === 'mosaic' && covers.length > 0) {
    const { grid, tiles } = layOutMosaic(covers.length);
    return (
      <div
        className="sl-fill grid"
        style={{
          gridTemplateColumns: `repeat(${String(grid)}, 1fr)`,
          gridTemplateRows: `repeat(${String(grid)}, 1fr)`,
        }}
      >
        {tiles.map(({ column, row, span }, index) => (
          <img
            key={`${String(column)}:${String(row)}`}
            src={covers[index]}
            alt=""
            draggable={false}
            style={{
              gridColumn: `${String(column + 1)} / span ${String(span)}`,
              gridRow: `${String(row + 1)} / span ${String(span)}`,
            }}
          />
        ))}
      </div>
    );
  }
  if (style === 'strips' && covers.length > 1) {
    return (
      <div className="sl-fill flex">
        {covers.slice(0, 7).map((cover) => (
          <span key={cover} className="sl-strip">
            <img src={cover} alt="" draggable={false} />
          </span>
        ))}
      </div>
    );
  }
  if (style === 'rings') {
    return (
      <div className="sl-fill" style={{ background: '#0d0d10' }}>
        <Rings
          plan={plan}
          art={art}
          center={isRound ? [60, 60] : [92, 96]}
          from={isRound ? 14 : 12}
          to={isRound ? 60 : 118}
        />
      </div>
    );
  }
  if (style === 'type') {
    return (
      <div className="sl-fill" style={{ background: colors[0] ?? '#d9d6cf' }} />
    );
  }
  // Leuchten, zugleich der Ersatz, wenn es keine Cover gibt.
  const [a = '#553a6b', b = '#1d3350', c = a, d = b] = washes;
  const glow = colors[0] ?? '#ff6a3d';
  const other = colors[1] ?? glow;
  return (
    <div
      className="sl-fill sl-glow"
      style={{
        background: `radial-gradient(circle at 50% 118%, #fff 0 4%, ${glow} 17%, transparent 58%), radial-gradient(circle at 8% 0%, ${other}, transparent 52%), radial-gradient(circle at 100% 22%, ${c}, transparent 60%), radial-gradient(circle at 0% 70%, ${a}, transparent 62%), linear-gradient(160deg, ${b}, ${d})`,
      }}
    />
  );
}

/** Steht der Name schon auf dem Bild, braucht es ihn nicht noch einmal. */
function hasOwnText(plan: DiscPlan, art: DiscArt): boolean {
  return plan.style === 'cover' && art.covers.length > 0;
}

function Face({
  width,
  className = '',
  children,
}: {
  width: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className="sl-box">
      <div
        className={`sl-face ${className}`}
        style={vars({ '--mm': `calc(100cqw / ${String(width)})` })}
      >
        {children}
      </div>
    </div>
  );
}

/** Vorderseite, 120 mal 120. */
export function SleeveFront({ plan, art }: SleeveProps) {
  const { style, title, subtitle } = plan;
  const paper = art.colors[0] ?? '#d9d6cf';
  const ink = style === 'type' ? inkOn(paper) : '#ffffff';
  return (
    <Face width={120}>
      <Picture plan={plan} art={art} style={style} isRound={false} />
      {hasOwnText(plan, art) ? null : (
        <div className="sl-words" data-style={style} style={{ color: ink }}>
          <strong
            style={{
              fontSize: mm(titleSize(title, style === 'type' ? 40 : 17, 104)),
            }}
          >
            {title}
          </strong>
          {subtitle ? <span>{subtitle}</span> : null}
          {style === 'type' ? (
            <small>
              {plan.tracks
                .slice(0, 24)
                .map((track) => track.title)
                .join(' / ')}
            </small>
          ) : null}
        </div>
      )}
    </Face>
  );
}

export function spineColors(art: DiscArt): { paper: string; ink: string } {
  const paper = art.colors[0] ?? '#d9d6cf';
  return { paper, ink: inkOn(paper) };
}

/** Der Rücken, 118 mal 6,5. Von oben nach unten zu lesen. */
export function SleeveSpine({ plan, art }: SleeveProps) {
  const { paper, ink } = spineColors(art);
  return (
    <div className="sl-spine" style={{ background: paper, color: ink }}>
      <strong>{plan.title}</strong>
      <span>{plan.subtitle}</span>
      <i aria-hidden="true" />
    </div>
  );
}

/** Rückseite mit Titelliste, 138 mal 118, ohne die beiden Rücken. */
export function SleeveBack({
  plan,
  art,
  date,
}: SleeveProps & { date: string | null }) {
  const { columns, size, shown } = layOutTracks(plan.tracks.length);
  const { paper } = spineColors(art);
  const rest = plan.tracks.length - shown;
  return (
    <Face width={138} className="sl-back">
      <span className="sl-line" style={{ background: paper }} />
      <header>
        <strong>{plan.title}</strong>
        <span>{plan.subtitle}</span>
      </header>
      <ol
        style={{
          fontSize: mm(size),
          columnCount: columns,
          columnGap: mm(6),
        }}
      >
        {plan.tracks.slice(0, shown).map((track, index) => (
          <li key={track.id}>
            <i>{index + 1}</i>
            <span>
              {track.title}
              {track.artist && track.artist !== plan.subtitle ? (
                <em>{track.artist}</em>
              ) : null}
            </span>
            <b>{formatLength(track.durationMs)}</b>
          </li>
        ))}
      </ol>
      <footer>
        <span>
          {rest > 0 ? `und ${String(rest)} weitere Titel, ` : ''}
          {totalOf(plan.tracks)}
          {plan.format === 'mp3' ? ', MP3-CD' : ', Audio-CD'}
        </span>
        <span>{date ? `Gebrannt am ${date}` : 'Gebrannt mit Sonora'}</span>
      </footer>
    </Face>
  );
}

/** Der runde Aufdruck, 118 im Durchmesser mit Loch. */
export function SleeveLabel({ plan, art }: SleeveProps) {
  const { style, title, subtitle } = plan;
  const paper = art.colors[0] ?? '#d9d6cf';
  const ink = style === 'type' ? inkOn(paper) : '#ffffff';
  return (
    <Face width={118} className="sl-label">
      <Picture plan={plan} art={art} style={style} isRound />
      {hasOwnText(plan, art) ? null : (
        <div className="sl-round" data-style={style} style={{ color: ink }}>
          <strong style={{ fontSize: mm(titleSize(title, 9, 62)) }}>
            {title}
          </strong>
          {subtitle ? <span>{subtitle}</span> : null}
        </div>
      )}
    </Face>
  );
}
