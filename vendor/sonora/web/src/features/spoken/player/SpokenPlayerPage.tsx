import {
  motion,
  type PanInfo,
  useDragControls,
  useReducedMotion,
} from 'motion/react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { usePlayer } from '../../../player/PlayerContext.js';
import {
  ChevronDownIcon,
  PauseIcon,
  PlayIcon,
  VolumeIcon,
} from '../../../studio/icons.js';
import { SPRING } from '../../../studio/motion.js';
import { triggerHapticFeedback } from '../../../utils/gestures.js';
import { clock, friendlyDate, rateLabel, roughDuration } from '../format.js';
import { Lamp, Motes } from '../Lamp.js';
import { OpenBook } from '../OpenBook.js';
import {
  ChaptersIcon,
  ChapterStepIcon,
  MetronomeIcon,
  MoonIcon,
  SkipIcon,
} from '../room-icons.js';
import { goTo } from '../route.js';
import { SpokenCover } from '../SpokenCover.js';
import { spokenPlayer } from './instance.js';
import {
  ChaptersSheet,
  type PlayerSheet,
  RateSheet,
  SleepSheet,
} from './PlayerSheets.js';
import { itemLabels } from './MiniStrip.js';
import {
  itemChapters,
  SKIP_SEC,
  type SpokenItem,
  type SpokenState,
} from './spoken-player.js';
import { lampLight } from './timeline.js';
import {
  useNow,
  useSpoken,
  useSpokenChapterIndex,
  useSpokenSecond,
} from './useSpoken.js';

export function SpokenPlayerPage({ onClose }: { onClose: () => void }) {
  const state = useSpoken();
  return state.item ? (
    <Stage state={state} item={state.item} onClose={onClose} />
  ) : null;
}

