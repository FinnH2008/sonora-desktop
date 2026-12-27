import type { Track } from '@sonora/core';

/** Musik, die auf eine CD soll. */
export interface DiscRequest {
  title: string;
  /** Zweite Zeile auf der Hülle, etwa der Künstler. */
  subtitle: string;
  tracks: readonly Track[];
}

/**
 * Bringt Musik zum Brenntisch. Ein Browser kommt an kein Laufwerk, dort steht
 * hier nichts und der Menüpunkt fehlt. Die Desktop-App tauscht dieses Modul aus.
 */
export const burnDisc: ((request: DiscRequest) => void) | null = null;
