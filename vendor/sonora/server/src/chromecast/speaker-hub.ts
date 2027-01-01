/** Legt UPnP-Lautsprecher und Cast-Geräte in eine gemeinsame Liste. */
import type { UpnpControlPoint } from '../upnp-control-point.js';
import { CAST_ID_PREFIX, CAST_LOCATION_PREFIX } from './control-point.js';

export function createSpeakerHub(
  upnp: UpnpControlPoint,
  cast: UpnpControlPoint,
): UpnpControlPoint {
  const of = (id: string): UpnpControlPoint =>
    id.startsWith(CAST_ID_PREFIX) ? cast : upnp;
  const merged = (): ReturnType<UpnpControlPoint['listRenderers']> => {
    const a = upnp.listRenderers();
    const b = cast.listRenderers();
    return {
      renderers: [...a.renderers, ...b.renderers].sort((x, y) =>
        x.friendlyName.localeCompare(y.friendlyName),
      ),
      lastScanAt: a.lastScanAt ?? b.lastScanAt,
    };
  };
  return {
    listRenderers: merged,
    async discoverRenderers() {
      await Promise.allSettled([
        upnp.discoverRenderers(),
        cast.discoverRenderers(),
      ]);
      return merged();
    },
    registerRendererByLocation(location, hint) {
      return (
        location.startsWith(CAST_LOCATION_PREFIX) ? cast : upnp
      ).registerRendererByLocation(location, hint);
    },
    getRendererLocation: (id) => of(id).getRendererLocation(id),
    getStatus: (id) => of(id).getStatus(id),
    castMedia: (id, payload) => of(id).castMedia(id, payload),
    castQueue: (id, items, autoPlay, options) =>
      of(id).castQueue(id, items, autoPlay, options),
    updateQueue: (id, items, options) => of(id).updateQueue(id, items, options),
    getQueue: (id) => of(id).getQueue(id),
    sendCommand: (id, command) => of(id).sendCommand(id, command),
    close() {
      upnp.close();
      cast.close();
    },
  };
}
