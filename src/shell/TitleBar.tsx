import { AnimatePresence, motion } from 'motion/react';
import {
  type LogoVariantOption,
  logoDataUrl,
} from '../../vendor/sonora/web/src/components/BrandLogo.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import type { BurnJob } from '../shared/disc.js';
import type { Connection, DesktopState } from '../shared/state.js';
import { overallProgress } from './format.js';
import { JobChip, useServerJob } from './JobChip.js';
import { NowPlaying } from './NowPlaying.js';

export type Panel = 'case' | 'cds' | 'speakers' | 'settings';

const DOT: Record<Connection, string> = {
  online: 'var(--sn-success)',
  lost: 'var(--sn-warning)',
  chosen: 'var(--st-accent)',
};

const RING = 2 * Math.PI * 7;

/** Eine kleine CD; beim Brennen läuft außen der Fortschritt mit. */
function CdIcon({ progress }: { progress: number | null }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="9"
        cy="9"
        r="7"
        stroke={
          progress === null ? 'currentColor' : 'var(--st-hairline-strong)'
        }
        strokeWidth={progress === null ? 1.5 : 2.2}
      />
      <motion.g
        animate={{ rotate: progress === null ? 0 : 360 }}
        transition={
          progress === null
            ? SPRING.soft
            : { duration: 1.8, repeat: Infinity, ease: 'linear' }
        }
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      >
        <circle cx="9" cy="9" r="1.8" />
        <path d="M9 4.6A4.4 4.4 0 0 1 13.4 9" opacity="0.7" />
      </motion.g>
      {progress === null ? null : (
        <motion.circle
          cx="9"
          cy="9"
          r="7"
          stroke="#ff6a3d"
          strokeWidth="2.2"
          strokeLinecap="round"
          transform="rotate(-90 9 9)"
          strokeDasharray={RING}
          initial={false}
          animate={{ strokeDashoffset: RING * (1 - progress) }}
          transition={SPRING.soft}
        />
      )}
    </svg>
  );
}

/** Der Fortschritt über alle Schritte und CDs; `null`, wenn nichts brennt. */
function burnProgress(job: BurnJob | null): number | null {
  if (!job || job.phase === 'failed') return null;
  const inPart =
    job.phase === 'burning'
      ? 0.1 + job.progress * 0.85
      : job.phase === 'closing'
        ? 0.95
        : job.phase === 'loading'
          ? job.progress * 0.08
          : job.phase === 'done' || job.phase === 'waiting'
            ? 1
            : 0.08;
  return (job.part + inPart) / job.parts;
}

function CaseIcon({ progress }: { progress: number | null }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
    >
      <AnimatePresence initial={false}>
        {progress === null ? (
          <motion.g
            key="case"
            initial={{ opacity: 0, scale: 0.5 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.5 }}
            transition={SPRING.bouncy}
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinejoin="round"
          >
            <rect x="2" y="6" width="14" height="9.5" rx="2" />
            <path d="M6 6V4.2A1.2 1.2 0 0 1 7.2 3h3.6A1.2 1.2 0 0 1 12 4.2V6M2 10.2h14" />
          </motion.g>
        ) : (
          <motion.g
            key="ring"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            strokeWidth="2.2"
            strokeLinecap="round"
            transform="rotate(-90 9 9)"
          >
            <circle cx="9" cy="9" r="7" stroke="var(--st-hairline-strong)" />
            <motion.circle
              cx="9"
              cy="9"
              r="7"
              stroke="var(--st-accent)"
              strokeDasharray={RING}
              initial={false}
              animate={{ strokeDashoffset: RING * (1 - progress) }}
              transition={SPRING.soft}
            />
          </motion.g>
        )}
      </AnimatePresence>
    </svg>
  );
}

function SpeakerIcon({ isOn }: { isOn: boolean }) {
  return (
    <motion.svg
      width="18"
      height="18"
      viewBox="0 0 18 18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      initial={false}
      style={{ color: isOn ? 'var(--st-accent)' : undefined }}
    >
      <path d="M4.6 13.2H3.8A1.8 1.8 0 0 1 2 11.4V5.3a1.8 1.8 0 0 1 1.8-1.8h10.4A1.8 1.8 0 0 1 16 5.3v6.1a1.8 1.8 0 0 1-1.8 1.8h-.8" />
      <motion.path
        d="M9 10.6 13 15.6H5Z"
        initial={false}
        animate={{ y: isOn ? [0, -2.5, 0] : 0 }}
        transition={SPRING.bouncy}
        fill={isOn ? 'currentColor' : 'none'}
      />
    </motion.svg>
  );
}

