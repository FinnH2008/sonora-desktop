import { useMemo, useSyncExternalStore } from 'react';

/** Seiten von Kopfkino, dem zweiten Raum der App. */
export type RoomRoute =
  | { page: 'start' | 'shelf' | 'podcasts' | 'player' }
  | { page: 'search'; tab: SearchTab }
  | { page: 'book' | 'podcast'; id: string };

export type SearchTab = 'podcasts' | 'books';

const ROOT = '#/kopfkino';
const CHANGED = 'sonora:room';
const MUSIC_HOME = '#/overview';

export function parseRoomHash(hash: string): RoomRoute | null {
  const path = hash.split('?')[0] ?? '';
  if (path !== ROOT && !path.startsWith(`${ROOT}/`)) return null;
  const [page, detail] = path
    .slice(ROOT.length + 1)
    .split('/')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return '';
      }
    });
  if ((page === 'book' || page === 'podcast') && detail) {
    return { page, id: detail };
  }
  if (page === 'search') {
    return { page, tab: detail === 'books' ? 'books' : 'podcasts' };
  }
  return {
    page:
      page === 'shelf' || page === 'podcasts' || page === 'player'
        ? page
        : 'start',
  };
}

export function encodeRoomHash(route: RoomRoute): string {
  if (route.page === 'start') return ROOT;
  if ('id' in route) {
    return `${ROOT}/${route.page}/${encodeURIComponent(route.id)}`;
  }
  return route.page === 'search'
    ? `${ROOT}/search/${route.tab}`
    : `${ROOT}/${route.page}`;
}

const currentHash = () =>
  typeof window === 'undefined' ? '' : window.location.hash;

export const isRoomOpen = (): boolean => parseRoomHash(currentHash()) !== null;

/** Seiten bis zur Musik; steht im Verlauf, damit auch „Zurück“ stimmt. */
export function roomDepth(): number {
  const state: unknown = window.history.state;
  return state !== null &&
    typeof state === 'object' &&
    'kopfkino' in state &&
    typeof state.kopfkino === 'number'
    ? state.kopfkino
    : 0;
}

function subscribe(listener: () => void): () => void {
  const events = ['hashchange', 'popstate', CHANGED];
  for (const event of events) window.addEventListener(event, listener);
  return () => {
    for (const event of events) window.removeEventListener(event, listener);
  };
}

export const useIsRoomOpen = (): boolean =>
  useSyncExternalStore(subscribe, isRoomOpen, () => false);

/** Die offene Seite des Raums, `null` in der Musik. */
export function useRoomRoute(): RoomRoute | null {
  const hash = useSyncExternalStore(
    subscribe,
    () => (isRoomOpen() ? currentHash() : ''),
    () => '',
  );
  return useMemo(() => parseRoomHash(hash), [hash]);
}

function show(hash: string, depth: number, isReplacing = false): void {
  const state = { kopfkino: depth };
  if (isReplacing) window.history.replaceState(state, '', hash);
  else window.history.pushState(state, '', hash);
  window.dispatchEvent(new Event(CHANGED));
}

export function goTo(
  route: RoomRoute,
  options: { isReplacing?: boolean } = {},
): void {
  const hash = encodeRoomHash(route);
  if (hash === currentHash()) return;
  const isReplacing = options.isReplacing ?? false;
  show(hash, roomDepth() + (isReplacing ? 0 : 1), isReplacing);
}

/** Der Weg aus der Musik hinein. */
export const openRoom = (route: RoomRoute = { page: 'start' }): void => {
  goTo(route);
};

/** Eine Seite zurück, aber nie unbemerkt hinaus in die Musik. */
export function goBack(fallback: RoomRoute): void {
  if (roomDepth() > 1) window.history.back();
  else goTo(fallback, { isReplacing: true });
}

/** Zurück zur Musik, genau dahin, wo man war. */
export function leaveRoom(): void {
  const depth = roomDepth();
  if (depth > 0) {
    // Eine Adresse von Hand oder ein Lesezeichen kennt den Weg hinaus nicht.
    window.addEventListener(
      'popstate',
      () => {
        if (isRoomOpen()) leaveRoom();
      },
      { once: true },
    );
    window.history.go(-depth);
    return;
  }
  window.history.replaceState(null, '', MUSIC_HOME);
  window.dispatchEvent(new Event(CHANGED));
}
