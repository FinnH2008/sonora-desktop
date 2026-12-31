import {
  AnimatePresence,
  motion,
  useAnimate,
  useReducedMotion,
  useSpring,
} from 'motion/react';
import {
  type CSSProperties,
  type PointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ConfirmDialog,
  SegmentedControl,
  Switch,
} from '../../../vendor/sonora/web/src/design-system/components.js';
import { BackIcon } from '../../../vendor/sonora/web/src/studio/icons.js';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import {
  type BurnerState,
  type BurnJob,
  discCapacity,
  type DiscPlan,
  type DiscTrack,
  SLEEVE_STYLES,
  splitTracks,
  USUAL_SECTORS,
} from '../../shared/disc.js';
import { BurnProgress } from './BurnProgress.js';
import { Case } from './Case.js';
import {
  DATA_END,
  DATA_START,
  layOutRings,
  radiusAt,
  ringAt,
} from './disc-geometry.js';
import { type DiscLook, DiscSurface, REACH } from './DiscSurface.js';
import { DriveIcon } from './DriveIcon.js';
import { RoundButton } from './RoundButton.js';
import { formatLength, STYLE_NAMES } from './sleeve-model.js';
import { SleeveFront, SleeveLabel } from './Sleeve.js';
import { TrackRows } from './TrackRows.js';
import { type DiscArt, useDiscArt } from './useDiscArt.js';
import { describeDrive, describeFill, pickDrive, VERIFY_KEY } from './words.js';

const CASE_WIDTH = 142;
/** Rand um die Hülle, damit sie neben der Scheibe nicht riesig wirkt. */
const CASE_ROOM = 22;
/** So groß ist die Scheibe, sobald sie in der Hülle liegt. */
const FIT = (2 * REACH) / (CASE_WIDTH + CASE_ROOM);

/** Wie die Scheibe gerade aussieht. */
function lookAt(
  job: BurnJob | null,
  rings: DiscLook['rings'],
  share: number,
  hovered: number,
): DiscLook {
  const base = { rings, hovered, burnt: 0, laser: null, isSpinning: false };
  if (!job) return { ...base, plan: 0.62, reveal: DATA_END };
  const at = radiusAt(job.progress * share);
  switch (job.phase) {
    case 'loading':
      return { ...base, plan: 0.62, reveal: at };
    case 'checking':
      return {
        ...base,
        plan: 0,
        burnt: DATA_END,
        reveal: DATA_END,
        isSpinning: true,
      };
    case 'erasing':
      return {
        ...base,
        plan: 0.12,
        reveal: DATA_END,
        laser: radiusAt(job.progress),
        isSpinning: true,
      };
    case 'starting':
      return {
        ...base,
        plan: 0.2,
        reveal: DATA_END,
        laser: DATA_START,
        isSpinning: true,
      };
    case 'burning':
      return {
        ...base,
        plan: 0.2,
        reveal: DATA_END,
        burnt: at,
        laser: at,
        isSpinning: true,
      };
    case 'closing':
      return {
        ...base,
        plan: 0.2,
        reveal: DATA_END,
        burnt: radiusAt(share),
        laser: radiusAt(share),
        isSpinning: true,
      };
    case 'waiting':
    case 'done':
      return {
        ...base,
        plan: 0.2,
        reveal: DATA_END,
        burnt: radiusAt(share),
      };
    case 'failed':
      return { ...base, plan: 0.12, reveal: DATA_END };
  }
}

/** Zum Schluss: Die Scheibe dreht sich um, legt sich in die Hülle, zu, weg. */
function useFinale(isDone: boolean, onEnd: () => void) {
  const [scope, animate] = useAnimate<HTMLDivElement>();
  const [hasLanded, setLanded] = useState(false);
  const endRef = useRef(onEnd);
  endRef.current = onEnd;
  const isStill = useReducedMotion() ?? false;
  useEffect(() => {
    if (!isDone) {
      setLanded(false);
      return;
    }
    let isGone = false;
    const play = async () => {
      if (isStill) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        return;
      }
      const out = [0.3, 0, 0.1, 1] as const;
      await animate(
        '.bt-flip',
        { rotateY: 180 },
        { duration: 1.25, ease: out },
      );
      if (isGone) return;
      void animate(
        '.bt-case',
        { opacity: [0, 1], y: [70, 0] },
        { duration: 0.7, ease: out },
      );
      await animate(
        '.bt-flip',
        { scale: [1, 1.07, FIT] },
        { duration: 0.95, times: [0, 0.35, 1], ease: 'easeInOut' },
      );
      if (isGone) return;
      setLanded(true);
      await animate('.bt-flip', { opacity: 0 }, { duration: 0.12 });
      await animate(
        '.bt-case',
        { '--lid': [1, 0] },
        { duration: 0.95, ease: [0.5, 0, 0.2, 1] },
      );
      await animate(
        '.bt-case',
        { rotateY: [0, 16], rotateX: [0, 5] },
        { duration: 0.7, ease: out },
      );
      await animate(
        '.bt-case',
        { rotateY: 90, rotateX: 0, x: '70vw' },
        { duration: 0.75, delay: 0.55, ease: [0.6, 0, 0.8, 0.4] },
      );
    };
    void play().then(() => {
      if (!isGone) endRef.current();
    });
    return () => {
      isGone = true;
    };
  }, [animate, isDone, isStill, setLanded]);
  return { scope, hasLanded };
}