export function TitleBar({
  state,
  panel,
  logo,
  glow,
  onPanel,
  onRetry,
  onAction,
  onJob,
}: {
  state: DesktopState | null;
  panel: Panel | null;
  logo: LogoVariantOption['id'];
  /** Farbe des laufenden Covers. */
  glow: string;
  onPanel: (panel: Panel) => void;
  onRetry: () => void;
  onAction: (route: string, body?: Record<string, unknown>) => void;
  onJob: () => void;
}) {
  const isLocal = Boolean(state?.local);
  const name = isLocal ? 'Auf diesem Rechner' : (state?.server?.name ?? null);
  const connection = state?.connection ?? 'online';
  const job = useServerJob(name !== null && connection === 'online');
  const label =
    connection === 'online'
      ? (name ?? '')
      : connection === 'lost'
        ? 'Ohne Verbindung'
        : 'Offline-Modus';
  const scan = state?.local?.scan;
  const progress = scan?.running
    ? scan.done / Math.max(1, scan.total)
    : state
      ? overallProgress(state.collections)
      : null;
  const burning = burnProgress(state?.burner.job ?? null);
  const playing = (state?.speakers.found ?? []).filter(
    ({ status }) => status === 'playing',
  );
  const speakerLabel =
    playing.length === 0
      ? 'Lautsprecher'
      : playing.length === 1
        ? playing[0]?.name
        : `${String(playing.length)} Lautsprecher`;
  const count = isLocal ? 0 : (state?.collections.length ?? 0);

  return (
    <header
      className="sh-bar"
      style={{
        ['--sh-dot' as string]: DOT[connection],
        ['--sh-glow' as string]: glow,
      }}
    >
      <span
        aria-hidden="true"
        className="sh-glow"
        style={{ opacity: state?.player.playing ? 1 : 0 }}
      />
      <div className="sh-side">
        <img
          src={logoDataUrl(logo)}
          alt="Sonora"
          draggable={false}
          className="relative h-[20px] w-[20px] rounded-[5px]"
        />
        {name && state ? (
          <button
            type="button"
            className="sh-pill"
            aria-label={label || 'Einstellungen'}
            aria-expanded={panel === 'settings'}
            onClick={() => {
              if (connection === 'lost') onRetry();
              onPanel('settings');
            }}
          >
            <span className="sh-dot" />
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={label}
                className="sh-label"
                initial={{ y: 12, opacity: 0, filter: 'blur(4px)' }}
                animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
                exit={{ y: -12, opacity: 0, filter: 'blur(4px)' }}
                transition={SPRING.soft}
              >
                {label}
              </motion.span>
            </AnimatePresence>
          </button>
        ) : null}
      </div>
      {name && state ? (
        <>
          {/* Titel und Auftrag stehen gemeinsam in der Mitte, gleich breit. */}
          <motion.div layout className="sh-mid" transition={SPRING.soft}>
            <NowPlaying player={state.player} onAction={onAction} />
            <AnimatePresence>
              {job ? <JobChip job={job} onOpen={onJob} /> : null}
            </AnimatePresence>
          </motion.div>
          <div className="sh-side sh-tools">
            {state.update?.status === 'ready' ? (
              <motion.button
                type="button"
                className="sh-pill sh-new"
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={SPRING.bouncy}
                onClick={() => {
                  onPanel('settings');
                }}
              >
                Update bereit
              </motion.button>
            ) : null}
            <button
              type="button"
              className="sh-pill"
              aria-label={speakerLabel ?? 'Lautsprecher'}
              aria-expanded={panel === 'speakers'}
              onClick={() => {
                onPanel('speakers');
              }}
            >
              <SpeakerIcon isOn={state.speakers.active} />
              <span className="sh-label">{speakerLabel}</span>
            </button>
            <button
              type="button"
              className="sh-pill"
              aria-label="CDs"
              aria-expanded={panel === 'cds'}
              onClick={() => {
                onPanel('cds');
              }}
            >
              <CdIcon progress={burning} />
              <span className="sh-label st-tabular">
                {burning === null
                  ? 'CDs'
                  : state.burner.job?.phase === 'done'
                    ? 'CD ist fertig'
                    : `Brennt, ${String(Math.floor(burning * 100))} %`}
              </span>
            </button>
            <button
              type="button"
              className="sh-pill"
              aria-label={`${isLocal ? 'Regal' : 'Koffer'}${count > 0 ? ` ${String(count)}` : ''}`}
              aria-expanded={panel === 'case'}
              onClick={() => {
                onPanel('case');
              }}
            >
              <CaseIcon progress={progress} />
              <span className="sh-label">{isLocal ? 'Regal' : 'Koffer'}</span>
              <AnimatePresence mode="popLayout" initial={false}>
                {count > 0 ? (
                  <motion.span
                    key={count}
                    initial={{ scale: 0, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0, opacity: 0 }}
                    transition={SPRING.bouncy}
                    className="st-tabular text-[var(--st-accent)]"
                  >
                    {count}
                  </motion.span>
                ) : null}
              </AnimatePresence>
            </button>
          </div>
          <motion.span
            key={connection}
            aria-hidden="true"
            className="sh-sweep"
            initial={{ x: '-100%' }}
            animate={{ x: '100%' }}
            transition={{ duration: 1.3, ease: [0.4, 0, 0.2, 1] }}
          />
        </>
      ) : null}
    </header>
  );
}
