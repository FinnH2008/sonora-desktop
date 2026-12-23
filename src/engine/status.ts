import fs from 'node:fs';
import path from 'node:path';
import type { SonoraRuntime } from '../../vendor/sonora/server/src/runtime.js';
import { scanCount } from '../../vendor/sonora/web/src/features/admin/admin-model.js';
import type { EngineStatus } from '../shared/engine.js';
import type { CollectionView, LocalState } from '../shared/state.js';

/** So viele Alben stehen im Regal, die neuesten zuerst. */
const SHELF_ALBUMS = 24;

async function isMissing(folder: string): Promise<boolean> {
  try {
    await fs.promises.access(folder);
    return false;
  } catch {
    return true;
  }
}

function describeScan({
  repos,
  scanManager,
  enrichmentManager,
}: SonoraRuntime): LocalState['scan'] {
  const libraries = repos.libraries.listLibraries();
  const lastAt =
    libraries
      .map(({ lastScannedAt }) => lastScannedAt)
      .filter((value) => value !== null)
      .sort()
      .at(-1) ?? null;
  const running = libraries
    .map(({ id }) => scanManager.getProgress(id))
    .filter((progress) => progress?.status === 'running');
  if (running.length > 0) {
    const counts = running.map((item) => (item ? scanCount(item) : null));
    const isCounting = counts.some((item) => item?.total === null);
    return {
      running: true,
      done: counts.reduce((sum, item) => sum + (item?.done ?? 0), 0),
      total: isCounting
        ? 0
        : counts.reduce((sum, item) => sum + (item?.total ?? 0), 0),
      lastAt,
    };
  }
  // Erst kommen die Dateien, dann ihre Angaben und Cover.
  const {
    running: isReading,
    progress,
    ...counts
  } = enrichmentManager.getStatus();
  return {
    running: isReading && counts.discoveredCount > 0,
    done: progress?.done ?? counts.enrichedCount + counts.failedCount,
    total: progress?.total ?? counts.totalActiveTracks,
    lastAt,
  };
}

function newestAlbums({ db }: SonoraRuntime): CollectionView[] {
  const rows = db
    .prepare<
      [number],
      {
        id: string;
        title: string;
        artist: string | null;
        tracks: number;
        bytes: number;
      }
    >(
      `SELECT a.id, a.title, ar.name AS artist, COUNT(t.id) AS tracks,
              SUM(t.file_size_bytes) AS bytes
       FROM albums a
       JOIN tracks t ON t.album_id = a.id AND t.deleted_at IS NULL
       JOIN libraries l ON l.id = t.library_id AND l.is_enabled = 1
       LEFT JOIN artists ar ON ar.id = a.album_artist_id
       GROUP BY a.id
       ORDER BY a.created_at DESC, a.title
       LIMIT ?`,
    )
    .all(SHELF_ALBUMS);
  return rows.map(({ id, title, artist, tracks, bytes }) => ({
    kind: 'album',
    id,
    title,
    subtitle: artist ?? '',
    coverId: id,
    albumId: id,
    total: tracks,
    done: tracks,
    failed: 0,
    progress: 1,
    bytes,
  }));
}

/** Alles, was Regal, Titelleiste und Einstellungen über die Musik wissen. */
export async function describeMusic(
  runtime: SonoraRuntime,
): Promise<EngineStatus> {
  const summaries = new Map(
    runtime.repos.libraries
      .listPublicLibrarySummaries()
      .map((summary) => [summary.id, summary.trackCount]),
  );
  const folders = await Promise.all(
    runtime.repos.libraries.listLibraries().map(async (library) => ({
      path: library.rootPath,
      name: path.basename(library.rootPath) || library.rootPath,
      missing: await isMissing(library.rootPath),
      trackCount: summaries.get(library.id) ?? 0,
    })),
  );
  const sums = runtime.db
    .prepare<[], { tracks: number; bytes: number | null }>(
      `SELECT COUNT(*) AS tracks, SUM(file_size_bytes) AS bytes
       FROM tracks WHERE deleted_at IS NULL`,
    )
    .get();
  return {
    local: { folders, scan: describeScan(runtime), broken: false },
    collections: newestAlbums(runtime),
    storage: { trackCount: sums?.tracks ?? 0, usedBytes: sums?.bytes ?? 0 },
  };
}
