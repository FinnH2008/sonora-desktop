/**
 * „Neu oder Klassisch?“: beide Looks bildschirmfüllend und in Bewegung, mit
 * dem Finger hin und her gewischt, unten der große Knopf.
 */
import { useEffect, useRef, useState } from 'react';
import { DialogSurface } from '../../design-system/Sheet.js';
import type { Look } from '../../prefs.js';
import type { SwipeDirection } from '../../studio/swipe-close.js';
import './look-chooser.css';

const LOOKS: readonly { id: Look; name: string }[] = [
  { id: 'klassisch', name: 'Klassisch' },
  { id: 'neu', name: 'Neu' },
];

const SCENE_MS = 3200;
const NO_SWIPE: readonly SwipeDirection[] = [];

const COVERS = [
  ['Blaue Stunde', 'Samt & Rauch', '#1d3557', '#e9a65a'],
  ['Nachtzug', 'Ferne Gleise', '#12343b', '#2dd4bf'],
  ['Kirschrot', 'Mara Lind', '#7f1d1d', '#fb7185'],
  ['Salzluft', 'Küstenlicht', '#0c4a6e', '#a5f3fc'],
] as const;

function Albums() {
  return (
    <div className="lc-scene lc-albums">
      <p className="lc-h">Alben</p>
      <p className="lc-chips">
        <i>Alle</i>
        <i>Neu</i>
        <i>Favoriten</i>
      </p>
      <div className="lc-grid">
        {COVERS.map(([title, artist, from, to], index) => (
          <figure
            key={title}
            style={{ animationDelay: `${String(index * 80)}ms` }}
          >
            <span
              className="lc-cv"
              style={{ background: `linear-gradient(145deg, ${from}, ${to})` }}
            />
            <b>{title}</b>
            <small>{artist}</small>
          </figure>
        ))}
      </div>
    </div>
  );
}

function Player() {
  return (
    <div className="lc-scene lc-player">
      <span className="lc-big" />
      <p className="lc-title">Spätvorstellung</p>
      <p className="lc-artist">Samt &amp; Rauch</p>
      <span className="lc-bar">
        <i />
      </span>
      <p className="lc-ctl">
        <span>⏮</span>
        <span className="lc-play">❚❚</span>
        <span>⏭</span>
      </p>
    </div>
  );
}

export function LookChooser({
  current,
  onChoose,
}: {
  current: Look;
  onChoose: (look: Look) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [index, setIndex] = useState(() => (current === 'neu' ? 1 : 0));
  const [scene, setScene] = useState(0);

  const show = (next: number, behavior: ScrollBehavior = 'smooth') => {
    const track = trackRef.current;
    track?.scrollTo?.({ left: next * track.clientWidth, behavior });
    setIndex(next);
  };

  useEffect(() => {
    show(index, 'auto');
    const timer = window.setInterval(() => {
      setScene((value) => 1 - value);
    }, SCENE_MS);
    return () => {
      window.clearInterval(timer);
    };
    // Only on mount: the start position and the clock for the scenes.
  }, []);

  const shown = LOOKS[index] ?? LOOKS[1];
  const other = LOOKS[1 - index] ?? LOOKS[0];

  return (
    <DialogSurface
      className="lc-root"
      label="Wie soll Sonora aussehen?"
      // Escape keeps what is shown today.
      onClose={() => {
        onChoose(current);
      }}
      swipe={NO_SWIPE}
    >
      <div
        className="lc-track"
        ref={trackRef}
        onScroll={(event) => {
          const { scrollLeft, clientWidth } = event.currentTarget;
          if (clientWidth > 0) setIndex(Math.round(scrollLeft / clientWidth));
        }}
      >
        {LOOKS.map((look, at) => (
          <section
            key={look.id}
            className={`lc-slide lc-slide--${look.id}`}
            aria-label={look.name}
            aria-hidden={at !== index}
          >
            {/* The key restarts the entrance each time a scene comes up. */}
            {scene === 0 ? (
              <Albums key={`a-${String(at === index)}`} />
            ) : (
              <Player key={`p-${String(at === index)}`} />
            )}
          </section>
        ))}
      </div>
      <div className="lc-top">
        {LOOKS.map((look, at) => (
          <button
            key={look.id}
            type="button"
            className="st-focus"
            aria-pressed={at === index}
            onClick={() => {
              show(at);
            }}
          >
            {look.name}
          </button>
        ))}
      </div>
      <div className="lc-bottom">
        <p>
          {shown?.name} · wischen für „{other?.name}“
        </p>
        <button
          type="button"
          className="st-focus lc-choose"
          onClick={() => {
            onChoose(shown?.id ?? 'neu');
          }}
        >
          Diesen nehmen
        </button>
        <small>Ändern kannst du das jederzeit im Profil.</small>
      </div>
    </DialogSurface>
  );
}
