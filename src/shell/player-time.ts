import type { PlayerReport } from '../shared/state.js';

/** Wie weit der Titel gerade ist, 0 bis 1; `null` ohne Anfang und Ende. */
export function playerProgress(
  player: PlayerReport,
  now: number,
): number | null {
  const { position, duration, playing, at } = player;
  if (position === null || !duration) return null;
  const passed = playing ? Math.max(0, now - at) / 1000 : 0;
  return Math.min(1, Math.max(0, (position + passed) / duration));
}

/** Über der Platte: von der Einlaufrille außen bis zur Auslaufrille innen. */
const ARM = { rest: -8, start: 14, end: 35 } as const;

/** Der Winkel des Tonarms. Ohne Zeitangabe liegt er in der Mitte der Platte. */
export function armAngle(player: PlayerReport, now: number): number {
  if (player.title === null) return ARM.rest;
  const progress = playerProgress(player, now) ?? 0.5;
  return ARM.start + (ARM.end - ARM.start) * progress;
}
