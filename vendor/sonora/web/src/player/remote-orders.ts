import {
  MAX_UPNP_QUEUE_TRACKS,
  type RemotePlayerReport,
  type SoundSettings,
  type Track,
  type UpnpRepeatMode,
} from '@sonora/core';
import type { SleepTimerMode } from '../features/player/types.js';
import {
  createQueueItem,
  type QueueItem,
  type QueueState,
  setQueueShuffle,
} from './queue.js';

/** Der Teil der Warteschlange, den andere Geräte sehen und umbauen. */
export interface SharedWindow {
  start: number;
  length: number;
}

/**
 * Lange Warteschlangen gehen nur ausschnittweise auf die Reise. Der Ausschnitt
 * bleibt liegen, solange der laufende Titel darin nicht an den Rand stößt.
 */
export function shareWindow(
  count: number,
  currentIndex: number,
  before: SharedWindow | null,
  limit = MAX_UPNP_QUEUE_TRACKS,
): SharedWindow {
  if (count <= limit) return { start: 0, length: count };
  const margin = Math.floor(limit / 10);
  if (before?.length === limit && before.start + limit <= count) {
    const place = currentIndex - before.start;
    const isInside =
      (place >= margin || before.start === 0) &&
      place >= 0 &&
      place < limit &&
      (place < limit - margin || before.start + limit === count);
    if (isInside) return before;
  }
  const start = Math.max(0, Math.min(currentIndex - margin * 2, count - limit));
  return { start, length: limit };
}

/**
 * Wo steht der laufende Titel in der neuen Liste? Das andere Gerät weiß vom
 * letzten Titelwechsel vielleicht noch nichts, sein `currentIndex` zählt nur,
 * wenn dort derselbe Titel steht. Sonst gewinnt der nächstgelegene, nach vorn.
 */
function findRunning(
  tracks: readonly Track[],
  trackId: string,
  near: number,
): number | null {
  for (let distance = 0; distance < tracks.length; distance += 1) {
    if (tracks[near + distance]?.id === trackId) return near + distance;
    if (tracks[near - distance]?.id === trackId) return near - distance;
  }
  return null;
}

/** Setzt neue Titel in den Ausschnitt ein, ohne den laufenden zu unterbrechen. */
export function rebuildQueue(
  queue: QueueState,
  window: SharedWindow,
  order: {
    tracks: readonly Track[];
    currentIndex: number;
    repeat: UpnpRepeatMode;
    shuffle: boolean;
  },
): QueueState {
  const end = window.start + window.length;
  const running = queue.items[queue.currentIndex];
  const replaced = queue.items.slice(window.start, end);
  const isInside =
    queue.currentIndex >= window.start && queue.currentIndex < end;
  const found =
    running && isInside
      ? findRunning(order.tracks, running.track.id, order.currentIndex)
      : null;
  const reusable = new Map<string, QueueItem[]>();
  for (const item of replaced) {
    if (item === running) continue;
    const same = reusable.get(item.track.id);
    if (same) same.push(item);
    else reusable.set(item.track.id, [item]);
  }
  const placed = order.tracks.map((track, index) => {
    if (index === found && running) return running;
    return reusable.get(track.id)?.shift() ?? createQueueItem(track);
  });
  const items = [
    ...queue.items.slice(0, window.start),
    ...placed,
    ...queue.items.slice(end),
  ];
  // Läuft ein Titel außerhalb des Ausschnitts, bleibt er einfach der laufende.
  const currentIndex =
    !running || isInside
      ? window.start + (found ?? order.currentIndex)
      : queue.currentIndex < window.start
        ? queue.currentIndex
        : queue.currentIndex + placed.length - replaced.length;
  return withModes(
    {
      ...queue,
      items,
      currentIndex,
      upcomingShuffleIndex: null,
    },
    order.repeat,
    order.shuffle,
  );
}

/** Zufall und Wiederholung, der nächste Zufallstitel bleibt wenn möglich. */
export function withModes(
  queue: QueueState,
  repeat: UpnpRepeatMode,
  shuffle: boolean,
): QueueState {
  const isSame =
    queue.shuffle === shuffle &&
    (!shuffle || queue.upcomingShuffleIndex != null);
  return { ...(isSame ? queue : setQueueShuffle(queue, shuffle)), repeat };
}

/** Was dieses Gerät gerade spielt, so wie es die anderen erfahren. */
export interface PlayerSnapshot {
  queue: QueueState;
  stationId: string | null;
  isPlaying: boolean;
  hasRunOut: boolean;
  positionSec: number;
  speed: number;
  volumePercent: number;
  isMuted: boolean;
  sleepMode: SleepTimerMode;
  sleepRemainingSec: number | null;
  sound: SoundSettings;
}

export function describePlayer(
  player: PlayerSnapshot,
  window: SharedWindow,
  revision: string,
): RemotePlayerReport {
  const { queue, stationId } = player;
  const hasQueue =
    stationId === null && queue.items[queue.currentIndex] !== undefined;
  const place = (index: number | null | undefined) =>
    hasQueue &&
    typeof index === 'number' &&
    index >= window.start &&
    index < window.start + window.length
      ? index - window.start
      : null;
  const next = queue.shuffle
    ? queue.upcomingShuffleIndex
    : queue.repeat === 'one'
      ? queue.currentIndex
      : queue.currentIndex + 1 < queue.items.length
        ? queue.currentIndex + 1
        : queue.repeat === 'all'
          ? 0
          : null;
  return {
    transportState: player.isPlaying
      ? 'PLAYING'
      : hasQueue || stationId !== null
        ? 'PAUSED_PLAYBACK'
        : 'NO_MEDIA_PRESENT',
    volume: Math.round(player.volumePercent),
    muted: player.isMuted,
    positionSec: Math.max(0, player.positionSec),
    speed: Math.min(8, Math.max(0.1, player.speed)),
    queueRevision: hasQueue ? revision : null,
    queueIndex: place(queue.currentIndex),
    queueNextIndex: place(next),
    queueEnded: player.hasRunOut,
    repeat: queue.repeat,
    shuffle: queue.shuffle,
    radioStationId: stationId,
    sleepMode: player.sleepMode,
    sleepRemainingSec:
      player.sleepRemainingSec === null
        ? null
        : Math.max(0, Math.round(player.sleepRemainingSec)),
    sound: player.sound,
  };
}
