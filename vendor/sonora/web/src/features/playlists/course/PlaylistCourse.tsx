import type { Track } from '@sonora/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type CSSProperties,
  type KeyboardEvent,
  memo,
  type PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { SegmentedControl } from '../../../design-system/components.js';
import { usePlayerTime } from '../../../player/PlayerContext.js';
import { useCoverPalette } from '../../../studio/CatalogParts.js';
import { CountUp } from '../../../studio/CountUp.js';
import { PlayIcon } from '../../../studio/icons.js';
import { SPRING } from '../../../studio/motion.js';
import { trackCoverUrl } from '../playlist-helpers.js';
import {
  averageOf,
  buildSkyline,
  clockTicks,
  clockTime,
  type Course,
  type CourseMeasure,
  type CourseStop,
  describeTempo,
  emberColor,
  linePath,
  measureOf,
  pickRoofs,
  stopAt,
  tempoLines,
  trendOf,
} from './course-model.js';

const MEASURES = [
  { value: 'tempo', label: 'Tempo' },
  { value: 'energy', label: 'Energie' },
  { value: 'mood', label: 'Stimmung' },
] as const satisfies { value: CourseMeasure; label: string }[];

const EDGE_WORDS = {
  energy: { high: 'kraftvoll', low: 'ruhig' },
  mood: { high: 'heiter', low: 'düster' },
} as const;

/** Auch das niedrigste Haus ragt über den Horizont. */
const FLOOR = 0.12;
/** So hoch reicht die Skyline; darüber stehen die Cover. */
const CEILING = 0.7;

const topOf = (height: number) => (FLOOR + height * (1 - FLOOR)) * CEILING;

const percent = (value: number) => `${(value * 100).toFixed(2)}%`;

/** Ein Haus je Titel. Getrennt gemerkt, damit Zielen nur wenig neu zeichnet. */
const Houses = memo(function Houses({
  course: { stops, totalMs },
  heights,
  playingIndex,
  marked,
}: {
  course: Course;
  heights: readonly (number | null)[];
  playingIndex: number;
  marked: ReadonlySet<string> | null;
}) {
  return (
    <div aria-hidden="true" className="pc-skyline">
      {stops.map(({ track, startMs, lengthMs }, index) => {
        const height = heights[index] ?? null;
        return (
          <span
            key={index}
            className="pc-house"
            data-state={
              marked && !marked.has(track.id)
                ? 'aside'
                : index < playingIndex
                  ? 'past'
                  : undefined
            }
            style={
              {
                left: percent(startMs / totalMs),
                width: percent(lengthMs / totalMs),
                '--pc-top': percent(1 - topOf(height ?? 0)),
                '--pc-color': height === null ? '#3a3340' : emberColor(height),
                '--pc-delay': `${String(Math.round((index / stops.length) * 420))}ms`,
              } as CSSProperties
            }
          />
        );
      })}
    </div>
  );
});

/** Der Himmel nimmt die Farben des laufenden Covers an. */
function Sky({ track }: { track: Track | undefined }) {
  const { mesh1Hex, mesh2Hex } = useCoverPalette(
    track ? trackCoverUrl(track, '256') : null,
    track?.title ?? 'Verlauf',
  );
  return (
    <AnimatePresence initial={false}>
      <motion.span
        key={`${mesh1Hex}${mesh2Hex}`}
        aria-hidden="true"
        className="pc-stage__sky"
        initial={{ opacity: 0 }}
        animate={{ opacity: 0.5 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.9 }}
        style={{
          background: `radial-gradient(80% 70% at 12% 0%, ${mesh1Hex}, transparent 70%), radial-gradient(70% 60% at 96% 12%, ${mesh2Hex}, transparent 72%)`,
        }}
      />
    </AnimatePresence>
  );
}

