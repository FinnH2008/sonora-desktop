import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type CSSProperties,
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '../../design-system/components.js';
import { Sheet } from '../../design-system/Sheet.js';
import { getBrowserStorage } from '../../prefs.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import {
  replayStart,
  whenStartIsOver,
} from '../../studio/start/start-curtain.js';
import { isDesktopApp } from '../../utils/app-features.js';
import { NEWS, type NewsRecord, type NewsTrack } from './news.js';
import {
  decideNews,
  isFresh,
  listenForNews,
  loadSeenVersion,
  newestVersion,
  recordsFor,
  rememberVersion,
  tracksOf,
} from './news-model.js';
import { SLEEVE_COLORS, SleeveArt } from './SleeveArt.js';
import { StringsDemo } from './StringsDemo.js';
import './news.css';

/** Erst ankommen, dann erzählen. */
const PAUSE_AFTER_START_MS = 500;
const SWIPE_PX = 60;

type Place = NonNullable<NewsTrack['place']>;

function formatDay(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString('de-DE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/**
 * Zeigt nach einem Update, was neu ist, und auf Wunsch alle Versionen. Ganz
 * Neue sehen den Rundgang, nicht das hier.
 */
export function NewsCenter({
  isAdmin,
  isNewcomer,
  onOpenPlace,
}: {
  isAdmin: boolean;
  isNewcomer: boolean;
  onOpenPlace: (place: Place) => void;
}) {
  const records = useMemo(
    () => recordsFor(NEWS, { isDesktop: isDesktopApp(), isAdmin }),
    [isAdmin],
  );
  const newest = newestVersion(records);
  const [isOpen, setIsOpen] = useState(false);
  const [lastSeen, setLastSeen] = useState<string | null>(null);

  useEffect(() => {
    const storage = getBrowserStorage();
    if (!storage) return undefined;
    const seen = loadSeenVersion(storage);
    const decision = decideNews({ newest, lastSeen: seen, isNewcomer });
    if (decision === 'remember' && newest) rememberVersion(newest, storage);
    if (decision !== 'show') return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isAlive = true;
    void whenStartIsOver().then(() => {
      if (!isAlive) return;
      timer = setTimeout(() => {
        // Wer schon etwas anderes geöffnet hat, sieht sie beim nächsten Mal.
        if (document.querySelector('[aria-modal="true"]')) return;
        setLastSeen(seen);
        setIsOpen(true);
      }, PAUSE_AFTER_START_MS);
    });
    return () => {
      isAlive = false;
      clearTimeout(timer);
    };
  }, [newest, isNewcomer]);

  useEffect(
    () =>
      listenForNews(() => {
        setLastSeen(newest);
        setIsOpen(true);
      }),
    [newest],
  );

  const close = () => {
    setIsOpen(false);
    const storage = getBrowserStorage();
    if (newest && storage) rememberVersion(newest, storage);
  };

  return (
    <NewsSheet
      key={lastSeen}
      isOpen={isOpen}
      records={records}
      lastSeen={lastSeen}
      onClose={close}
      onOpenPlace={(place) => {
        close();
        onOpenPlace(place);
      }}
    />
  );
}

function NewsSheet({
  isOpen,
  records,
  lastSeen,
  onClose,
  onOpenPlace,
}: {
  isOpen: boolean;
  records: NewsRecord[];
  lastSeen: string | null;
  onClose: () => void;
  onOpenPlace: (place: Place) => void;
}) {
  const [{ index, direction }, setPicked] = useState({
    index: 0,
    direction: 1,
  });
  const record = records[index];
  if (!record) return null;
  const pick = (next: number) => {
    if (next === index || !records[next]) return;
    setPicked({ index: next, direction: next > index ? 1 : -1 });
  };
  const freshOf = (item: NewsRecord) =>
    tracksOf(item).filter((track) => isFresh(track, item, records, lastSeen));
  const hasFresh = (item: NewsRecord) => freshOf(item).length > 0;
  const fresh = freshOf(record);
  // Ist die ganze Platte neu, sagt das schon die Überschrift.
  const marked = fresh.length < tracksOf(record).length ? fresh : [];

  return (
    <Sheet
      open={isOpen}
      onClose={onClose}
      title={
        hasFresh(record)
          ? `Neu in Sonora ${record.version}`
          : `Sonora ${record.version}`
      }
      subtitle={formatDay(record.date)}
      footer={
        <Crate
          records={records}
          index={index}
          isMarked={hasFresh}
          onPick={pick}
          onClose={onClose}
        />
      }
    >
      <div
        role="tabpanel"
        aria-label={`Sonora ${record.version}, ${record.title}`}
      >
        <Stage
          record={record}
          direction={direction}
          onStep={(step) => {
            pick(index + step);
          }}
        />
        <motion.h3
          key={record.version}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...SPRING.soft, delay: 0.12 }}
          className="st-display pb-2 pt-1 text-center text-[30px] font-bold leading-tight"
        >
          {record.title}
        </motion.h3>
        <Side
          key={`${record.version}-a`}
          name="A"
          label="Neu"
          tracks={record.sideA}
          offset={0}
          marked={marked}
          onOpenPlace={onOpenPlace}
        />
        <Side
          key={`${record.version}-b`}
          name="B"
          label="Verbessert"
          tracks={record.sideB}
          offset={record.sideA.length}
          marked={marked}
          onOpenPlace={onOpenPlace}
        />
      </div>
    </Sheet>
  );
}