function Stage({
  state,
  item,
  onClose,
}: {
  state: SpokenState;
  item: SpokenItem;
  onClose: () => void;
}) {
  const player = spokenPlayer();
  const { isPlaying, isWaiting, rate, durationSec, error, sleep } = state;
  const [sheet, setSheet] = useState<PlayerSheet | null>(null);
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  const second = useSpokenSecond();
  const chapterIndex = useSpokenChapterIndex();
  const isCalm = useReducedMotion() ?? false;
  const dragControls = useDragControls();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const now = useNow(sleep?.kind === 'time', 5000);
  const light = lampLight(sleep, now);
  const { title, byline, cover } = itemLabels(item, 512);

  const chapters = itemChapters(item);
  const chapter = chapters.length > 1 ? chapters[chapterIndex] : undefined;
  const from = chapter?.startSec ?? 0;
  const to =
    (chapter ? chapters[chapterIndex + 1]?.startSec : undefined) ?? durationSec;
  const length = Math.max(1, to - from);
  const shown = Math.min(length, Math.max(0, (scrubSec ?? second) - from));
  const totalLeft = Math.max(0, durationSec - (scrubSec ?? second));

  const lastChapter = useRef(chapterIndex);
  const isForward = chapterIndex >= lastChapter.current;
  useEffect(() => {
    lastChapter.current = chapterIndex;
  }, [chapterIndex]);

  useEffect(() => {
    panelRef.current?.focus({ preventScroll: true });
  }, []);

  const step = (index: number) => {
    const target = chapters[index];
    if (!target) return;
    triggerHapticFeedback(10);
    player.seek(target.startSec);
  };
  const previousChapter = () => {
    // Wie gewohnt: erst an den Anfang des Kapitels, dann eins weiter zurück.
    step(second - from > 5 ? chapterIndex : Math.max(0, chapterIndex - 1));
  };
  const commit = () => {
    if (scrubSec === null) return;
    player.seek(scrubSec);
    setScrubSec(null);
  };
  const handleDragEnd = (_: unknown, info: PanInfo) => {
    if (info.offset.y > 120 || info.velocity.y > 650) onClose();
  };

  return (
    <motion.section
      ref={panelRef}
      tabIndex={-1}
      aria-label={`${title}, Wiedergabe`}
      className="kk-player"
      initial={isCalm ? { opacity: 0 } : { y: '100%' }}
      animate={isCalm ? { opacity: 1 } : { y: 0 }}
      exit={isCalm ? { opacity: 0 } : { y: '100%' }}
      transition={SPRING.glide}
      drag={isCalm ? false : 'y'}
      dragListener={false}
      dragControls={dragControls}
      dragConstraints={{ top: 0, bottom: 0 }}
      dragElastic={{ top: 0, bottom: 0.7 }}
      onDragEnd={handleDragEnd}
      style={{ ['--kk-light' as string]: light }}
    >
      <div aria-hidden="true" className="kk-player__light" />
      <Motes />
      <header
        className="kk-player__head"
        onPointerDown={(event) => {
          if (!(event.target as HTMLElement).closest('button')) {
            dragControls.start(event);
          }
        }}
      >
        <button
          type="button"
          aria-label="Player schließen"
          className="kk-round st-focus"
          onClick={onClose}
        >
          <ChevronDownIcon size={24} />
        </button>
        <Lamp
          light={light}
          label={
            sleep ? 'Licht aus: Timer läuft' : 'An der Kette ziehen: Licht aus'
          }
          onPull={() => {
            setSheet('sleep');
          }}
        />
        <Volume />
      </header>

      <div className="kk-player__book">
        <OpenBook
          title={title}
          isMagazine={item.kind === 'episode'}
          share={durationSec > 0 ? second / durationSec : 0}
          leafKey={String(chapterIndex)}
          isForward={isForward}
          left={
            <SpokenCover
              src={cover}
              title={title}
              author={byline}
              isSquare={item.kind === 'episode'}
              isEager
            />
          }
        >
          <p className="kk-page__kicker">
            {chapter
              ? `Kapitel ${String(chapterIndex + 1)} von ${String(chapters.length)}`
              : item.kind === 'episode'
                ? friendlyDate(item.episode.publishedAt)
                : byline}
          </p>
          <p className="kk-page__title">{chapter?.title ?? title}</p>
          <p className="kk-page__folio st-tabular">
            {durationSec > 0
              ? `${String(Math.round((second / durationSec) * 100))} %`
              : ''}
          </p>
        </OpenBook>
      </div>

      <div className="kk-player__desk">
        <button
          type="button"
          className="kk-player__title st-focus"
          onClick={() => {
            goTo(
              item.kind === 'book'
                ? { page: 'book', id: item.book.id }
                : { page: 'podcast', id: item.episode.podcastId },
              { isReplacing: true },
            );
          }}
        >
          <span className="kk-serif">{title}</span>
          <span>{byline}</span>
        </button>

        <div>
          <input
            type="range"
            aria-label={chapter ? 'Stelle im Kapitel' : 'Stelle'}
            aria-valuetext={`${clock(shown)} von ${clock(length)}`}
            min={0}
            max={length}
            step={1}
            value={shown}
            onChange={(event) => {
              setScrubSec(from + Number(event.target.value));
            }}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
            className="sn-slider kk-seek"
            style={
              {
                '--sn-slider-pct': `${((shown / length) * 100).toFixed(2)}%`,
              } as CSSProperties
            }
          />
          <div className="kk-player__times st-tabular">
            <span>{clock(shown)}</span>
            <span>
              {totalLeft > 0
                ? `insgesamt noch ${roughDuration(totalLeft)}`
                : ''}
            </span>
            <span>-{clock(length - shown)}</span>
          </div>
        </div>

        {error ? (
          <p role="alert" className="text-center text-[15px]">
            {error}
          </p>
        ) : null}

        <div className="kk-player__keys">
          <Key
            label="Voriges Kapitel"
            isDisabled={!chapter}
            onClick={previousChapter}
          >
            <ChapterStepIcon isForward={false} size={26} />
          </Key>
          <Key
            label="30 Sekunden zurück"
            onClick={() => {
              player.skip(-SKIP_SEC);
            }}
          >
            <SkipIcon isForward={false} size={40} />
          </Key>
          <motion.button
            type="button"
            aria-label={isPlaying ? 'Anhalten' : 'Weiterhören'}
            aria-busy={isWaiting}
            whileTap={{ scale: 0.9 }}
            transition={SPRING.bouncy}
            className="kk-play st-focus"
            onClick={() => {
              triggerHapticFeedback(12);
              player.toggle();
            }}
          >
            {isPlaying ? <PauseIcon size={32} /> : <PlayIcon size={32} />}
            {isWaiting ? <span aria-hidden="true" className="kk-spin" /> : null}
          </motion.button>
          <Key
            label="30 Sekunden vor"
            onClick={() => {
              player.skip(SKIP_SEC);
            }}
          >
            <SkipIcon isForward size={40} />
          </Key>
          <Key
            label="Nächstes Kapitel"
            isDisabled={!chapters[chapterIndex + 1]}
            onClick={() => {
              step(chapterIndex + 1);
            }}
          >
            <ChapterStepIcon isForward size={26} />
          </Key>
        </div>

        <div className="kk-player__tools">
          <Tool
            icon={<MetronomeIcon />}
            label={rateLabel(rate)}
            hint="Tempo"
            onClick={() => {
              setSheet('rate');
            }}
          />
          <Tool
            icon={<MoonIcon />}
            label={
              sleep?.kind === 'time'
                ? `${String(Math.max(1, Math.ceil((sleep.until - now) / 60_000)))} Min.`
                : sleep
                  ? 'Kapitelende'
                  : 'Licht aus'
            }
            hint="Schlaf-Timer"
            onClick={() => {
              setSheet('sleep');
            }}
          />
          {chapters.length > 1 ? (
            <Tool
              icon={<ChaptersIcon />}
              label="Kapitel"
              hint={`${String(chapters.length)} Kapitel`}
              onClick={() => {
                setSheet('chapters');
              }}
            />
          ) : null}
        </div>
      </div>

      <RateSheet
        open={sheet === 'rate'}
        onClose={() => {
          setSheet(null);
        }}
      />
      <SleepSheet
        open={sheet === 'sleep'}
        onClose={() => {
          setSheet(null);
        }}
      />
      <ChaptersSheet
        open={sheet === 'chapters'}
        onClose={() => {
          setSheet(null);
        }}
      />
    </motion.section>
  );
}

function Key({
  label,
  isDisabled = false,
  onClick,
  children,
}: {
  label: string;
  isDisabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      disabled={isDisabled}
      whileTap={{ scale: 0.84 }}
      transition={SPRING.bouncy}
      className="kk-key st-focus"
      onClick={onClick}
    >
      {children}
    </motion.button>
  );
}

function Tool({
  icon,
  label,
  hint,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={`${hint}: ${label}`}
      className="kk-tool st-focus"
      onClick={onClick}
    >
      {icon}
      <span className="st-tabular">{label}</span>
    </button>
  );
}

/** Nur am Rechner; Handys haben Tasten dafür. */
function Volume() {
  const { volumePercent, isMuted, setVolumePercent } = usePlayer();
  const shown = isMuted ? 0 : volumePercent;
  return (
    <label className="kk-volume">
      <VolumeIcon size={18} level={shown} />
      <input
        type="range"
        aria-label="Lautstärke"
        min={0}
        max={100}
        value={shown}
        onChange={(event) => {
          setVolumePercent(Number(event.target.value));
        }}
        className="sn-slider st-slider"
        style={{ '--sn-slider-pct': `${String(shown)}%` } as CSSProperties}
      />
    </label>
  );
}
