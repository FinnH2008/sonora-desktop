import { usePlayer } from '../../player/PlayerContext.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { planTrackCast } from './remote-actions.js';
import type { PendingCastTarget } from './UpnpCastContext.js';

export interface Sendable {
  target: PendingCastTarget;
  title: string;
  hint: string;
  coverSrc: string | null;
}

/** Was gerade im Player liegt, fertig zum Schicken an ein Gerät. */
export function useSendable(): Sendable | null {
  const { activeRadioStation, currentItem, queue } = usePlayer();
  if (activeRadioStation) {
    return {
      target: {
        kind: 'radio',
        stationId: activeRadioStation.id,
        label: activeRadioStation.name,
      },
      title: activeRadioStation.name,
      hint: 'Radio',
      coverSrc: activeRadioStation.faviconUrl ?? null,
    };
  }
  if (!currentItem) return null;
  const { track } = currentItem;
  const plan = planTrackCast(
    track.id,
    queue.items.map((item) => item.track.id),
    queue.currentIndex,
  );
  const more = plan.kind === 'queue' ? plan.trackIds.length - 1 : 0;
  return {
    target:
      plan.kind === 'queue'
        ? { kind: 'queue', trackIds: plan.trackIds, label: track.title }
        : { kind: 'track', trackId: plan.trackId, label: track.title },
    title: track.title,
    hint:
      more === 0
        ? (currentItem.artistCredit ?? 'Unbekannter Künstler')
        : more === 1
          ? 'und der nächste Titel'
          : `und die nächsten ${String(more)} Titel`,
    coverSrc: trackCoverUrl(track, '128'),
  };
}
