import './color-menu.css';
import { APP_VERSION } from '@sonora/core';
import {
  AnimatePresence,
  motion,
  type MotionStyle,
  useIsPresent,
  useReducedMotion,
} from 'motion/react';
import { type ReactNode, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { DialogSurface } from '../design-system/Sheet.js';
import { showNews } from '../features/news/news-model.js';
import { openRoom } from '../features/spoken/route.js';
import { preloadRoom } from '../features/spoken/SpokenGate.js';
import { usePlayer } from '../player/PlayerContext.js';
import { isStandalone } from '../utils/app-features.js';
import { triggerHapticFeedback } from '../utils/gestures.js';
import { type MoreSheetProps, resolveMoreDestinations } from './MoreSheet.js';
import { SPRING, staggerDelay } from './motion.js';
import type { SwipeDirection } from './swipe-close.js';

/** „listen“ wächst aus der Leiste unten, „setup“ aus dem Profil oben. */
export type ColorMenuPanel = 'listen' | 'setup';

export type ColorMenuProps = Omit<MoreSheetProps, 'open'> & {
  panel: ColorMenuPanel | null;
};

export interface ColorMenuEntry {
  id: string;
  label: string;
  /** Kleines Schild neben dem Namen, etwa „läuft“. */
  note?: string | undefined;
  /** Die leiseren Einträge unten im Profil. */
  quiet?: boolean;
  danger?: boolean;
  run: () => void;
}

export interface ColorMenuState {
  radioName: string | null;
  speakerName: string | null;
}

/** Was in welchem Menü steht. Jede Sache gibt es genau einmal. */
export function colorMenuEntries(
  panel: ColorMenuPanel,
  props: Omit<ColorMenuProps, 'panel'>,
  state: ColorMenuState,
): ColorMenuEntry[] {
  const places = resolveMoreDestinations(props.isAdmin);
  const go = (id: (typeof places)[number]['id']) => () => {
    props.onClose();
    if (id === 'speakers') props.onOpenSpeakers();
    else props.onNavigate(id);
  };
  const place = (id: string, note?: string): ColorMenuEntry[] =>
    places
      .filter((entry) => entry.id === id)
      .map((entry) => ({
        id: entry.id,
        // Groß gesetzt muss der Name in eine Zeile passen.
        label: entry.label === 'Konto & Zugänge' ? 'Konto' : entry.label,
        note,
        run: go(entry.id),
      }));
  const closing = (action: () => void) => () => {
    props.onClose();
    action();
  };

  if (panel === 'listen') {
    return [
      ...place('radio', state.radioName ? 'läuft' : undefined),
      {
        id: 'spoken',
        label: 'Kopfkino',
        run: closing(openRoom),
      },
      ...place('jam', props.partyLive ? 'läuft' : undefined),
      ...place('speakers', state.speakerName ?? undefined),
      ...place('alarm'),
      ...place('history'),
    ];
  }

  const quiet = (
    id: string,
    label: string,
    run: () => void,
    extra: Partial<ColorMenuEntry> = {},
  ): ColorMenuEntry => ({ id, label, run, quiet: true, ...extra });

  return [
    ...place('account'),
    ...place('admin'),
    ...place('help'),
    {
      id: 'news',
      label: 'Neuigkeiten',
      note: APP_VERSION,
      run: closing(showNews),
    },
    ...(props.isAdmin
      ? [
          quiet('sync', 'Abgleichen', props.onQuickSync, {
            note: props.isSyncing ? 'läuft' : undefined,
          }),
        ]
      : []),
    quiet('tour', 'Rundgang', closing(props.onStartTour)),
    quiet('theme', props.theme === 'dark' ? 'Hell' : 'Dunkel', () => {
      props.onToggleTheme();
    }),
    quiet('search', 'Schnellsuche', closing(props.onOpenCommandPalette)),
    quiet('keys', 'Tastenkürzel', closing(props.onOpenShortcuts)),
    ...(isStandalone()
      ? []
      : [
          quiet('logout', 'Abmelden', closing(props.onLogout), {
            danger: true,
          }),
        ]),
  ];
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: number;
}

const LISTEN_SWIPE: readonly SwipeDirection[] = ['down'];
const SETUP_SWIPE: readonly SwipeDirection[] = ['down', 'up'];

const SOURCE: Record<ColorMenuPanel, string> = {
  listen: '[data-studio-dock="true"]',
  setup: '[data-menu-origin="profile"]',
};

/** Ab dieser Breite stehen die Namen im Menü in zwei Spalten. */
export const WIDE_MENU_PX = 1024;

/** Wo das Menü herauswächst und wie groß es am Ende ist. */
function measure(panel: ColorMenuPanel): { from: Box; to: Box } {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const source = document.querySelector<HTMLElement>(SOURCE[panel]);
  const rect = source?.getBoundingClientRect();
  if (width >= WIDE_MENU_PX) {
    // Am Computer: ein kompaktes Feld direkt an dem Knopf, der es öffnet.
    const size =
      panel === 'listen'
        ? { width: 580, height: 240 }
        : { width: 600, height: 380 };
    const left =
      panel === 'listen'
        ? (rect ? rect.left + rect.width / 2 : width / 2) - size.width / 2
        : (rect?.right ?? width - 12) - size.width;
    const top =
      panel === 'listen'
        ? (rect?.bottom ?? height - 12) - size.height
        : (rect?.top ?? 10);
    const to: Box = {
      left: Math.max(12, Math.min(left, width - size.width - 12)),
      top: Math.max(12, Math.min(top, height - size.height - 12)),
      ...size,
      borderRadius: 32,
    };
    return {
      from: rect
        ? {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height,
            borderRadius: 32,
          }
        : to,
      to,
    };
  }
  const panelWidth = Math.min(width - 20, 420);
  const wanted = panel === 'listen' ? 580 : 640;
  const panelHeight = Math.min(height - 24, wanted);
  const to: Box =
    panel === 'listen'
      ? {
          left: (width - panelWidth) / 2,
          top: height - panelHeight - 10,
          width: panelWidth,
          height: panelHeight,
          borderRadius: 44,
        }
      : {
          left: Math.max(10, (rect?.right ?? width - 10) - panelWidth),
          top: Math.max(10, rect?.top ?? 10),
          width: panelWidth,
          height: Math.min(panelHeight, height - (rect?.top ?? 10) - 12),
          borderRadius: 40,
        };
  const from: Box = rect
    ? {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        borderRadius: 32,
      }
    : { ...to, top: to.top + 40 };
  return { from, to };
}

/**
 * Das Menü „Farbe“: Leiste oder Profil wachsen zu einer Fläche in den Farben
 * des laufenden Covers, darauf nur große Namen.
 */
export function ColorMenu({ panel, ...props }: ColorMenuProps) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <AnimatePresence>
      {panel ? <ColorPanel key={panel} panel={panel} {...props} /> : null}
    </AnimatePresence>,
    document.body,
  );
}