/** Die Hülle, aus der die Platte gleitet. Wischen blättert weiter. */
function Stage({
  record,
  direction,
  onStep,
}: {
  record: NewsRecord;
  direction: number;
  onStep: (step: number) => void;
}) {
  const isCalm = useReducedMotion() ?? false;
  const { paper, label } = SLEEVE_COLORS[record.motif];
  const aside = (side: number) => ({
    x: side * 150,
    rotate: side * 9,
    opacity: 0,
    scale: 0.86,
  });
  return (
    <div
      className="nw-stage"
      aria-hidden="true"
      style={{ '--nw-paper': paper, '--nw-label': label } as CSSProperties}
    >
      <AnimatePresence mode="popLayout" initial custom={direction}>
        <motion.div
          key={record.version}
          className="nw-record"
          custom={direction}
          variants={{
            before: aside,
            here: { x: 0, rotate: 0, opacity: 1, scale: 1 },
            after: (way: number) => aside(-way),
          }}
          initial="before"
          animate="here"
          exit="after"
          transition={SPRING.glide}
          drag={isCalm ? false : 'x'}
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.5}
          onDragEnd={(_, { offset, velocity }) => {
            const way = offset.x + velocity.x * 0.15;
            if (Math.abs(way) > SWIPE_PX) onStep(way < 0 ? 1 : -1);
          }}
        >
          <motion.span
            className="nw-disc"
            initial={{ x: 0 }}
            animate={{ x: '50%' }}
            transition={{ ...SPRING.glide, delay: 0.28 }}
          >
            <span className="nw-disc__turning" />
            <span className="nw-disc__shine" />
          </motion.span>
          <span className="nw-sleeve">
            <SleeveArt motif={record.motif} version={record.version} />
          </span>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function Side({
  name,
  label,
  tracks,
  offset,
  marked,
  onOpenPlace,
}: {
  name: 'A' | 'B';
  label: string;
  tracks: readonly NewsTrack[];
  /** Titel davor, damit die Staffelung über beide Seiten läuft. */
  offset: number;
  marked: readonly NewsTrack[];
  onOpenPlace: (place: Place) => void;
}) {
  if (tracks.length === 0) return null;
  return (
    <section className="pt-4">
      <h4 className="flex items-baseline justify-between border-b border-[var(--st-hairline)] pb-2 text-[14px] text-[var(--st-text-2)]">
        <span className="font-semibold text-[var(--st-text)]">{label}</span>
        Seite {name}
      </h4>
      <ol>
        {tracks.map((track, index) => (
          <motion.li
            key={track.title}
            className="nw-track"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              ...SPRING.soft,
              delay: 0.18 + staggerDelay(offset + index, 0.055),
            }}
          >
            <span className="nw-track__number st-display st-tabular">
              {name}
              {index + 1}
            </span>
            <div className="min-w-0">
              <p className="text-[16.5px] font-semibold leading-snug">
                {track.title}
                {marked.includes(track) ? (
                  <span className="nw-new">Neu</span>
                ) : null}
              </p>
              <p className="mt-1 text-[15px] leading-relaxed text-[var(--st-text-2)]">
                {track.text}
              </p>
              <TrackExtra track={track} onOpenPlace={onOpenPlace} />
            </div>
          </motion.li>
        ))}
      </ol>
    </section>
  );
}

/** Neues zeigt sich am besten selbst. */
function TrackExtra({
  track: { demo, place, title },
  onOpenPlace,
}: {
  track: NewsTrack;
  onOpenPlace: (place: Place) => void;
}) {
  if (demo === 'strings') return <StringsDemo />;
  if (demo === 'start') {
    return (
      <button
        type="button"
        className="nw-try st-focus"
        onClick={() => {
          void replayStart();
        }}
      >
        Noch einmal abspielen
      </button>
    );
  }
  if (!place) return null;
  return (
    <button
      type="button"
      className="nw-try st-focus"
      aria-label={`Ansehen: ${title}`}
      onClick={() => {
        onOpenPlace(place);
      }}
    >
      Ansehen
    </button>
  );
}

/** Die Plattenkiste mit allen Versionen; die gewählte ragt heraus. */
function Crate({
  records,
  index,
  isMarked,
  onPick,
  onClose,
}: {
  records: NewsRecord[];
  index: number;
  isMarked: (record: NewsRecord) => boolean;
  onPick: (index: number) => void;
  onClose: () => void;
}) {
  const rowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const row = rowRef.current;
    const slot = row?.children[index];
    if (!row || !(slot instanceof HTMLElement)) return;
    row.scrollTo({
      left: slot.offsetLeft - (row.clientWidth - slot.offsetWidth) / 2,
      behavior: 'smooth',
    });
  }, [index]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const next = records[index + (step ?? 0)];
    if (!step || !next) return;
    event.preventDefault();
    onPick(index + step);
    const slot = rowRef.current?.children[index + step];
    if (slot instanceof HTMLElement) slot.focus({ preventScroll: true });
  };

  return (
    <div className="nw-crate">
      <div
        ref={rowRef}
        role="tablist"
        aria-label="Alle Versionen"
        className="nw-crate__row"
        onKeyDown={onKeyDown}
      >
        {records.map((record, place) => (
          <button
            key={record.version}
            type="button"
            role="tab"
            aria-selected={place === index}
            aria-label={`Sonora ${record.version}, ${record.title}${isMarked(record) ? ', neu' : ''}`}
            tabIndex={place === index ? 0 : -1}
            className="nw-slot"
            onClick={() => {
              onPick(place);
            }}
          >
            <SleeveArt motif={record.motif} version={record.version} />
            {isMarked(record) ? <span className="nw-slot__mark" /> : null}
          </button>
        ))}
      </div>
      <div className="nw-crate__front">
        <Button fullWidth onClick={onClose}>
          Alles klar
        </Button>
      </div>
    </div>
  );
}