/** Lichtpunkt, der mit der Musik über die Linie wandert und im Takt pulst. */
function Traveller({
  course,
  index,
  trend,
  isPlaying,
  onStart,
}: {
  course: Course;
  index: number;
  trend: readonly number[];
  isPlaying: boolean;
  /** Meldet, wann die Playlist begonnen hätte, auch nach dem Spulen. */
  onStart: (startMs: number) => void;
}) {
  const { positionSec } = usePlayerTime();
  const stop = course.stops[index];
  const reported = useRef(0);
  useEffect(() => {
    if (!stop) return;
    const startMs = Date.now() - stop.startMs - positionSec * 1000;
    if (Math.abs(startMs - reported.current) < 5000) return;
    reported.current = startMs;
    onStart(startMs);
  }, [onStart, positionSec, stop]);
  if (!stop) return null;
  const share = Math.min(1, (positionSec * 1000) / stop.lengthMs);
  const x = (stop.startMs + share * stop.lengthMs) / course.totalMs;
  // Zwischen den Titelmitten verläuft die Linie; das Licht bleibt darauf.
  const side = share < 0.5 ? index - 1 : index + 1;
  const here = trend[index] ?? 0;
  const ease = Math.abs(share - 0.5);
  const y = here + ((trend[side] ?? here) - here) * 2 * ease * ease;
  return (
    <span
      aria-hidden="true"
      className="pc-light"
      data-playing={isPlaying}
      style={
        {
          left: percent(x),
          bottom: percent(topOf(y)),
          '--pc-bpm': stop.bpm ?? 90,
        } as CSSProperties
      }
    />
  );
}

/** Die Uhr läuft weiter, solange nichts spielt. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return now;
}

function readValue(stop: CourseStop, measure: CourseMeasure): string {
  const value = measureOf(stop, measure);
  if (value === null) return '–';
  return measure === 'tempo' ? String(value) : String(Math.round(value * 100));
}

/**
 * Die Playlist als Skyline bei Nacht: Jeder Titel ist ein Haus, so breit wie
 * seine Dauer und so hoch wie sein Tempo. Darüber zieht sich der Verlauf.
 */
