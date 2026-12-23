import { AnimatePresence, motion, useTransform } from 'motion/react';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import type { PlayerReport } from '../shared/state.js';
import { Glyph, ResizeGlyph } from './Glyphs.js';
import { playerProgress } from './player-time.js';
import { Record } from './Record.js';
import { usePlayerValue } from './usePlayerProgress.js';

const readProgress = (player: PlayerReport, now: number) =>
  playerProgress(player, now) ?? 0;

/** Was gerade läuft, mitten in der Titelleiste. */
export function NowPlaying({
  player,
  onAction,
}: {
  player: PlayerReport;
  onAction: (route: string, body?: Record<string, unknown>) => void;
}) {
  const progress = usePlayerValue(player, readProgress);
  const width = useTransform(progress, (value) => `${String(value * 100)}%`);
  const { title, artist, cover, playing } = player;
  return (
    <AnimatePresence>
      {title === null ? null : (
        <motion.div
          className="np"
          initial={{ y: -40, x: '-50%', scale: 0.7 }}
          animate={{ y: 0, x: '-50%', scale: 1 }}
          exit={{ y: -40, x: '-50%', scale: 0.7 }}
          transition={SPRING.bouncy}
        >
          <Record cover={cover} playing={playing} className="np-record" />
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={title}
              className="np-title"
              initial={{ y: 14, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: -14, opacity: 0 }}
              transition={SPRING.soft}
            >
              {title}
              {artist ? <span> {artist}</span> : null}
            </motion.span>
          </AnimatePresence>
          <button
            type="button"
            aria-label={playing ? 'Pause' : 'Abspielen'}
            onClick={() => {
              onAction('command', { command: 'toggle' });
            }}
          >
            <Glyph name={playing ? 'pause' : 'play'} size={13} />
          </button>
          <button
            type="button"
            aria-label="Kleiner Plattenspieler"
            title="Kleiner Plattenspieler auf dem Schreibtisch"
            onClick={() => {
              onAction('window/mini');
            }}
          >
            <ResizeGlyph />
          </button>
          <motion.span className="np-line" style={{ width }} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
