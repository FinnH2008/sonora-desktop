/** Server limit for `POST /api/v1/upnp/renderers/{id}/cast-queue`. */
export const MAX_CAST_QUEUE_TRACKS = 200;

export type TrackCastPlan =
  { kind: 'track'; trackId: string } | { kind: 'queue'; trackIds: string[] };

/**
 * Casting a title that sits in the local queue hands the device the rest of the
 * queue too, so Sonora can continue on the device after this title ends.
 */
export function planTrackCast(
  trackId: string,
  queueTrackIds: readonly string[],
  queueIndex: number,
): TrackCastPlan {
  const startIndex =
    queueTrackIds[queueIndex] === trackId
      ? queueIndex
      : queueTrackIds.indexOf(trackId);
  if (startIndex < 0) {
    return { kind: 'track', trackId };
  }
  const trackIds = queueTrackIds.slice(
    startIndex,
    startIndex + MAX_CAST_QUEUE_TRACKS,
  );
  return trackIds.length > 1
    ? { kind: 'queue', trackIds }
    : { kind: 'track', trackId };
}

export interface LatestValueSender<T> {
  push(value: T): void;
}

/**
 * Sends only the newest value while a request is in flight. Keyboard or wheel
 * volume steps therefore never get lost or pile up on slow LAN devices.
 */
export function createLatestValueSender<T>(
  /** `hasNewer()` tells whether a newer value is waiting, so stale replies can be ignored. */
  send: (value: T, hasNewer: () => boolean) => Promise<unknown>,
  onError: (err: unknown) => void,
): LatestValueSender<T> {
  let inFlight = false;
  let pending: { value: T } | null = null;

  const run = (value: T): void => {
    inFlight = true;
    send(value, () => pending !== null)
      .catch(onError)
      .finally(() => {
        inFlight = false;
        if (pending) {
          const next = pending.value;
          pending = null;
          run(next);
        }
      });
  };

  return {
    push(value) {
      if (inFlight) {
        pending = { value };
        return;
      }
      run(value);
    },
  };
}

/** Local playback pauses when the music moves to a UPnP device (see PlayerContext). */
export function pauseLocalPlaybackForCast(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('sonora:pause-local-for-cast'));
  }
}
