import type {
  InternetRadioStation,
  RemotePlayerOrder,
  SoundSettings,
  Track,
  UpnpCommandRequest,
  UpnpRepeatMode,
} from '@sonora/core';
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { sonoraApi } from '../client.js';
import { speakerOffer } from '../utils/speaker-offer.js';
import type { QueueState } from './queue.js';
import { openRemoteLink } from './remote-link.js';
import {
  describePlayer,
  type PlayerSnapshot,
  rebuildQueue,
  type SharedWindow,
  shareWindow,
  withModes,
} from './remote-orders.js';

/** So lange braucht React höchstens, bis ein Auftrag im Player steht. */
const SETTLE_MS = 90;
/** Weicht die Stelle im Lied stärker ab als gedacht, wurde gespult. */
const JUMP_SEC = 1.5;
const HEARTBEAT_MS = 15_000;
/** So lange nach dem letzten Auftrag gilt das andere Gerät als Fernbedienung. */
const SENDER_MS = 45_000;

/** Was ein fremder Auftrag am Player auslösen kann. */
export interface RemoteActions {
  /** Neue Musik von außen: Party verlassen, Überblendung beenden. */
  start: (music: {
    queue: QueueState;
    positionSec: number;
    autoPlay: boolean;
  }) => void;
  /** Ändert die Warteschlange, ohne den laufenden Titel zu stören. */
  setQueue: (queue: QueueState) => void;
  playStation: (station: InternetRadioStation) => void;
  play: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  jump: (index: number) => void;
  seek: (seconds: number) => void;
  setVolume: (percent: number) => void;
  setMuted: (isMuted: boolean) => void;
  sleep: (option: number | 'off' | 'end-of-track') => void;
  setSound: (sound: SoundSettings) => void;
  toQueue: (
    tracks: readonly Track[],
    index: number,
    modes: { repeat: UpnpRepeatMode; shuffle: boolean },
  ) => QueueState;
}

export interface RemoteSender {
  name: string;
  /** Zählt mit jedem Auftrag hoch, damit die Oberfläche kurz aufleuchten kann. */
  count: number;
}

interface Shared {
  window: SharedWindow;
  ids: string;
  revision: string;
}

/**
 * Macht dieses Gerät zum Lautsprecher für die anderen des Kontos: hört auf
 * Aufträge, führt sie am Player aus und erzählt, was gerade läuft.
 */
