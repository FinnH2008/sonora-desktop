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
  let placeTitle: string | null = null;
  let place: { position: number; duration: number; at: number } | null = null;
  const setPosition = media.setPositionState.bind(media);
  media.setPositionState = (state) => {
    setPosition(state);
    place = state?.duration
      ? {
          position: state.position ?? 0,
          duration: state.duration,
          at: Date.now(),
        }
      : null;
    queueMicrotask(report);
  };
  function report() {
    const title = media.metadata?.title ?? null;
    // Ein neuer Titel meldet seine Zeit gleich selbst; bis dahin gilt keine.
    if (title !== placeTitle) {
      placeTitle = title;
      if (place && Date.now() - place.at > 1000) place = null;
    }
    const state: PlayerReport = {
      title,
      artist: media.metadata?.artist ?? null,
      album: media.metadata?.album ?? null,
      cover: media.metadata?.artwork[0]?.src ?? null,
      playing: media.playbackState === 'playing',
      position: place?.position ?? null,
      duration: place?.duration ?? null,
      at: place?.at ?? 0,
    };
    const next = JSON.stringify(state);
    if (next === last) return;
    last = next;
    void callDesktop('player', { ...state }).catch(() => undefined);
  }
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

  cutOnJump();
  return (command) => {
    const action: MediaSessionAction =
      command === 'next'
        ? 'nexttrack'
        : command === 'previous'
          ? 'previoustrack'
          : media.playbackState === 'playing'
            ? 'pause'
            : 'play';
    const handler = handlers.get(action);
    if (handler) {
      handler({ action });
      return;
    }
    // Vorgelesenes hat keinen nächsten Titel, da springen die Tasten ein Stück.
    const skip: MediaSessionAction =
      command === 'next' ? 'seekforward' : 'seekbackward';
    if (command !== 'toggle') handlers.get(skip)?.({ action: skip });
  };
}

/** So nah am Ende gilt ein Wechsel als natürliches Ausklingen. */
const FADE_OUT_SECONDS = 15;

/**
 * AirPlay-Lautsprecher haben zwei Sekunden Ton im Vorrat. Wer springt oder
 * weiterschaltet, will den Rest nicht mehr hören. Läuft ein Titel dagegen
 * einfach zu Ende, muss der Vorrat ausspielen.
 */
function cutOnJump(): void {
  const isEarly = ({ duration, currentTime, ended }: HTMLMediaElement) =>
    !ended && !(duration - currentTime < FADE_OUT_SECONDS);
  const cut = (event: Event) => {
    const { target } = event;
    if (!(target instanceof HTMLMediaElement)) return;
    if (event.type === 'seeking' ? target.paused : !isEarly(target)) return;
    void callDesktop('speakers/cut').catch(() => undefined);
  };
  document.addEventListener('pause', cut, true);
  document.addEventListener('seeking', cut, true);
}