function StylePicker({
  plan,
  art,
  onChange,
}: {
  plan: DiscPlan;
  art: DiscArt;
  onChange: (plan: DiscPlan) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Stil der Hülle" className="bt-styles">
      {SLEEVE_STYLES.map((style) => (
        <motion.button
          key={style}
          type="button"
          role="radio"
          aria-checked={plan.style === style}
          aria-label={STYLE_NAMES[style]}
          title={STYLE_NAMES[style]}
          whileHover={{ y: -4 }}
          whileTap={{ scale: 0.94 }}
          transition={SPRING.snappy}
          className="bt-style"
          onClick={() => {
            onChange({ ...plan, style });
          }}
        >
          <SleeveFront plan={{ ...plan, style }} art={art} />
          {plan.style === style ? (
            <motion.span
              layoutId="bt-style"
              className="bt-chosen"
              transition={SPRING.snappy}
            />
          ) : null}
        </motion.button>
      ))}
    </div>
  );
}

/** Der Brenntisch: links die Scheibe, rechts, was darauf kommt. */
export function BurnTable({
  plan,
  burner,
  onChange,
  onAdd,
  onBack,
  onSave,
  onBurn,
  onEject,
  onCancel,
  onDismiss,
  onFinish,
  onLeave,
}: {
  plan: DiscPlan;
  burner: BurnerState;
  onChange: (plan: DiscPlan) => void;
  onAdd: () => void;
  onBack: () => void;
  onSave: () => void;
  onBurn: (mayErase: boolean) => void;
  onEject: () => void;
  onCancel: () => void;
  onDismiss: () => void;
  onFinish: () => void;
  onLeave: () => void;
}) {
  const { job } = burner;
  const art = useDiscArt(plan);
  const drive = pickDrive(burner);
  const sectors = drive?.sectors ?? 0;
  const capacity = discCapacity(plan.format, sectors || USUAL_SECTORS);
  const { parts, tooLong } = useMemo(
    () => splitTracks(plan.tracks, plan.format, sectors || USUAL_SECTORS),
    [plan.format, plan.tracks, sectors],
  );
  const [chosenPart, setPart] = useState(0);
  const shownPart = Math.min(
    job ? job.part : chosenPart,
    Math.max(0, parts.length - 1),
  );
  const tracks = useMemo(() => parts[shownPart] ?? [], [parts, shownPart]);
  const rings = useMemo(
    () => layOutRings(tracks, plan.format, capacity, art.colorOf),
    [art.colorOf, capacity, plan.format, tracks],
  );
  const fill = describeFill(tracks, plan.format, capacity);
  const [hotId, setHotId] = useState<string | null>(null);
  const [isAsking, setAsking] = useState(false);
  const [isFlipped, setFlipped] = useState(false);
  const [isVerifying, setVerifying] = useState(
    () => localStorage.getItem(VERIFY_KEY) !== 'off',
  );
  const hot = tracks.findIndex(({ id }) => id === hotId);
  const { scope, hasLanded } = useFinale(job?.phase === 'done', onFinish);
  const look = useMemo(
    () => lookAt(job, rings, fill.share, job ? -1 : hot),
    [fill.share, hot, job, rings],
  );
  // Welcher Titel liegt gerade unter dem Laser?
  const writing =
    job?.phase === 'loading'
      ? Math.min(tracks.length - 1, Math.floor(job.progress * tracks.length))
      : look.laser === null
        ? -1
        : ringAt(rings, look.laser + 0.001);
  const current = tracks[writing] ?? null;

  const [size, setSize] = useState(420);
  useEffect(() => {
    const zone = scope.current;
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = zone;
      setSize(
        Math.round(Math.min(width * 0.84, height - (height < 460 ? 84 : 170))),
      );
    });
    observer.observe(zone);
    return () => {
      observer.disconnect();
    };
  }, [scope]);

  const tipX = useSpring(0, { stiffness: 600, damping: 40 });
  const tipY = useSpring(0, { stiffness: 600, damping: 40 });
  const tiltX = useSpring(0, { stiffness: 90, damping: 16 });
  const tiltY = useSpring(0, { stiffness: 90, damping: 16 });
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    tipX.set(x);
    tipY.set(y);
    tiltX.set((0.5 - y / box.height) * 9);
    tiltY.set((x / box.width - 0.5) * 9);
  };
  const words = describeDrive(burner, drive);
  const canBurn =
    parts.length > 0 &&
    tooLong.length === 0 &&
    (drive?.disc === 'blank' || drive?.disc === 'rewritable');
  const hotTrack = job ? undefined : tracks[hot];

  return (
    <div className="bt-table" data-theme={job ? 'dark' : undefined}>
      <div
        ref={scope}
        className="bt-zone"
        onPointerMove={follow}
        onPointerLeave={() => {
          tiltX.set(0);
          tiltY.set(0);
        }}
      >
        <motion.span
          aria-hidden="true"
          className="bt-spill"
          animate={{ opacity: job?.phase === 'done' ? 0 : job ? 0.85 : 0.42 }}
          transition={{ duration: 1.2 }}
          style={{ width: size * 1.1 }}
        >
          <span
            style={{
              background: `conic-gradient(from 210deg, ${[...art.colors, art.colors[0] ?? '#ff6a3d'].join(', ')})`,
            }}
          />
        </motion.span>
        <motion.div
          className="bt-lie"
          style={{ width: size, height: size }}
          initial={{ y: '42%', rotateX: 58, scale: 0.8, opacity: 0 }}
          animate={{ y: 0, rotateX: 0, scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 70, damping: 15 }}
        >
          <motion.div
            className="bt-tilt"
            style={{ rotateX: tiltX, rotateY: tiltY }}
          >
            <div
              className="bt-case"
              style={
                {
                  '--mm': `${(size / (CASE_WIDTH + CASE_ROOM)).toFixed(3)}px`,
                  '--lid': 1,
                } as CSSProperties
              }
            >
              <Case plan={plan} art={art} disc={hasLanded ? undefined : null} />
            </div>
            <div className="bt-flip">
              <DiscSurface
                look={look}
                onHover={(index) => {
                  setHotId(tracks[index]?.id ?? null);
                }}
              />
              <div className="bt-label">
                <SleeveLabel plan={plan} art={art} />
              </div>
            </div>
          </motion.div>
        </motion.div>

        <AnimatePresence>
          {hotTrack ? (
            <motion.div
              key="tip"
              className="bt-tip"
              style={{ x: tipX, y: tipY }}
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.8 }}
              transition={SPRING.snappy}
            >
              <strong>{hotTrack.title}</strong>
              <span>
                {hotTrack.artist ? `${hotTrack.artist}, ` : ''}
                {formatLength(hotTrack.durationMs)}
              </span>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <motion.div
          className="bt-fill"
          animate={{ opacity: job ? 0 : 1, y: job ? 20 : 0 }}
          transition={SPRING.soft}
        >
          {parts.length > 1 ? (
            <div role="tablist" aria-label="CDs" className="flex gap-1.5">
              {parts.map((part, index) => (
                <button
                  key={part[0]?.id}
                  type="button"
                  role="tab"
                  aria-selected={index === shownPart}
                  className="bt-tab"
                  onClick={() => {
                    setPart(index);
                  }}
                >
                  {index === shownPart ? (
                    <motion.span layoutId="bt-tab" className="bt-tab-back" />
                  ) : null}
                  <span className="relative">CD {index + 1}</span>
                </button>
              ))}
            </div>
          ) : null}
          <p className="st-tabular text-[15px]">
            <strong className="font-semibold">{fill.used}</strong>
            <span className="text-[var(--st-text-2)]">, {fill.free}</span>
          </p>
        </motion.div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {job ? (
          <BurnProgress
            key="burning"
            job={job}
            track={current}
            number={writing + 1}
            count={tracks.length}
            color={current ? art.colorOf(current) : 'transparent'}
            onCancel={onCancel}
            onBack={onDismiss}
            onLeave={onLeave}
            onRetry={() => {
              onBurn(drive?.disc === 'rewritable');
            }}
          />
        ) : (
          <motion.section
            key="plan"
            className="bt-side"
            initial={{ opacity: 0, x: 50 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -30 }}
            transition={SPRING.glide}
          >
            <div className="flex items-center justify-between">
              <button type="button" className="bt-back" onClick={onBack}>
                <BackIcon size={17} />
                Regal
              </button>
              <button
                type="button"
                className="bt-back"
                disabled={parts.length === 0}
                onClick={onSave}
              >
                {plan.id ? 'Änderungen sichern' : 'Ohne Brennen ins Regal'}
              </button>
            </div>
            <header className="bt-head">
              <motion.button
                type="button"
                className="bt-preview"
                aria-label={
                  isFlipped ? 'Vorderseite zeigen' : 'Rückseite zeigen'
                }
                onClick={() => {
                  setFlipped((value) => !value);
                }}
              >
                <motion.span
                  className="block"
                  style={{ transformStyle: 'preserve-3d' }}
                  initial={false}
                  animate={{ rotateY: isFlipped ? 196 : 18, rotateX: 5 }}
                  whileHover={{ rotateY: isFlipped ? 186 : 6 }}
                  transition={SPRING.glide}
                >
                  <Case plan={plan} art={art} />
                </motion.span>
              </motion.button>
              <div className="min-w-0 flex-1">
                <input
                  className="bt-title st-display"
                  value={plan.title}
                  maxLength={120}
                  aria-label="Name der CD"
                  spellCheck={false}
                  onChange={(event) => {
                    onChange({ ...plan, title: event.target.value });
                  }}
                />
                <input
                  className="bt-subtitle"
                  value={plan.subtitle}
                  maxLength={200}
                  placeholder="Für wen oder von wem?"
                  aria-label="Zweite Zeile"
                  spellCheck={false}
                  onChange={(event) => {
                    onChange({ ...plan, subtitle: event.target.value });
                  }}
                />
                <StylePicker plan={plan} art={art} onChange={onChange} />
              </div>
            </header>

            <div className="bt-choices">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <SegmentedControl
                  ariaLabel="Art der CD"
                  size="sm"
                  value={plan.format}
                  options={[
                    { value: 'audio', label: 'Audio-CD' },
                    { value: 'mp3', label: 'MP3-CD' },
                  ]}
                  onChange={(format) => {
                    onChange({ ...plan, format });
                  }}
                />
                <span className="min-w-0 flex-1 text-[13.5px] leading-snug text-[var(--st-text-2)]">
                  {plan.format === 'audio'
                    ? 'Läuft in jedem CD-Player.'
                    : 'Viel mehr Platz, für Player mit MP3.'}
                </span>
              </div>
              <div className="bt-option">
                <span>Gleich laut</span>
                <Switch
                  checked={plan.isLevelled}
                  ariaLabel="Alle Titel gleich laut brennen"
                  onChange={(isLevelled) => {
                    onChange({ ...plan, isLevelled });
                  }}
                />
              </div>
              <div className="bt-option">
                <span>Nach dem Brennen prüfen</span>
                <Switch
                  checked={isVerifying}
                  ariaLabel="Nach dem Brennen prüfen"
                  onChange={(next) => {
                    localStorage.setItem(VERIFY_KEY, next ? 'on' : 'off');
                    setVerifying(next);
                  }}
                />
              </div>
            </div>

            <div className="bt-list">
              <TrackRows
                parts={parts}
                tooLong={tooLong}
                hotId={hotId}
                colorOf={art.colorOf}
                onHover={setHotId}
                onOrder={(next: DiscTrack[]) => {
                  onChange({ ...plan, tracks: next });
                }}
              />
              <button type="button" className="bt-add" onClick={onAdd}>
                Musik dazulegen
              </button>
            </div>

            <footer className="bt-foot">
              <DriveIcon disc={drive?.disc ?? 'empty'} isMissing={!drive} />
              <div className="min-w-0 flex-1">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.div
                    key={words.title}
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -14 }}
                    transition={SPRING.soft}
                  >
                    <strong className="block truncate text-[15px] font-semibold">
                      {words.title}
                    </strong>
                    <span className="block truncate text-[13.5px] text-[var(--st-text-2)]">
                      {words.hint}
                    </span>
                  </motion.div>
                </AnimatePresence>
              </div>
              {drive && ['used', 'other', 'empty'].includes(drive.disc) ? (
                <RoundButton onClick={onEject}>
                  {drive.disc === 'empty' ? 'Lade öffnen' : 'Auswerfen'}
                </RoundButton>
              ) : null}
              <motion.button
                type="button"
                className="bt-burn"
                disabled={!canBurn}
                whileTap={{ scale: 0.95 }}
                onClick={() => {
                  if (drive?.disc === 'rewritable') setAsking(true);
                  else onBurn(false);
                }}
              >
                {parts.length > 1
                  ? `${String(parts.length)} CDs brennen`
                  : 'Brennen'}
              </motion.button>
            </footer>
          </motion.section>
        )}
      </AnimatePresence>
      <ConfirmDialog
        open={isAsking}
        title="CD-RW leeren und neu brennen?"
        description="Alles, was jetzt auf der CD-RW ist, verschwindet dabei."
        confirmLabel="Leeren und brennen"
        onCancel={() => {
          setAsking(false);
        }}
        onConfirm={() => {
          setAsking(false);
          onBurn(true);
        }}
      />
    </div>
  );
}
