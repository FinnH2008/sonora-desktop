import type { NewsRecord, NewsTrack } from './news.js';

const SEEN_KEY = 'sonora.news.seen.v1';
const SHOW_EVENT = 'sonora:show-news';

/** Öffnet die Neuigkeiten von überall, auch aus dem Rahmen der Desktop-App. */
export function showNews(): void {
  window.dispatchEvent(new Event(SHOW_EVENT));
}

export function listenForNews(onShow: () => void): () => void {
  window.addEventListener(SHOW_EVENT, onShow);
  return () => {
    window.removeEventListener(SHOW_EVENT, onShow);
  };
}

/** Größer als 0, wenn `a` neuer ist als `b`. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const step = (left[i] ?? 0) - (right[i] ?? 0);
    if (step !== 0) return step;
  }
  return 0;
}

export interface NewsReader {
  isDesktop: boolean;
  isAdmin: boolean;
  /** Sonora läuft in der App selbst, ohne Server. */
  isStandalone?: boolean;
}

/** Nur, was es hier gibt und was diese Person etwas angeht. */
export function recordsFor(
  records: readonly NewsRecord[],
  { isDesktop, isAdmin, isStandalone = false }: NewsReader,
): NewsRecord[] {
  const fits = ({ only, isForAdmins, needsServer }: NewsTrack) =>
    (only === undefined || (only === 'desktop') === isDesktop) &&
    (isAdmin || !isForAdmins) &&
    !(isStandalone && needsServer);
  return records
    .map((record) => ({
      ...record,
      sideA: record.sideA.filter(fits),
      sideB: record.sideB.filter(fits),
    }))
    .filter(({ sideA, sideB }) => sideA.length + sideB.length > 0);
}

export function tracksOf({ sideA, sideB }: NewsRecord): NewsTrack[] {
  return [...sideA, ...sideB];
}

/** Die neueste Version, zu der es etwas zu erzählen gibt. */
export function newestVersion(records: readonly NewsRecord[]): string | null {
  return records
    .flatMap(tracksOf)
    .reduce<string | null>(
      (newest, { since }) =>
        newest === null || compareVersions(since, newest) > 0 ? since : newest,
      null,
    );
}

/**
 * Neu ist, was nach der zuletzt gesehenen Version kam. Wer die Neuigkeiten
 * noch gar nicht kennt, bekommt die oberste Platte ganz.
 */
export function isFresh(
  track: NewsTrack,
  record: NewsRecord,
  records: readonly NewsRecord[],
  lastSeen: string | null,
): boolean {
  return lastSeen === null
    ? record.version === records[0]?.version
    : compareVersions(track.since, lastSeen) > 0;
}

export interface RecordSide {
  /** Steht vor der Nummer jedes Titels. */
  mark: 'Z' | 'A' | 'B';
  name: string;
  label: string;
  tracks: NewsTrack[];
}

/**
 * Kam seit dem letzten Besuch nur ein Teil der Platte dazu, liegt er als Zugabe
 * obenauf. Niemand soll das Neue zwischen Bekanntem suchen.
 */
export function sidesOf(
  record: NewsRecord,
  records: readonly NewsRecord[],
  lastSeen: string | null,
): RecordSide[] {
  const all = tracksOf(record);
  const fresh = all.filter((track) =>
    isFresh(track, record, records, lastSeen),
  );
  const extra = fresh.length < all.length ? fresh : [];
  const known = (track: NewsTrack) => !extra.includes(track);
  const sides: RecordSide[] = [
    { mark: 'Z', name: 'Zugabe', label: 'Neu für dich', tracks: extra },
    {
      mark: 'A',
      name: 'Seite A',
      label: 'Neu',
      tracks: record.sideA.filter(known),
    },
    {
      mark: 'B',
      name: 'Seite B',
      label: 'Verbessert',
      tracks: record.sideB.filter(known),
    },
  ];
  return sides.filter(({ tracks }) => tracks.length > 0);
}

/**
 * Ganz Neue bekommen den Rundgang; ihnen sagt „neu“ noch nichts. Sie sehen
 * erst, was nach ihnen kommt.
 */
export function decideNews({
  newest,
  lastSeen,
  isNewcomer,
}: {
  newest: string | null;
  lastSeen: string | null;
  isNewcomer: boolean;
}): 'show' | 'remember' | 'nothing' {
  if (newest === null) return 'nothing';
  if (lastSeen === null) return isNewcomer ? 'remember' : 'show';
  return compareVersions(newest, lastSeen) > 0 ? 'show' : 'nothing';
}

type NewsStorage = Pick<Storage, 'getItem' | 'setItem'>;

export function loadSeenVersion(storage: NewsStorage): string | null {
  try {
    const seen = storage.getItem(SEEN_KEY);
    return seen && /^\d+(\.\d+)*$/.test(seen) ? seen : null;
  } catch {
    return null;
  }
}

export function rememberVersion(version: string, storage: NewsStorage): void {
  try {
    storage.setItem(SEEN_KEY, version);
  } catch {
    // Speicher voll oder gesperrt: Dann kommen die Neuigkeiten noch einmal.
  }
}
