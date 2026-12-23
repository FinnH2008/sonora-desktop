import { useMotionValue } from 'motion/react';
import { useEffect } from 'react';
import type { PlayerReport } from '../shared/state.js';

/** Rechnet einen Wert zweimal je Sekunde neu, solange Musik läuft. */
export function usePlayerValue(
  player: PlayerReport,
  read: (player: PlayerReport, now: number) => number,
) {
  const value = useMotionValue(read(player, Date.now()));
  useEffect(() => {
    const update = () => {
      value.set(read(player, Date.now()));
    };
    update();
    if (!player.playing) return;
    const timer = setInterval(update, 500);
    return () => {
      clearInterval(timer);
    };
  }, [player, read, value]);
  return value;
}
