import type {
  CollectionView,
  DesktopState,
  LocalState,
} from '../shared/state.js';

const number = new Intl.NumberFormat('de', { maximumFractionDigits: 1 });

export function formatBytes(bytes: number): string {
  if (bytes < 1_000_000) return `${number.format(Math.round(bytes / 1000))} KB`;
  if (bytes < 1_000_000_000) {
    return `${number.format(Math.round(bytes / 1_000_000))} MB`;
  }
  return `${number.format(bytes / 1_000_000_000)} GB`;
}

export function formatTracks(count: number): string {
  return count === 1 ? '1 Titel' : `${number.format(count)} Titel`;
}

export function isLoading(view: CollectionView): boolean {
  return view.done + view.failed < view.total;
}

/** Eine Zeile zum Stand einer Sammlung. */
export function describeCollection(
  view: CollectionView,
  state: Pick<DesktopState, 'transfer' | 'connection'>,
): string {
  if (isLoading(view)) {
    const count = `${String(view.done)} von ${formatTracks(view.total)}`;
    if (state.connection !== 'online') {
      return `${count}, weiter geht es mit Verbindung`;
    }
    return state.transfer.paused
      ? `${count}, angehalten`
      : `${count}, wird geladen`;
  }
  const size = `${formatTracks(view.done)}, ${formatBytes(view.bytes)}`;
  if (view.failed === 0) return size;
  return `${size}. ${formatTracks(view.failed)} ${view.failed === 1 ? 'fehlt' : 'fehlen'}`;
}

/** Der Anteil aller Sammlungen, die gerade laden; `null`, wenn nichts lädt. */
export function overallProgress(
  collections: readonly CollectionView[],
): number | null {
  const loading = collections.filter(isLoading);
  if (loading.length === 0) return null;
  const total = loading.reduce((sum, view) => sum + view.total, 0);
  const done = loading.reduce(
    (sum, view) => sum + view.progress * view.total,
    0,
  );
  return total === 0 ? null : done / total;
}

/** Wo die Oberfläche eine Sammlung zeigt. */
export function collectionHash(view: CollectionView): string {
  if (view.kind === 'playlist') {
    return `#/playlists/${encodeURIComponent(view.id)}`;
  }
  if (view.kind === 'favorites') return '#/favorites';
  return view.albumId
    ? `#/albums/${encodeURIComponent(view.albumId)}`
    : '#/albums';
}

/** Der Stand beim Einlesen der Musikordner in einem Satz. */
export function describeScan(scan: LocalState['scan']): string {
  if (scan.running) {
    return scan.total === 0
      ? 'Sucht nach Musik …'
      : `Liest ${scan.done.toLocaleString('de')} von ${formatTracks(scan.total)}`;
  }
  if (scan.skipped > 0) {
    return `${scan.skipped.toLocaleString('de')} ${scan.skipped === 1 ? 'Datei hat' : 'Dateien haben'} ein Format, das die App nicht spielen kann`;
  }
  return 'Neue Musik in diesen Ordnern erscheint von selbst.';
}
