import { callDesktop } from '../shared/desktop-client.js';

/**
 * Ersetzt `player/offline-cache` der Weboberfläche: In der App lädt der
 * Hauptprozess die Titel und legt sie als Dateien auf der Platte ab.
 */

export interface OfflineCollection {
  kind: 'album' | 'playlist';
  id: string;
}

async function take(kind: string, id: string): Promise<number> {
  try {
    const { saved } = await callDesktop<{ saved: number }>('collections/add', {
      kind,
      id,
      wait: true,
    });
    return saved;
  } catch {
    return 0;
  }
}

export function isOfflineCacheSupported(): boolean {
  return true;
}

export async function cacheTrackOffline(trackId: string): Promise<boolean> {
  return (await take('track', trackId)) > 0;
}

export function cacheCollectionOffline(
  collection: OfflineCollection,
): Promise<number> {
  return take(collection.kind, collection.id);
}

export async function removeTrackOffline(trackId: string): Promise<void> {
  await callDesktop('tracks/remove', { id: trackId }).catch(() => undefined);
}

export async function listOfflineTrackIds(): Promise<Set<string>> {
  try {
    const response = await fetch('/__desktop/offline-tracks');
    const { ids } = (await response.json()) as { ids: string[] };
    return new Set(ids);
  } catch {
    return new Set();
  }
}

/** Gepackte Titel liefert der Vermittler unter der normalen Adresse aus. */
export function findOfflineStreamUrl(): Promise<string | null> {
  return Promise.resolve(null);
}
