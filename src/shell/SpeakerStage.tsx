import { AnimatePresence, motion, useSpring, useTransform } from 'motion/react';
import { type SubmitEvent, useEffect, useRef, useState } from 'react';
import { SpeakerBody } from '../../vendor/sonora/web/src/features/remote/SpeakerBody.js';
import { SPEAKER_STYLES } from '../../vendor/sonora/web/src/features/remote/speaker-styles.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import { useCoverPalette } from '../../vendor/sonora/web/src/studio/CatalogParts.js';
import type { DesktopState, SpeakerView } from '../shared/state.js';
import { useShelf } from './useShelf.js';
import { soundLevel } from './useSpeakerSound.js';

const SEARCH_AGAIN_MS = 12_000;

type Act = (route: string, body?: Record<string, unknown>) => void;

/** Der eigene Rechner; auf seinem Bildschirm steht das Cover. */
function Laptop({ cover, isOn }: { cover: string | null; isOn: boolean }) {
  return (
    <svg viewBox="0 0 240 220" aria-hidden="true" className="spk w-full">
      <defs>
        <linearGradient id="lp-lid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#55565c" />
          <stop offset="1" stopColor="#1b1b1f" />
        </linearGradient>
        <linearGradient id="lp-base" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c9c9ce" />
          <stop offset="1" stopColor="#5e5f66" />
        </linearGradient>
        <clipPath id="lp-screen">
          <rect x="44" y="74" width="152" height="112" rx="4" />
        </clipPath>
      </defs>
      <rect
        x="36"
        y="66"
        width="168"
        height="130"
        rx="11"
        fill="url(#lp-lid)"
      />
      <g clipPath="url(#lp-screen)">
        <rect x="44" y="74" width="152" height="112" fill="#08080a" />
        {cover ? (
          <image
            href={cover}
            x="44"
            y="54"
            width="152"
            height="152"
            preserveAspectRatio="xMidYMid slice"
            className="ap-screen"
            opacity={isOn ? 1 : 0.22}
          />
        ) : null}
      </g>
      <path
        d="M14 196 H226 L218 208 Q216 211 211 211 H29 Q24 211 22 208Z"
        fill="url(#lp-base)"
      />
      <rect x="98" y="196" width="44" height="4" rx="2" fill="#77787f" />
    </svg>
  );
}

/** Drei Bögen, die mit der wirklichen Lautstärke atmen. */
function Waves() {
  const level = useSpring(soundLevel, { stiffness: 420, damping: 30 });
  const near = useTransform(level, [0, 1], [0.86, 1.04]);
  const middle = useTransform(level, [0, 1], [0.82, 1.2]);
  const far = useTransform(level, [0, 1], [0.78, 1.42]);
  const opacity = useTransform(level, [0, 0.08, 1], [0, 0.5, 0.95]);
  return (
    <span className="ap-waves" aria-hidden="true">
      {[near, middle, far].map((scale, index) => (
        <motion.span
          key={index}
          style={{ scale, opacity, borderWidth: 3 - index }}
        />
      ))}
    </span>
  );
}

function describe({ status, problem }: SpeakerView): string {
  if (problem) return problem;
  if (status === 'connecting') return 'Verbindet sich …';
  return status === 'playing' ? 'Spielt mit' : 'Bereit';
}

function PasswordForm({ speaker, act }: { speaker: SpeakerView; act: Act }) {
  const [password, setPassword] = useState('');
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (password) act('speakers/on', { id: speaker.id, password });
  };
  return (
    <motion.form
      className="flex w-full gap-1.5"
      onSubmit={submit}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={SPRING.soft}
    >
      <input
        type="password"
        autoFocus
        aria-label={`Passwort für ${speaker.name}`}
        placeholder="Passwort"
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
        }}
        className="h-10 min-w-0 flex-1 rounded-full bg-[var(--st-fill)] px-4 text-[14px] outline-none placeholder:text-[var(--st-text-2)] focus:ring-2 focus:ring-[var(--st-accent)]"
      />
      <button
        type="submit"
        disabled={!password}
        className="h-10 rounded-full bg-[var(--st-text)] px-4 text-[14px] font-semibold text-[var(--st-bg)] disabled:opacity-35"
      >
        OK
      </button>
    </motion.form>
  );
}