function ColorPanel({
  panel,
  ...props
}: Omit<ColorMenuProps, 'panel'> & { panel: ColorMenuPanel }) {
  const player = usePlayer();
  const reduceMotion = useReducedMotion() ?? false;
  const [boxes, setBoxes] = useState(() => measure(panel));
  const hasCover = player.currentItem !== null;
  const palette = player.coverPalette;
  const entries = colorMenuEntries(panel, props, {
    radioName: player.activeRadioStation?.name ?? null,
    speakerName: player.speaker?.friendlyName ?? null,
  });

  useEffect(() => {
    if (panel === 'listen') preloadRoom();
    const onResize = () => {
      setBoxes(measure(panel));
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, [panel]);

  const isPresent = useIsPresent();
  useLayoutEffect(() => {
    // Die Quelle ist jetzt die Fläche selbst, bis diese wieder zurückschrumpft.
    if (!isPresent) return;
    const source = document.querySelector<HTMLElement>(SOURCE[panel]);
    source?.setAttribute('data-menu-open', 'true');
    return () => {
      source?.removeAttribute('data-menu-open');
    };
  }, [panel, isPresent]);

  const colors = {
    '--cm-a': hasCover ? palette.mesh1Hex : 'var(--st-accent)',
    '--cm-b': hasCover ? palette.mesh2Hex : '#8b2fc9',
    '--cm-c': hasCover ? palette.mesh3Hex : '#1746d1',
  } as MotionStyle;

  const label = panel === 'listen' ? 'Mehr' : 'Profil';
  const big = entries.filter((entry) => !entry.quiet);
  const quiet = entries.filter((entry) => entry.quiet);

  const word = (entry: ColorMenuEntry, index: number): ReactNode => (
    <motion.button
      key={entry.id}
      type="button"
      data-tour={entry.id === 'spoken' ? 'spoken-room' : undefined}
      aria-current={props.activeNav === entry.id ? 'page' : undefined}
      className={[
        'cm-entry st-focus',
        entry.quiet ? 'cm-entry--quiet' : '',
        entry.danger ? 'cm-entry--danger' : '',
        // Gerätenamen stehen fest unter dem Wort, Kurzes wie „läuft“ daneben.
        (entry.note?.length ?? 0) > 8 ? 'cm-entry--below' : '',
      ].join(' ')}
      initial={
        reduceMotion
          ? { opacity: 0 }
          : { opacity: 0, x: -56, filter: 'blur(12px)' }
      }
      animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
      transition={{ ...SPRING.soft, delay: 0.08 + staggerDelay(index, 0.045) }}
      whileTap={{ scale: 0.94 }}
      onClick={() => {
        triggerHapticFeedback(8);
        entry.run();
      }}
    >
      <span>{entry.label}</span>
      {entry.note ? <sup>{entry.note}</sup> : null}
    </motion.button>
  );

  return (
    <motion.div className="cm-root">
      <motion.div
        aria-hidden="true"
        className="cm-veil"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.25 }}
        onClick={props.onClose}
      />
      <DialogSurface
        label={label}
        onClose={props.onClose}
        // Unten hinaus nach unten, das Profil auch nach oben zurück.
        swipe={panel === 'listen' ? LISTEN_SWIPE : SETUP_SWIPE}
        className={`cm-panel ${window.innerWidth >= WIDE_MENU_PX ? 'cm-panel--wide' : ''}`}
        style={colors}
        initial={reduceMotion ? { ...boxes.to, opacity: 0 } : { ...boxes.from }}
        animate={{ ...boxes.to, opacity: 1 }}
        exit={
          reduceMotion
            ? { opacity: 0 }
            : { ...boxes.from, opacity: 0, transition: { duration: 0.28 } }
        }
        transition={{ type: 'spring', stiffness: 260, damping: 26 }}
      >
        <span aria-hidden="true" className="cm-blob cm-blob--a" />
        <span aria-hidden="true" className="cm-blob cm-blob--b" />
        <span aria-hidden="true" className="cm-blob cm-blob--c" />
        <motion.div
          className="cm-content"
          style={{ width: boxes.to.width, height: boxes.to.height }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
        >
          {panel === 'setup' ? (
            <p className="cm-who">
              <b>{props.user.username}</b>
              <span>
                {isStandalone()
                  ? 'Musik von diesem Rechner'
                  : props.isAdmin
                    ? 'Administrator'
                    : 'Mitglied'}
              </span>
            </p>
          ) : null}
          <div
            className="cm-scroll"
            data-tour={panel === 'listen' ? 'more-places' : undefined}
          >
            <div className="cm-big">{big.map(word)}</div>
            {quiet.length > 0 ? (
              <div className="cm-quiet">
                {quiet.map((entry, i) => word(entry, big.length + i))}
              </div>
            ) : null}
          </div>
          <motion.button
            type="button"
            aria-label="Menü schließen"
            className={`cm-close st-focus cm-close--${panel}`}
            whileTap={{ scale: 0.86 }}
            onClick={props.onClose}
          >
            {/* Die drei Punkte falten sich zum Kreuz. */}
            {[0, 1, 2].map((dot) => (
              <motion.i
                key={dot}
                aria-hidden="true"
                initial={{ x: (dot - 1) * 9, width: 4, rotate: 0, opacity: 1 }}
                animate={
                  dot === 1
                    ? { x: 0, width: 4, opacity: 0 }
                    : { x: 0, width: 22, rotate: dot === 0 ? 45 : -45 }
                }
                transition={{ ...SPRING.bouncy, delay: 0.12 }}
              />
            ))}
          </motion.button>
        </motion.div>
      </DialogSurface>
    </motion.div>
  );
}
