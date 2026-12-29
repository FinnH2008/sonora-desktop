import type { UpnpRendererDevice, UpnpRendererStatus } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { sonoraApi } from '../../client.js';
import { isSonoraApp } from '../../player/useRemoteSound.js';
import { speakerOffer } from '../../utils/speaker-offer.js';

const LOOK_EVERY_MS = 10_000;
const TRACK_URI = 'sonora:track:';

export interface PlayingElsewhere {
  device: UpnpRendererDevice;
  status: UpnpRendererStatus;
}

/** Der Titel, den ein anderes Sonora spielt, für sein Cover. */
export function readRemoteTrackId(
  status: Pick<UpnpRendererStatus, 'currentUri'> | null,
): string | null {
  const uri = status?.currentUri ?? '';
  return uri.startsWith(TRACK_URI)
    ? decodeURIComponent(uri.slice(TRACK_URI.length))
    : null;
}

async function lookAround(): Promise<PlayingElsewhere | null> {
  const { renderers } = await sonoraApi.listUpnpRenderers();
  const ownId = speakerOffer.read()?.id;
  const seen = await Promise.all(
    renderers
      .filter((device) => isSonoraApp(device) && device.id !== ownId)
      .map(async (device) => ({
        device,
        status: await sonoraApi
          .getUpnpRendererStatus(device.id)
          .catch(() => null),
      })),
  );
  for (const { device, status } of seen) {
    if (status?.transportState === 'PLAYING') return { device, status };
  }
  return null;
}

/**
 * Läuft auf einem anderen Sonora dieses Kontos Musik? Gefragt wird nur, solange
 * hier Ruhe ist und jemand hinsieht.
 */
export function usePlayingElsewhere(isIdle: boolean): PlayingElsewhere | null {
  const { data } = useQuery({
    queryKey: ['playing-elsewhere'],
    queryFn: lookAround,
    enabled: isIdle,
    refetchInterval: LOOK_EVERY_MS,
    refetchOnWindowFocus: 'always',
    staleTime: 0,
    retry: false,
  });
  return isIdle ? (data ?? null) : null;
}