export function PlaylistCourse({
  course,
  isLoading,
  playingIndex,
  isPlaying,
  marked,
  initialMeasure = 'tempo',
  onPlay,
}: {
  course: Course;
  isLoading: boolean;
  playingIndex: number;
  isPlaying: boolean;
  /** Titel der Auswahl, ohne Filter `null`. */
  marked: ReadonlySet<string> | null;
  initialMeasure?: CourseMeasure | undefined;
  onPlay: (index: number) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [measure, setMeasure] = useState<CourseMeasure>(initialMeasure);
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const { stops, totalMs, analyzedCount } = course;
  const now = useNow();
  const [playedFrom, setPlayedFrom] = useState(now);
  const isRunning = isPlaying && playingIndex >= 0;
  const start = new Date(isRunning ? playedFrom : now);
  const skyline = useMemo(() => buildSkyline(stops, measure), [stops, measure]);
  const heights = useMemo(
    () => skyline?.heights ?? stops.map(() => null),
    [skyline, stops],
  );
  const trend = useMemo(() => trendOf(heights), [heights]);
  const roofs = useMemo(() => pickRoofs(course, heights, 7), [course, heights]);
  const line = useMemo(
    () =>
      linePath(
        stops.map((stop, index) => ({
          x: ((stop.startMs + stop.lengthMs / 2) / totalMs) * 100,
          y: 100 - topOf(trend[index] ?? 0) * 100,
        })),
      ),
    [stops, totalMs, trend],
  );

  // Eine neue Liste hat andere Titel an diesen Stellen.
  useEffect(() => {
    setPinned(null);
  }, [stops]);

  const focusIndex =
    hovered ?? pinned ?? (playingIndex >= 0 ? playingIndex : null);
  const focus = focusIndex === null ? undefined : stops[focusIndex];
  const cover = focus ? trackCoverUrl(focus.track, '256') : null;
  const timeOf = (stop: CourseStop) =>
    clockTime(new Date(start.getTime() + stop.startMs));

  const indexFrom = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return stopAt(course, (event.clientX - box.left) / box.width);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const from = focusIndex ?? 0;
    const target = {
      ArrowRight: from + 1,
      ArrowUp: from + 1,
      ArrowLeft: from - 1,
      ArrowDown: from - 1,
      PageUp: from + 10,
      PageDown: from - 10,
      Home: 0,
      End: stops.length - 1,
    }[event.key];
    if (target !== undefined) {
      event.preventDefault();
      setPinned(Math.min(stops.length - 1, Math.max(0, target)));
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onPlay(from);
    }
  };

  const unit = measure === 'tempo' ? 'BPM' : '%';
  const overview = averageOf(stops, measure);
  const spoken = (stop: CourseStop) =>
    [
      `${stop.track.title} von ${stop.track.artistName ?? 'Unbekannter Künstler'}`,
      stop.bpm === null ? null : `${String(stop.bpm)} BPM`,
      `um ${timeOf(stop)}`,
    ]
      .filter(Boolean)
      .join(', ');

  return (
    <section
      aria-label="Verlauf der Playlist"
      className="pc-stage"
      data-ready={skyline !== null}
    >
      <Sky track={stops[pinned ?? Math.max(0, playingIndex)]?.track} />
      <span aria-hidden="true" className="pc-stage__stars" />

      <div className="pc-head">
        <div className="pc-readout">
          {focus && cover ? (
            <motion.img
              key={focus.track.id}
              src={cover}
              alt=""
              initial={reduceMotion ? false : { scale: 0.86, opacity: 0.4 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={SPRING.snappy}
              className="pc-readout__cover"
            />
          ) : null}
          <div className="min-w-0">
            <p className="pc-readout__value" aria-hidden="true">
              {focus ? (
                <span>{readValue(focus, measure)}</span>
              ) : skyline ? (
                <CountUp
                  value={measure === 'tempo' ? overview : overview * 100}
                />
              ) : (
                <span>–</span>
              )}
              <small>
                {unit}
                {focus ? '' : ' im Schnitt'}
              </small>
            </p>
            {focus ? (
              <p className="pc-readout__title">{focus.track.title}</p>
            ) : null}
            <p className="pc-readout__text">
              {focus
                ? [
                    `${isRunning && focusIndex === playingIndex ? 'seit' : 'um'} ${timeOf(focus)}`,
                    focus.track.artistName,
                    focus.keyName,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : skyline
                  ? describeTempo(stops)
                  : isLoading
                    ? 'Der Verlauf wird gelesen …'
                    : 'Sonora hört sich die Titel gerade an. Danach siehst du hier Tempo und Stimmung.'}
            </p>
          </div>
          <AnimatePresence>
            {pinned !== null && pinned !== playingIndex ? (
              <motion.button
                key="play"
                type="button"
                aria-label={`${stops[pinned]?.track.title ?? 'Titel'} abspielen`}
                initial={{ scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0, opacity: 0 }}
                whileTap={{ scale: 0.86 }}
                transition={SPRING.bouncy}
                onClick={() => {
                  onPlay(pinned);
                  setPinned(null);
                }}
                className="st-focus pc-play"
              >
                <PlayIcon size={20} />
              </motion.button>
            ) : null}
          </AnimatePresence>
        </div>
        {skyline ? (
          <SegmentedControl
            ariaLabel="Was der Verlauf zeigt"
            size="sm"
            value={measure}
            options={MEASURES}
            onChange={setMeasure}
            className="pc-switch"
          />
        ) : null}
      </div>

      <div
        role="slider"
        tabIndex={0}
        aria-label="Titel im Verlauf auswählen, Eingabetaste spielt"
        aria-valuemin={1}
        aria-valuemax={stops.length}
        aria-valuenow={(focusIndex ?? 0) + 1}
        aria-valuetext={focus ? spoken(focus) : 'Noch kein Titel gewählt'}
        data-no-sheet-swipe="true"
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          if (event.pointerType !== 'mouse') setPinned(indexFrom(event));
        }}
        onPointerMove={(event) => {
          if (event.pointerType === 'mouse') setHovered(indexFrom(event));
          else if (event.buttons > 0) setPinned(indexFrom(event));
        }}
        onPointerLeave={() => {
          setHovered(null);
        }}
        onClick={() => {
          // Mit dem Finger wird erst gezielt; dann spielt der Knopf.
          if (hovered !== null) onPlay(hovered);
        }}
        className="pc-plot"
      >
        {skyline && measure === 'tempo'
          ? tempoLines(skyline).map((bpm) => (
              <span
                key={bpm}
                aria-hidden="true"
                className="pc-rule"
                style={{
                  bottom: percent(
                    topOf((bpm - skyline.low) / (skyline.high - skyline.low)),
                  ),
                }}
              >
                {bpm}
              </span>
            ))
          : null}
        {skyline && measure !== 'tempo'
          ? (['high', 'low'] as const).map((edge) => (
              <span
                key={edge}
                aria-hidden="true"
                className="pc-rule"
                style={{ bottom: percent(topOf(edge === 'high' ? 1 : 0)) }}
              >
                {EDGE_WORDS[measure][edge]}
              </span>
            ))
          : null}

        <Houses
          course={course}
          heights={heights}
          playingIndex={playingIndex}
          marked={marked}
        />
        {focus && focusIndex !== null ? (
          <span
            aria-hidden="true"
            className="pc-focus"
            style={
              {
                left: percent(focus.startMs / totalMs),
                width: percent(focus.lengthMs / totalMs),
                '--pc-top': percent(1 - topOf(heights[focusIndex] ?? 0)),
              } as CSSProperties
            }
          />
        ) : null}

        {skyline
          ? roofs.map((index, order) => {
              const stop = stops[index];
              if (!stop) return null;
              return (
                <motion.span
                  key={index}
                  aria-hidden="true"
                  className="pc-roof"
                  data-spare={order % 2 === 1}
                  data-aside={marked ? !marked.has(stop.track.id) : false}
                  initial={
                    reduceMotion ? false : { opacity: 0, y: 24, scale: 0.6 }
                  }
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{ ...SPRING.bouncy, delay: 0.5 + order * 0.07 }}
                  style={{
                    left: percent((stop.startMs + stop.lengthMs / 2) / totalMs),
                    bottom: percent(
                      topOf(Math.max(heights[index] ?? 0, trend[index] ?? 0)),
                    ),
                  }}
                >
                  <img
                    src={trackCoverUrl(stop.track, '128') ?? ''}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                </motion.span>
              );
            })
          : null}

        {skyline ? (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="pc-line"
          >
            <motion.path
              initial={false}
              animate={{ d: line }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { duration: 0.7, ease: 'easeInOut' }
              }
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : null}
        {skyline && playingIndex >= 0 ? (
          <Traveller
            course={course}
            index={playingIndex}
            trend={trend}
            isPlaying={isPlaying}
            onStart={setPlayedFrom}
          />
        ) : null}
      </div>

      <div aria-hidden="true" className="pc-clock">
        <span>{isRunning ? clockTime(start) : 'jetzt'}</span>
        {clockTicks(start, totalMs).map(({ at, label }) => (
          <span key={label} style={{ left: percent(at) }}>
            {label}
          </span>
        ))}
        <span>bis {clockTime(new Date(start.getTime() + totalMs))}</span>
      </div>
      {skyline && analyzedCount < stops.length ? (
        <p className="pc-note">
          {analyzedCount} von {stops.length} Titeln sind schon angehört.
        </p>
      ) : null}
    </section>
  );
}