function Volume({ speaker, act }: { speaker: SpeakerView; act: Act }) {
  const [draft, setDraft] = useState<number | null>(null);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = Math.round((draft ?? speaker.volume) * 100);
  return (
    <motion.label
      className="ap-volume"
      initial={{ opacity: 0, scaleX: 0.4 }}
      animate={{ opacity: 1, scaleX: 1 }}
      transition={SPRING.bouncy}
      style={{ ['--ap-volume' as string]: `${String(shown)}%` }}
    >
      <span className="st-tabular">{shown}</span>
      <input
        type="range"
        aria-label={`Lautstärke von ${speaker.name}`}
        aria-valuetext={`${String(shown)} Prozent`}
        min={0}
        max={100}
        value={shown}
        onChange={(event) => {
          const volume = Number(event.target.value) / 100;
          setDraft(volume);
          act('speakers/volume', { id: speaker.id, volume });
          if (settle.current) clearTimeout(settle.current);
          settle.current = setTimeout(() => {
            setDraft(null);
          }, 600);
        }}
      />
    </motion.label>
  );
}

function Place({
  index,
  light,
  isOn,
  isBusy,
  label,
  note,
  isProblem,
  onToggle,
  drawing,
  children,
}: {
  index: number;
  light: string;
  isOn: boolean;
  isBusy: boolean;
  label: string;
  note: string;
  isProblem: boolean;
  onToggle: () => void;
  drawing: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <motion.li
      layout
      className="ap-place"
      data-on={isOn}
      style={{ ['--ap-light' as string]: light }}
      initial={{ opacity: 0, y: -160, rotate: index % 2 ? 7 : -7 }}
      animate={{ opacity: 1, y: 0, rotate: 0 }}
      exit={{ opacity: 0, scale: 0.7 }}
      transition={{ ...SPRING.bouncy, delay: index * 0.07 }}
    >
      <motion.button
        type="button"
        aria-pressed={isOn}
        aria-label={label}
        className="ap-body"
        onClick={onToggle}
        whileHover={{ y: -8 }}
        whileTap={{ scale: 0.94, y: 0 }}
        animate={
          isBusy
            ? { rotate: [0, -1.6, 1.6, 0], y: 0 }
            : { rotate: 0, y: isOn ? [0, -22, 0] : 0 }
        }
        transition={
          isBusy
            ? { duration: 0.42, repeat: Infinity }
            : { duration: 0.5, ease: [0.3, 0, 0.3, 1] }
        }
      >
        {isOn ? <Waves /> : null}
        {drawing}
        <span className="ap-shadow" />
      </motion.button>
      <div className="ap-reflection" aria-hidden="true">
        {drawing}
      </div>
      <div className="relative grid w-full justify-items-center gap-1 text-center">
        <h3 className="max-w-full truncate text-[17px] font-semibold">
          {label}
        </h3>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.p
            key={note}
            role={isProblem ? 'alert' : undefined}
            className={`text-[13.5px] leading-snug ${isProblem ? 'text-[var(--sn-danger)]' : 'text-[var(--st-text-2)]'}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={SPRING.soft}
          >
            {note}
          </motion.p>
        </AnimatePresence>
        <div className="ap-controls">{children}</div>
      </div>
    </motion.li>
  );
}

/** Zeigt, dass auf dieser Seite noch Lautsprecher stehen. */
function ShelfButton({
  side,
  isShown,
  onClick,
}: {
  side: 'left' | 'right';
  isShown: boolean;
  onClick: () => void;
}) {
  const away = side === 'left' ? -24 : 24;
  return (
    <AnimatePresence>
      {isShown ? (
        <motion.button
          type="button"
          aria-label={
            side === 'left'
              ? 'Lautsprecher weiter links'
              : 'Lautsprecher weiter rechts'
          }
          className="ap-more"
          data-side={side}
          onClick={onClick}
          initial={{ opacity: 0, x: away }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: away }}
          whileTap={{ scale: 0.86 }}
          transition={SPRING.bouncy}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path
              d={
                side === 'left'
                  ? 'M12.5 4L6.5 10L12.5 16'
                  : 'M7.5 4L13.5 10L7.5 16'
              }
            />
          </svg>
        </motion.button>
      ) : null}
    </AnimatePresence>
  );
}

/** Alle Lautsprecher im Raum: antippen, und die Musik zieht um. */
export function SpeakerStage({
  state,
  onAction,
}: {
  state: DesktopState;
  onAction: Act;
}) {
  const { speakers, player } = state;
  const roomRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLUListElement | null>(null);
  const shelf = useShelf(roomRef, rowRef, speakers.found.length);
  const level = useSpring(soundLevel, { stiffness: 500, damping: 26 });
  const palette = useCoverPalette(player.cover, player.title ?? 'Raum');
  const cone = useTransform(level, [0, 1], [1, 1.16]);
  const bar = useTransform(level, [0, 1], [0.12, 1]);
  const glow = useTransform(level, [0, 1], [0.35, 1]);
  const names = speakers.found
    .filter(({ status }) => status === 'playing')
    .map(({ name }) => name);

  useEffect(() => {
    onAction('speakers/search');
    const timer = setInterval(() => {
      onAction('speakers/search');
    }, SEARCH_AGAIN_MS);
    return () => {
      clearInterval(timer);
    };
  }, [onAction]);

  const headline =
    names.length === 0
      ? 'Lautsprecher wählen'
      : names.length === 1
        ? `Spielt über ${names[0] ?? ''}`
        : `Spielt in ${String(names.length)} Räumen`;

  return (
    <motion.div
      ref={roomRef}
      className="ap-room"
      style={{
        ['--ap-cone' as string]: cone,
        ['--ap-bar' as string]: bar,
        ['--ap-glow' as string]: glow,
      }}
    >
      <motion.div
        aria-hidden="true"
        className="ap-wall"
        animate={{
          background: `radial-gradient(70% 90% at 50% 100%, ${palette.mesh1Hex}, transparent)`,
        }}
        transition={{ duration: 0.9 }}
      />
      <div className="ap-floor" aria-hidden="true">
        {speakers.searching ? <span className="ap-sweep" /> : null}
      </div>
      <header className="relative px-6 pt-4 text-center md:px-12">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.h2
            key={headline}
            className="st-display text-[clamp(28px,4vw,52px)] font-semibold leading-[1.05]"
            initial={{ opacity: 0, y: 24, filter: 'blur(8px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -24, filter: 'blur(8px)' }}
            transition={SPRING.soft}
          >
            {headline}
          </motion.h2>
        </AnimatePresence>
        <p className="mt-2 truncate text-[16px] text-[var(--st-text-2)]">
          {player.title
            ? [player.title, player.artist].filter(Boolean).join(', ')
            : 'Tippe auf einen Lautsprecher, auch auf mehrere.'}
        </p>
      </header>

      <div className="ap-shelf">
        <motion.ul
          ref={rowRef}
          layoutScroll
          className="ap-row"
          data-left={shelf.ends.left}
          data-right={shelf.ends.right}
        >
          <Place
            index={0}
            light="var(--st-accent)"
            isOn={!speakers.active}
            isBusy={false}
            label="Dieser Rechner"
            note={speakers.active ? 'Währenddessen stumm' : 'Spielt hier'}
            isProblem={false}
            onToggle={() => {
              if (speakers.active) onAction('speakers/off');
            }}
            drawing={<Laptop cover={player.cover} isOn={!speakers.active} />}
          />
          <AnimatePresence>
            {speakers.found.map((speaker, index) => {
              const isOn = speaker.status === 'playing';
              const isBusy = speaker.status === 'connecting';
              return (
                <Place
                  key={speaker.id}
                  index={index + 1}
                  light={SPEAKER_STYLES[speaker.look].light}
                  isOn={isOn}
                  isBusy={isBusy}
                  label={speaker.name}
                  note={
                    speaker.asksPassword && !speaker.problem
                      ? 'Will ein Passwort'
                      : describe(speaker)
                  }
                  isProblem={speaker.problem !== null}
                  onToggle={() => {
                    onAction(isOn || isBusy ? 'speakers/off' : 'speakers/on', {
                      id: speaker.id,
                    });
                  }}
                  drawing={
                    <SpeakerBody
                      profile={speaker.look}
                      isPlaying={isOn}
                      volume={speaker.volume * 100}
                      coverSrc={player.cover}
                      className="w-full"
                    />
                  }
                >
                  {speaker.asksPassword ? (
                    <PasswordForm speaker={speaker} act={onAction} />
                  ) : isOn ? (
                    <Volume speaker={speaker} act={onAction} />
                  ) : null}
                </Place>
              );
            })}
          </AnimatePresence>
        </motion.ul>
        <ShelfButton
          side="left"
          isShown={shelf.ends.left}
          onClick={() => {
            shelf.step(-1);
          }}
        />
        <ShelfButton
          side="right"
          isShown={shelf.ends.right}
          onClick={() => {
            shelf.step(1);
          }}
        />
      </div>

      <p
        role="status"
        className="relative px-6 pb-6 text-center text-[14px] text-[var(--st-text-2)]"
      >
        {speakers.found.length > 0
          ? speakers.active
            ? 'Lautsprecher starten mit etwa zwei Sekunden Verzögerung.'
            : ''
          : speakers.searching
            ? 'Lautsprecher werden gesucht …'
            : 'Kein AirPlay-Lautsprecher gefunden. Prüfe, ob er eingeschaltet und im selben Netz ist.'}
      </p>
    </motion.div>
  );
}
