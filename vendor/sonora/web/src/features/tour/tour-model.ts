export type TourStage =
  /** Normale Seiten, Player und Blätter geschlossen. */
  'pages' | 'player' | 'lyrics' | 'lab' | 'more';

export type TourPage = 'overview' | 'albums' | 'search';

export interface TourStep {
  id: string;
  title: string;
  text: string;
  /** Wert von data-tour am gezeigten Element; ohne steht die Karte mittig. */
  target?: string;
  stage: TourStage;
  page?: TourPage;
  /** Statt „Weiter“: spielt etwas an, damit es im Player etwas zu sehen gibt. */
  playsMusic?: boolean;
}

export interface TourSituation {
  hasMusic: boolean;
  /** Es liegt ein Titel im Player, kein Radio. */
  hasTrack: boolean;
  isAdmin: boolean;
  /** Fenster-App ohne Server: keine Party, keine Verwaltung von Konten. */
  isStandalone: boolean;
}

/** Die Schritte richten sich danach, was es gerade wirklich zu sehen gibt. */
export function tourSteps({
  hasMusic,
  hasTrack,
  isAdmin,
  isStandalone,
}: TourSituation): TourStep[] {
  const steps: TourStep[] = [
    {
      id: 'welcome',
      title: 'Schön, dass du da bist',
      text: 'Ein kurzer Rundgang zeigt dir, wo alles ist. Er dauert ungefähr eine Minute.',
      stage: 'pages',
      page: 'overview',
    },
    {
      id: 'overview',
      target: 'tab-overview',
      title: 'Jetzt hören',
      text: 'Hier geht es los: angefangene Titel, neue Alben und Musik, die zu deiner Stimmung passt.',
      stage: 'pages',
      page: 'overview',
    },
    {
      id: 'library',
      target: 'library-nav',
      title: 'Mediathek',
      text: 'Alben, Künstler, Titel und Playlists. In der Galaxie ist jeder Titel ein Stern, und ähnliche Musik liegt nah beieinander.',
      stage: 'pages',
      page: 'albums',
    },
    {
      id: 'search',
      target: 'tab-search',
      title: 'Suche',
      text: 'Findet Titel, Alben und Künstler, während du tippst.',
      stage: 'pages',
      page: 'search',
    },
  ];
  if (!hasMusic) {
    steps.push({
      id: 'no-music',
      title: 'Noch ist es still',
      text: isAdmin
        ? 'Unter „Mehr“ und dann „Verwaltung“ verbindest du deinen Musikordner. Schau den Rundgang danach noch einmal an, dann zeigt er dir auch den Player.'
        : 'Sobald Musik da ist, lohnt sich der Rundgang noch einmal. Dann zeigt er dir auch den Player.',
      stage: 'pages',
      page: 'overview',
    });
  } else {
    if (!hasTrack) {
      steps.push({
        id: 'play',
        title: 'Und jetzt mit Musik',
        text: 'Der Player ist das Herz von Sonora. Am besten siehst du ihn, wenn etwas läuft.',
        stage: 'pages',
        page: 'overview',
        playsMusic: true,
      });
    } else {
      steps.push(
        {
          id: 'dock',
          target: 'now-playing',
          title: 'Was gerade läuft',
          text: 'Tippe darauf für den großen Player. Zur Seite wischen wechselt den Titel.',
          stage: 'pages',
          page: 'overview',
        },
        {
          id: 'look',
          target: 'player-look',
          title: 'Der große Player',
          text: 'Hier änderst du sein Aussehen: Cover, Plattenspieler, Spektrum oder ein echtes Gerät. Am Plattenspieler spulst du mit dem Finger auf der Platte.',
          stage: 'player',
        },
        {
          id: 'lyrics',
          target: 'player-lyrics',
          title: 'Mitlesen und mitsingen',
          text: 'Der Songtext läuft mit. Tippe auf eine Zeile, um dorthin zu springen, oder öffne die Karaoke-Bühne.',
          stage: 'lyrics',
        },
        {
          id: 'lab',
          target: 'player-effects',
          title: 'Klang-Labor',
          text: 'Filterwelten von Lo-Fi bis Unterwasser. Wähle eine aus und zieh den Punkt über das Cover, um sie zu formen.',
          stage: 'lab',
        },
      );
    }
  }
  steps.push(
    {
      id: 'more',
      target: 'more-places',
      title: 'Und sonst noch',
      text: isStandalone
        ? 'Radio, Lautsprecher im Haus, Wecker und alle Einstellungen.'
        : 'Eine Party, bei der alle mitbestimmen, Radio, Lautsprecher im Haus, der Wecker und alle Einstellungen.',
      stage: 'more',
    },
    {
      id: 'end',
      title: 'Viel Freude damit',
      text: 'Den Rundgang findest du jederzeit wieder unter „Mehr“.',
      stage: 'pages',
      page: 'overview',
    },
  );
  return steps;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const CARD_GAP = 16;
const EDGE = 12;

/** Karte über oder unter das gezeigte Element, immer ganz im Bild. */
export function placeCard(
  target: Box | null,
  card: { width: number; height: number },
  view: { width: number; height: number },
): { left: number; top: number } {
  const maxLeft = Math.max(EDGE, view.width - card.width - EDGE);
  const maxTop = Math.max(EDGE, view.height - card.height - EDGE);
  if (!target) {
    return {
      left: Math.max(EDGE, (view.width - card.width) / 2),
      top: Math.max(EDGE, (view.height - card.height) / 2),
    };
  }
  const left = Math.min(
    maxLeft,
    Math.max(EDGE, target.left + target.width / 2 - card.width / 2),
  );
  const spaceAbove = target.top;
  const spaceBelow = view.height - target.top - target.height;
  const top =
    spaceBelow >= spaceAbove
      ? target.top + target.height + CARD_GAP
      : target.top - card.height - CARD_GAP;
  return { left, top: Math.min(maxTop, Math.max(EDGE, top)) };
}

const TOUR_KEY = 'sonora.tour.v1';
type TourStorage = Pick<Storage, 'getItem' | 'setItem'>;

function seenUsers(storage: TourStorage): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(TOUR_KEY) ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

/** Ohne Speicher käme der Rundgang bei jedem Start wieder, dann lieber nie. */
export function hasSeenTour(
  userId: string,
  storage: TourStorage | null,
): boolean {
  return storage === null || seenUsers(storage).includes(userId);
}

export function markTourSeen(
  userId: string,
  storage: TourStorage | null,
): void {
  if (!storage || hasSeenTour(userId, storage)) return;
  try {
    storage.setItem(
      TOUR_KEY,
      JSON.stringify([...seenUsers(storage), userId].slice(-20)),
    );
  } catch {
    // Speicher voll oder gesperrt: Der Rundgang erscheint dann noch einmal.
  }
}

export function tourStorage(): TourStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}