export function useRemoteOrders({
  isBlocked,
  readPlayer,
  actions,
}: {
  /** Steuert dieser Player selbst gerade ein anderes Sonora? */
  isBlocked: boolean;
  readPlayer: RefObject<(() => PlayerSnapshot) | null>;
  actions: RefObject<RemoteActions | null>;
}): { sender: RemoteSender | null; tellOthers: () => void } {
  const offer = useSyncExternalStore(
    speakerOffer.subscribe,
    speakerOffer.read,
    speakerOffer.read,
  );
  const [sender, setSender] = useState<RemoteSender | null>(null);
  const tellRef = useRef<(() => void) | null>(null);
  const id = offer?.id ?? null;
  const name = offer?.name ?? '';

  useEffect(() => {
    if (!id || isBlocked) return undefined;
    let tellTimer = 0;
    let senderTimer = 0;
    let shared: Shared | null = null;
    let sentRevision: string | null = null;
    let told = { positionSec: 0, atMs: 0, speed: 0 };
    let revisions = 0;
    const birth = Date.now().toString(36);

    /** Der Ausschnitt der Warteschlange, den die anderen gerade kennen. */
    const share = (queue: QueueState): Shared => {
      const window = shareWindow(
        queue.items.length,
        queue.currentIndex,
        shared?.window ?? null,
      );
      const ids = queue.items
        .slice(window.start, window.start + window.length)
        .map(({ track }) => track.id)
        .join(' ');
      if (shared?.ids !== ids || shared.window.start !== window.start) {
        revisions += 1;
        shared = { window, ids, revision: `${birth}-${String(revisions)}` };
      }
      return shared;
    };

    const report = async (answers: string | undefined): Promise<void> => {
      const player = readPlayer.current?.();
      if (!player) return;
      const { window, ids, revision } = share(player.queue);
      const state = describePlayer(player, window, revision);
      const queue = { revision, trackIds: ids ? ids.split(' ') : [] };
      const isKnown = sentRevision === revision;
      told = {
        positionSec: state.positionSec,
        atMs: Date.now(),
        speed: player.isPlaying ? state.speed : 0,
      };
      const send = (withQueue: boolean) =>
        sonoraApi.reportRemotePlayer(id, {
          ...state,
          ...(answers ? { answers } : {}),
          ...(withQueue && state.queueRevision !== null ? { queue } : {}),
        });
      try {
        const { needsQueue } = await send(!isKnown);
        if (needsQueue) await send(true);
        sentRevision = state.queueRevision;
      } catch (error) {
        // Beim nächsten Versuch geht alles noch einmal hinüber.
        sentRevision = null;
        throw error;
      }
    };

    const carryOut = (order: RemotePlayerOrder) => {
      const player = readPlayer.current?.();
      const act = actions.current;
      if (!player || !act) return;
      // Stellen im Auftrag beziehen sich auf das, was zuletzt gemeldet wurde.
      const { window } = shared ?? share(player.queue);
      switch (order.type) {
        case 'queue':
          act.start({
            queue: act.toQueue(order.tracks, order.startIndex, order),
            positionSec: order.positionSec,
            autoPlay: order.autoPlay,
          });
          return;
        case 'update':
          act.setQueue(rebuildQueue(player.queue, window, order));
          return;
        case 'radio':
          act.playStation(order.station);
          return;
        case 'command':
          obey(order.command, act, player, window);
      }
    };

    const link = openRemoteLink({
      createSource: () =>
        new EventSource(sonoraApi.getRemoteOrdersUrl({ id, name }), {
          withCredentials: true,
        }),
      report,
      onHello: () => {
        sentRevision = null;
      },
      onOrder: (message) => {
        carryOut(message.order);
        window.setTimeout(() => void link.tell(message.id), SETTLE_MS);
        setSender((before) => ({
          name: message.from,
          count: (before?.count ?? 0) + 1,
        }));
        window.clearTimeout(senderTimer);
        senderTimer = window.setTimeout(() => {
          setSender(null);
        }, SENDER_MS);
      },
    });
    const tellSoon = () => {
      window.clearTimeout(tellTimer);
      tellTimer = window.setTimeout(() => void link.tell(), SETTLE_MS);
    };

    // Spulen meldet kein Zustand, die Uhr verrät es.
    const watch = window.setInterval(() => {
      const player = link.isOpen() ? readPlayer.current?.() : null;
      if (!player) return;
      const passed = Date.now() - told.atMs;
      const expected = told.positionSec + (passed / 1000) * told.speed;
      if (
        Math.abs(player.positionSec - expected) > JUMP_SEC ||
        (player.isPlaying && passed > HEARTBEAT_MS)
      ) {
        void link.tell();
      }
    }, 1000);
    const leave = () => {
      if (link.isOpen()) {
        void sonoraApi.closeRemotePlayer(id).catch(() => undefined);
      }
    };

    tellRef.current = tellSoon;
    window.addEventListener('pagehide', leave);
    return () => {
      tellRef.current = null;
      window.removeEventListener('pagehide', leave);
      window.clearInterval(watch);
      window.clearTimeout(tellTimer);
      window.clearTimeout(senderTimer);
      leave();
      link.close();
      setSender(null);
    };
  }, [actions, id, isBlocked, name, readPlayer]);

  const tellOthers = useCallback(() => {
    tellRef.current?.();
  }, []);
  return { sender, tellOthers };
}

function obey(
  command: UpnpCommandRequest,
  act: RemoteActions,
  player: PlayerSnapshot,
  window: SharedWindow,
): void {
  switch (command.command) {
    case 'play':
      act.play();
      return;
    case 'pause':
    case 'stop':
    case 'release':
      // Zieht die Musik auf das andere Gerät um, bleibt sie hier nur stehen.
      act.pause();
      return;
    case 'next':
      act.next();
      return;
    case 'previous':
      act.previous();
      return;
    case 'seek':
      act.seek(command.positionSec);
      return;
    case 'volume':
      act.setVolume(command.volume);
      return;
    case 'mute':
      act.setMuted(command.muted);
      return;
    case 'jump':
      act.jump(window.start + command.index);
      return;
    case 'mode':
      act.setQueue(withModes(player.queue, command.repeat, command.shuffle));
      return;
    case 'sleep':
      act.sleep(
        command.mode === 'timed' ? (command.minutes ?? 30) : command.mode,
      );
      return;
    case 'sound':
      act.setSound(command.sound);
  }
}
