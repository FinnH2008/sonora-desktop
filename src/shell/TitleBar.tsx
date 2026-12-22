import { AnimatePresence, motion } from 'motion/react';
import {
  type LogoVariantOption,
  logoDataUrl,
} from '../../vendor/sonora/web/src/components/BrandLogo.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import type { Connection, DesktopState } from '../shared/state.js';
import { overallProgress } from './format.js';

export type Panel = 'case' | 'settings';

const DOT: Record<Connection, string> = {
  online: 'var(--sn-success)',
  lost: 'var(--sn-warning)',
  chosen: 'var(--st-accent)',
};

const RING = 2 * Math.PI * 7;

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

export function TitleBar({
  state,
  panel,
  logo,
  onPanel,
  onRetry,
}: {
  state: DesktopState | null;
  panel: Panel | null;
  logo: LogoVariantOption['id'];
  onPanel: (panel: Panel) => void;
  onRetry: () => void;
}) {
  const isLocal = Boolean(state?.local);
  const name = isLocal ? 'Auf diesem Rechner' : (state?.server?.name ?? null);
  const connection = state?.connection ?? 'online';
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
  const count = isLocal ? 0 : (state?.collections.length ?? 0);

  return (
    <header
      className="sh-bar"
      style={{ ['--sh-dot' as string]: DOT[connection] }}
    >
      <img
        src={logoDataUrl(logo)}
        alt="Sonora"
        draggable={false}
        className="h-[20px] w-[20px] rounded-[5px]"
      />
      {name && state ? (
        <>
          <button
            type="button"
            className="sh-pill"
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
                initial={{ y: 12, opacity: 0, filter: 'blur(4px)' }}
                animate={{ y: 0, opacity: 1, filter: 'blur(0px)' }}
                exit={{ y: -12, opacity: 0, filter: 'blur(4px)' }}
                transition={SPRING.soft}
              >
                {label}
              </motion.span>
            </AnimatePresence>
          </button>
          <span className="flex-1" />
          <button
            type="button"
            className="sh-pill"
            aria-expanded={panel === 'case'}
            onClick={() => {
              onPanel('case');
            }}
          >
            <CaseIcon progress={progress} />
            {isLocal ? 'Regal' : 'Koffer'}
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
