import { json } from './http.js';
import type { Library, OutboxEntry } from './library.js';
import type { OfflineCatalog } from './offline-api.js';
import type { ServerLink } from './server-link.js';

function parse(body: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(body ?? '');
    return typeof value === 'object' && value !== null
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const str = (value: unknown): string =>
  typeof value === 'string' ? value : '';

/**
 * Nimmt an, was der Server auch später erfahren darf: gehörte Titel, Stand im
 * Titel, Warteschlange, Favoriten und Sterne. Alles andere ist `null`.
 */
export function acceptOffline(
  record: (entry: Omit<OutboxEntry, 'id'>, slot?: string) => void,
  catalog: OfflineCatalog,
  userId: string,
  method: string,
  path: string,
  body: string | null,
): Response | null {
  const data = parse(body);
  const now = new Date().toISOString();

  if (method === 'POST' && path === '/api/v1/history') {
    record({ method, path, body });
    return json(
      {
        entry: {
          id: `offline-${now}`,
          userId,
          trackId: str(data.trackId),
          playedAt: now,
          completed: data.completed !== false,
          positionMs: Number(data.positionMs) || 0,
          clientName: str(data.clientName) || null,
        },
      },
      201,
    );
  }
  if (method === 'POST' && path === '/api/v1/history/progress') {
    const trackId = str(data.trackId);
    record({ method, path, body }, `progress:${trackId}`);
    return json({
      progress: {
        userId,
        trackId,
        positionMs: Number(data.positionMs) || 0,
        durationMs: Number(data.durationMs) || 0,
        updatedAt: now,
      },
    });
  }
  if (method === 'PUT' && path === '/api/v1/player/state') {
    record({ method, path, body }, 'player-state');
    return json(
      catalog.savePlayerState(userId, {
        currentTrackId: str(data.currentTrackId) || null,
        positionMs: Number(data.positionMs) || 0,
        queueTrackIds: Array.isArray(data.queueTrackIds)
          ? data.queueTrackIds.map(str)
          : [],
        clientName: str(data.clientName) || null,
      }),
    );
  }
  if (method === 'POST' && path === '/api/v1/favorites') {
    const kind = data.entityType;
    if (kind !== 'track' && kind !== 'album' && kind !== 'artist') return null;
    const id = str(data.entityId);
    record({ method, path, body }, `favorite:${kind}:${id}`);
    return json({ favorite: catalog.patchFavorite(kind, id, true, userId) });
  }
  const unstar = /^\/api\/v1\/favorites\/(track|album|artist)\/([^/]+)$/.exec(
    path,
  );
  if (method === 'DELETE' && unstar) {
    const kind = unstar[1] as 'track' | 'album' | 'artist';
    const id = decodeURIComponent(unstar[2] ?? '');
    record({ method, path, body: null }, `favorite:${kind}:${id}`);
    catalog.patchFavorite(kind, id, false, userId);
    return json({ status: 'ok' });
  }
  const rate = /^\/api\/v1\/tracks\/([^/]+)\/rating$/.exec(path);
  if (method === 'PUT' && rate) {
    const trackId = decodeURIComponent(rate[1] ?? '');
    const rating = typeof data.rating === 'number' ? data.rating : null;
    record({ method, path, body }, `rating:${trackId}`);
    return json({ rating: catalog.patchRating(trackId, rating, userId) });
  }
  if (method === 'POST' && path === '/api/v1/tracks/features/batch') {
    return catalog.features(
      Array.isArray(data.trackIds) ? data.trackIds.map(str) : [],
    );
  }
  return null;
}

/** Trägt beim Server nach, was unterwegs passiert ist. */
export async function deliverOutbox(
  library: Library,
  link: ServerLink,
  isCurrent: () => boolean,
): Promise<void> {
  for (const entry of library.listOutbox()) {
    if (!isCurrent()) return;
    try {
      const response = await link.request(entry.path, {
        method: entry.method,
        ...(entry.body === null
          ? {}
          : {
              body: entry.body,
              headers: { 'content-type': 'application/json' },
            }),
      });
      await response.body?.cancel();
      // Abgemeldet oder Server überlastet: später noch einmal. Was der Server
      // sonst ablehnt (etwa einen gelöschten Titel), nimmt er auch dann nicht.
      if (response.status === 401 || response.status === 429) return;
      if (response.status >= 500) return;
    } catch {
      return;
    }
    if (!isCurrent()) return;
    library.removeFromOutbox(entry.id);
  }
}
