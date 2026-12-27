import {
  AnimatePresence,
  motion,
  MotionConfig,
  type MotionStyle,
  useSpring,
} from 'motion/react';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useAccentTheme } from '../../vendor/sonora/web/src/design-system/accent.js';
import { useCoverPalette } from '../../vendor/sonora/web/src/studio/CatalogParts.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import { callDesktop } from '../shared/desktop-client.js';
import { type PlayerCommand, SILENCE } from '../shared/state.js';
import { Glyph, ResizeGlyph } from '../shell/Glyphs.js';
import { armAngle } from '../shell/player-time.js';
import { Record } from '../shell/Record.js';
import { useDesktopState } from '../shell/useDesktop.js';
import { usePlayerValue } from '../shell/usePlayerProgress.js';
import './mini.css';

function send(command: PlayerCommand): void {
  void callDesktop('command', { command }).catch(() => undefined);
}

function Arm({ player }: { player: typeof SILENCE }) {
  const angle = usePlayerValue(player, armAngle);
  // Federnd: Beim Titelwechsel schwenkt der Arm sichtbar zurück.
  const rotate = useSpring(angle, { stiffness: 60, damping: 14 });
  return (
    <motion.svg
      className="mn-arm"
      viewBox="0 0 44 150"
      fill="none"
      style={{ rotate }}
      aria-hidden="true"
    >
      <circle cx="22" cy="20" r="13" fill="#26262b" stroke="#4a4a52" />
      <circle cx="22" cy="20" r="6" fill="#b9b9c1" />
      <path
        d="M22 20v92l-7 16"
        stroke="#d6d6dc"
        strokeWidth="3.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m17 124-7 15"
        stroke="#8f8f98"
        strokeWidth="8"
        strokeLinecap="round"
      />
    </motion.svg>
  );
}

/**
 * Hier lässt sich das Fenster ziehen. Die Flächen liegen neben den Knöpfen und
 * außerhalb der Animation: Windows merkt sich Ziehflächen dort, wo sie beim
 * ersten Zeichnen lagen, und verschluckt darauf jeden Klick.
 */
function MiniGrip() {
  return (
    <div aria-hidden="true">
      <div className="mn-grip mn-grip--top" />
      <div className="mn-grip mn-grip--deck" />
    </div>
  );
}

/** Der Plattenspieler auf dem Schreibtisch. */
function Mini() {
  const player = useDesktopState(() => undefined)?.player ?? SILENCE;
  const { title, artist, cover, playing } = player;
  const palette = useCoverPalette(cover, title ?? 'Sonora');
  useAccentTheme('dark');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') void callDesktop('window/main');
      else if (event.key === ' ' && event.target === document.body) {
        event.preventDefault();
        send('toggle');
      } else if (event.key === 'ArrowRight') send('next');
      else if (event.key === 'ArrowLeft') send('previous');
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const colors: Record<`--${string}`, string> = {
    '--mn-1': palette.mesh1Hex,
    '--mn-2': palette.accentHex,
  };
  return (
    <>
      <MiniGrip />
      <motion.main
        className="mn"
        style={colors as MotionStyle}
        initial={{ scale: 0.4, opacity: 0, y: 60 }}
        animate={{ scale: 1, opacity: 1, y: 0 }}
        transition={SPRING.bouncy}
      >
        <button
          type="button"
          className="mn-button absolute left-2 top-2 z-10 opacity-70 hover:opacity-100"
          aria-label="Zurück zum großen Fenster"
          title="Zurück zum großen Fenster"
          onClick={() => {
            void callDesktop('window/main');
          }}
        >
          <ResizeGlyph grows />
        </button>
        <div className="mn-deck">
          <Record cover={cover} playing={playing} />
          <Arm player={player} />
        </div>
        <div className="relative mt-3 min-h-[38px] px-5 text-center">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div
              key={`${title ?? ''}|${artist ?? ''}`}
              initial={{ x: 40, opacity: 0, filter: 'blur(6px)' }}
              animate={{ x: 0, opacity: 1, filter: 'blur(0px)' }}
              exit={{ x: -40, opacity: 0, filter: 'blur(6px)' }}
              transition={SPRING.soft}
            >
              <p className="truncate text-[14px] font-semibold leading-tight">
                {title ?? 'Gerade ist es still'}
              </p>
              <p className="truncate text-[12.5px] text-[#f4f2eeb0]">
                {artist ?? 'Such dir im großen Fenster etwas aus'}
              </p>
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="mb-2 mt-auto flex items-center justify-center gap-3">
          <button
            type="button"
            className="mn-button"
            aria-label="Voriger Titel"
            disabled={title === null}
            onClick={() => {
              send('previous');
            }}
          >
            <Glyph name="previous" size={18} />
          </button>
          <motion.button
            type="button"
            className="mn-button"
            aria-label={playing ? 'Pause' : 'Abspielen'}
            disabled={title === null}
            whileTap={{ scale: 0.86 }}
            transition={SPRING.bouncy}
            onClick={() => {
              send('toggle');
            }}
          >
            <Glyph name={playing ? 'pause' : 'play'} size={24} />
          </motion.button>
          <button
            type="button"
            className="mn-button"
            aria-label="Nächster Titel"
            disabled={title === null}
            onClick={() => {
              send('next');
            }}
          >
            <Glyph name="next" size={18} />
          </button>
        </div>
      </motion.main>
    </>
  );
}

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <Mini />
      </MotionConfig>
    </StrictMode>,
  );
}
