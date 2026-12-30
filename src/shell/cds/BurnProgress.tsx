import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import {
  ConfirmDialog,
  Cover,
} from '../../../vendor/sonora/web/src/design-system/components.js';
import { SPRING } from '../../../vendor/sonora/web/src/studio/motion.js';
import {
  type BurnJob,
  type BurnPhase,
  type DiscTrack,
} from '../../shared/disc.js';
import { RoundButton } from './RoundButton.js';
import { estimateRest } from './words.js';

const STEPS: { phases: BurnPhase[]; name: string }[] = [
  { phases: ['loading'], name: 'Titel vorbereiten' },
  { phases: ['erasing', 'starting'], name: 'Laser einmessen' },
  { phases: ['burning'], name: 'Brennen' },
  { phases: ['closing'], name: 'CD abschließen' },
  { phases: ['checking'], name: 'Prüfen' },
];

const SPOILING: BurnPhase[] = ['erasing', 'starting', 'burning', 'closing'];
// Beim Prüfen ist die CD fertig: Abbrechen kostet nur die Prüfung.

const HEADLINES: Record<BurnPhase, string> = {
  loading: 'Ich hole deine Titel',
  erasing: 'Die CD-RW wird leer',
  starting: 'Der Laser stellt sich ein',
  burning: '',
  closing: 'Noch der Abschluss',
  checking: 'Ich lese die CD zurück',
  waiting: 'Leg den nächsten Rohling ein',
  done: 'Fertig',
  failed: 'Das hat nicht geklappt',
};

/** Die Restzeit aus dem Tempo, seit jemand zuschaut. */
function useRest(job: BurnJob): string | null {
  const first = useRef<{ key: string; at: number; progress: number } | null>(
    null,
  );
  const [rest, setRest] = useState<string | null>(null);
  const key = `${String(job.part)}:${job.phase}`;
  useEffect(() => {
    const now = Date.now();
    if (first.current?.key !== key) {
      first.current = { key, at: now, progress: job.progress };
    }
    const { at, progress } = first.current;
    setRest(
      job.phase === 'burning'
        ? estimateRest(progress, job.progress, now - at)
        : null,
    );
  }, [job.phase, job.progress, key]);
  return rest;
}

function StepMark({ state }: { state: 'before' | 'now' | 'past' }) {
  return (
    <span className="relative grid h-6 w-6 place-items-center">
      <motion.span
        className="absolute inset-0 rounded-full"
        initial={false}
        animate={{
          scale:
            state === 'before' ? 0.34 : state === 'now' ? [0.5, 0.72, 0.5] : 1,
          backgroundColor:
            state === 'before' ? 'rgba(255,255,255,0.28)' : 'rgb(255,106,61)',
        }}
        transition={
          state === 'now'
            ? { duration: 1.5, repeat: Infinity, ease: 'easeInOut' }
            : SPRING.bouncy
        }
      />
      <svg
        width="12"
        height="12"
        viewBox="0 0 12 12"
        className="relative"
        fill="none"
      >
        <motion.path
          d="M2.2 6.4 5 9l4.8-6"
          stroke="#1a0d06"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={false}
          animate={{
            pathLength: state === 'past' ? 1 : 0,
            opacity: state === 'past' ? 1 : 0,
          }}
          transition={{ duration: 0.3 }}
        />
      </svg>
    </span>
  );
}

