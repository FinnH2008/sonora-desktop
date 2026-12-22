import { callDesktop } from '../shared/desktop-client.js';
import type { PlayerCommand, PlayerReport } from '../shared/state.js';

type Handler = MediaSessionActionHandler | null;

/**
 * Die Oberfläche meldet dem Browser, was läuft und was die Medientasten tun
 * sollen. Hier hört die App mit, damit auch Infobereich und Taskleiste
 * Bescheid wissen und steuern können.
 */
export function bridgeMediaSession(): (command: PlayerCommand) => void {
  const media = navigator.mediaSession;
  const handlers = new Map<MediaSessionAction, Handler>();
  const setHandler = media.setActionHandler.bind(media);
  media.setActionHandler = (action, handler) => {
    handlers.set(action, handler);
    setHandler(action, handler);
  };

  let last = '';
  const report = () => {
    const state: PlayerReport = {
      title: media.metadata?.title ?? null,
      artist: media.metadata?.artist ?? null,
      playing: media.playbackState === 'playing',
    };
    const next = JSON.stringify(state);
    if (next === last) return;
    last = next;
    void callDesktop('player', { ...state }).catch(() => undefined);
  };
  for (const name of ['metadata', 'playbackState'] as const) {
    const inherited = Object.getOwnPropertyDescriptor(
      MediaSession.prototype,
      name,
    );
    if (!inherited?.get || !inherited.set) continue;
    Object.defineProperty(media, name, {
      configurable: true,
      get: () => inherited.get?.call(media) as unknown,
      set: (value: unknown) => {
        inherited.set?.call(media, value);
        queueMicrotask(report);
      },
    });
  }

  return (command) => {
    const action: MediaSessionAction =
      command === 'next'
        ? 'nexttrack'
        : command === 'previous'
          ? 'previoustrack'
          : media.playbackState === 'playing'
            ? 'pause'
            : 'play';
    handlers.get(action)?.({ action });
  };
}
