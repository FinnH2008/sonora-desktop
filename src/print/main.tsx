import { type ReactNode, StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  type Disc,
  type DiscPlan,
  splitTracks,
  USUAL_SECTORS,
} from '../shared/disc.js';
import {
  SleeveBack,
  SleeveFront,
  SleeveLabel,
  SleeveSpine,
} from '../shell/cds/Sleeve.js';
import { useDiscArt } from '../shell/cds/useDiscArt.js';
import { shortDay } from '../shell/cds/words.js';
import '../shell/shell.css';
import '../shell/cds/sleeve.css';
import './print.css';

/** So lange muss die Seite ruhig sein, bis sie als fertig gilt. */
const QUIET_MS = 500;
const SPINE = 6.5;
const LINE = {
  stroke: '#8a8a92',
  strokeWidth: 0.15,
  fill: 'none',
} as const;

/** Ein Teil in echten Millimetern, mit Linien zum Ausschneiden und Falten. */
function Piece({
  left,
  top,
  width,
  height,
  folds = [],
  isRound = false,
  children,
}: {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Hier wird gefaltet, gemessen von links. */
  folds?: readonly number[];
  isRound?: boolean;
  children: ReactNode;
}) {
  const place = {
    left: `${String(left)}mm`,
    top: `${String(top)}mm`,
    width: `${String(width)}mm`,
    height: `${String(height)}mm`,
  };
  const corners = [0, width].flatMap((x) => [0, height].map((y) => [x, y]));
  return (
    <>
      <div className="pr-piece" style={place}>
        {children}
      </div>
      <svg
        className="pr-marks"
        style={place}
        viewBox={`0 0 ${String(width)} ${String(height)}`}
        aria-hidden="true"
      >
        {isRound ? (
          <circle
            cx={width / 2}
            cy={height / 2}
            r={width / 2 + 0.3}
            {...LINE}
          />
        ) : (
          corners.map(([x = 0, y = 0]) => {
            const outX = x === 0 ? -1 : 1;
            const outY = y === 0 ? -1 : 1;
            return (
              <path
                key={`${String(x)}-${String(y)}`}
                d={`M${String(x + outX * 1.5)} ${String(y)}h${String(outX * 6)}M${String(x)} ${String(y + outY * 1.5)}v${String(outY * 6)}`}
                {...LINE}
              />
            );
          })
        )}
        {folds.map((x) => (
          <path
            key={x}
            d={`M${String(x)} -1.5v-6M${String(x)} ${String(height + 1.5)}v6`}
            strokeDasharray="1 0.8"
            {...LINE}
          />
        ))}
      </svg>
    </>
  );
}

function Pages({ plan, date }: { plan: DiscPlan; date: string | null }) {
  const art = useDiscArt(plan);
  return (
    <>
      <section className="pr-page">
        <Piece left={45} top={17} width={120} height={120}>
          <SleeveFront plan={plan} art={art} />
        </Piece>
        <Piece
          left={29.5}
          top={154}
          width={151}
          height={118}
          folds={[SPINE, 151 - SPINE]}
        >
          {[0, 1, 2].map((part) =>
            part === 1 ? (
              <div key={part} style={{ width: '138mm', height: '100%' }}>
                <SleeveBack plan={plan} art={art} date={date} />
              </div>
            ) : (
              <div
                key={part}
                style={{ width: `${String(SPINE)}mm`, height: '100%' }}
              >
                <SleeveSpine plan={plan} art={art} />
              </div>
            ),
          )}
        </Piece>
        <p className="pr-hint">
          An den Linien ausschneiden. Die Rückseite an den gestrichelten Linien
          nach hinten falten.
        </p>
      </section>
      <section className="pr-page">
        <Piece left={46} top={60} width={118} height={118} isRound>
          <SleeveLabel plan={plan} art={art} />
        </Piece>
        <p className="pr-hint">
          Für Klebefolie: rund ausschneiden und die Mitte offen lassen. Ein
          Zettel ohne Klebefolie gehört nicht ins Laufwerk.
        </p>
      </section>
    </>
  );
}

/** Passt die Musik nicht auf eine CD, bekommt jede ihre eigene Hülle. */
function planParts(disc: Disc): DiscPlan[] {
  const { parts } = splitTracks(disc.tracks, disc.format, USUAL_SECTORS);
  if (parts.length < 2) return [disc];
  return parts.map((tracks, index) => ({
    ...disc,
    subtitle: [
      disc.subtitle,
      `CD ${String(index + 1)} von ${String(parts.length)}`,
    ]
      .filter(Boolean)
      .join(', '),
    tracks,
  }));
}

/** Meldet sich im Seitentitel, sobald alles gezeichnet ist. */
function useReadySign(isStarted: boolean): void {
  useEffect(() => {
    if (!isStarted) return;
    let timer = 0;
    const finish = async () => {
      await document.fonts.ready;
      await Promise.all(
        [...document.images].map((image) =>
          image.decode().catch(() => undefined),
        ),
      );
      document.title = 'Druckbereit';
    };
    const wait = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void finish(), QUIET_MS);
    };
    const observer = new MutationObserver(wait);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    });
    wait();
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [isStarted]);
}

function Print() {
  const [disc, setDisc] = useState<Disc | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('cd');
    void fetch('/__desktop/cds')
      .then((response) => response.json() as Promise<{ discs: Disc[] }>)
      .then(({ discs }) => {
        setDisc(discs.find((entry) => entry.id === id) ?? null);
      });
  }, []);
  useReadySign(disc !== null);
  if (!disc) return null;
  return planParts(disc).map((plan) => (
    <Pages
      key={plan.tracks[0]?.id}
      plan={plan}
      date={shortDay(disc.burns.at(-1))}
    />
  ));
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Print />
    </StrictMode>,
  );
}