/** Was beim Brennen gerade passiert. */
export function BurnProgress({
  job,
  track,
  number,
  count,
  color,
  onCancel,
  onRetry,
  onBack,
  onLeave,
}: {
  job: BurnJob;
  /** Der Titel, an dem der Laser gerade schreibt. */
  track: DiscTrack | null;
  number: number;
  count: number;
  color: string;
  onCancel: () => void;
  onRetry: () => void;
  onBack: () => void;
  onLeave: () => void;
}) {
  const [isAsking, setAsking] = useState(false);
  const rest = useRest(job);
  const { phase, part, parts } = job;
  // Ab jetzt wäre der Rohling hin, vorher kostet ein Abbruch nichts.
  const isSpoiling = SPOILING.includes(phase);
  const now = STEPS.findIndex(({ phases }) => phases.includes(phase));
  const current = phase === 'done' || phase === 'waiting' ? STEPS.length : now;
  const percent = Math.floor(job.progress * 100);
  return (
    <motion.div
      className="bt-progress"
      initial={{ opacity: 0, x: 50 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 50 }}
      transition={SPRING.glide}
      aria-live="polite"
    >
      <p className="truncate text-[17px] font-semibold text-[var(--st-text-2)]">
        {job.plan.title}
        {parts > 1 ? `, CD ${String(part + 1)} von ${String(parts)}` : ''}
      </p>
      <AnimatePresence mode="popLayout" initial={false}>
        {phase === 'burning' ? (
          <motion.p
            key="percent"
            className="bt-percent st-display st-tabular"
            initial={{ opacity: 0, y: 40, filter: 'blur(14px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -40, filter: 'blur(14px)' }}
            transition={SPRING.soft}
          >
            {percent}
            <span>%</span>
          </motion.p>
        ) : (
          <motion.h2
            key={phase}
            className="st-display my-4 max-w-[12ch] text-[clamp(34px,4.6vw,64px)] font-semibold leading-[1.02]"
            initial={{ opacity: 0, y: 40, filter: 'blur(14px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{ opacity: 0, y: -40, filter: 'blur(14px)' }}
            transition={SPRING.soft}
          >
            {HEADLINES[phase]}
          </motion.h2>
        )}
      </AnimatePresence>

      {phase === 'failed' ? (
        <p className="max-w-[44ch] text-[16px] leading-relaxed text-[var(--st-text-2)]">
          {job.problem}
        </p>
      ) : null}
      {phase === 'done' ? (
        <p className="text-[16px] text-[var(--st-text-2)]">
          {parts > 1 ? 'Deine CDs kommen' : 'Deine CD kommt'} jetzt ins Regal.
        </p>
      ) : null}
      {phase === 'done' && job.notes.length > 0 ? (
        <ul className="bt-notes">
          {job.notes.map((note, index) => (
            <motion.li
              key={note}
              initial={{ opacity: 0, x: 18 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ ...SPRING.soft, delay: 0.25 + index * 0.12 }}
            >
              {note}
            </motion.li>
          ))}
        </ul>
      ) : null}
      {phase === 'waiting' ? (
        <p className="max-w-[44ch] text-[16px] leading-relaxed text-[var(--st-text-2)]">
          CD {part + 1} ist fertig. Sobald ein leerer Rohling liegt, geht es von
          selbst weiter.
        </p>
      ) : null}

      <div className="h-[64px]">
        <AnimatePresence mode="popLayout" initial={false}>
          {track && (phase === 'burning' || phase === 'loading') ? (
            <motion.div
              key={track.id}
              className="flex items-center gap-4"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -24 }}
              transition={SPRING.soft}
            >
              <span
                className="rounded-xl p-[2px]"
                style={{ boxShadow: `0 0 26px -2px ${color}` }}
              >
                <Cover
                  title={track.title}
                  subtitle={track.artist}
                  src={track.cover}
                  size="sm"
                  className="h-14 w-14 rounded-[10px]"
                />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-[18px] font-semibold">
                  {track.title}
                </span>
                <span className="st-tabular block truncate text-[14.5px] text-[var(--st-text-2)]">
                  {track.artist ? `${track.artist}. ` : ''}Titel {number} von{' '}
                  {count}
                </span>
              </span>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      {phase === 'failed' ? null : (
        <ol className="mt-8 grid gap-2.5">
          {STEPS.map(({ name }, index) => (
            <li
              key={name}
              className="flex items-center gap-3 text-[15px] transition-opacity duration-500"
              style={{ opacity: index > current ? 0.5 : 1 }}
            >
              <StepMark
                state={
                  index < current
                    ? 'past'
                    : index === current
                      ? 'now'
                      : 'before'
                }
              />
              <span className="font-medium">{name}</span>
              {index === current && rest ? (
                <span className="text-[var(--st-text-2)]">{rest}</span>
              ) : null}
            </li>
          ))}
        </ol>
      )}

      <div className="mt-9 flex flex-wrap gap-2.5">
        {phase === 'failed' ? (
          <>
            <RoundButton primary onClick={onRetry}>
              Noch einmal versuchen
            </RoundButton>
            <RoundButton onClick={onBack}>Zurück zum Brenntisch</RoundButton>
          </>
        ) : phase === 'done' ? null : (
          <>
            <RoundButton primary onClick={onLeave}>
              Weiter Musik hören
            </RoundButton>
            <RoundButton
              onClick={() => {
                if (isSpoiling) setAsking(true);
                else onCancel();
              }}
            >
              Abbrechen
            </RoundButton>
          </>
        )}
      </div>
      <ConfirmDialog
        open={isAsking && isSpoiling}
        title="Brennen abbrechen?"
        description="Der Rohling ist danach nicht mehr zu gebrauchen. Nur eine CD-RW lässt sich wieder leeren."
        confirmLabel="Abbrechen"
        cancelLabel="Weiter brennen"
        onCancel={() => {
          setAsking(false);
        }}
        onConfirm={() => {
          setAsking(false);
          onCancel();
        }}
      />
    </motion.div>
  );
}
