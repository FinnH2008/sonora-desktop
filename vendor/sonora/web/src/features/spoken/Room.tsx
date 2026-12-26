import './room.css';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { ErrorBoundary } from '../../components/ErrorBoundary.js';
import { lockPageScroll } from '../../design-system/Sheet.js';
import { BackIcon, DiscIcon, SearchIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { BookPage } from './pages/BookPage.js';
import { PodcastPage } from './pages/PodcastPage.js';
import { PodcastsPage } from './pages/PodcastsPage.js';
import { SearchPage } from './pages/SearchPage.js';
import { ShelfPage } from './pages/ShelfPage.js';
import { StartPage } from './pages/StartPage.js';
import { MiniStrip } from './player/MiniStrip.js';
import { SpokenPlayerPage } from './player/SpokenPlayerPage.js';
import { SKIP_SEC } from './player/spoken-player.js';
import { spokenPlayer } from './player/instance.js';
import { useSpoken } from './player/useSpoken.js';
import { OpenBookIcon, ShelfIcon, TableMicIcon } from './room-icons.js';
import {
  encodeRoomHash,
  goBack,
  goTo,
  leaveRoom,
  type RoomRoute,
  roomDepth,
} from './route.js';

/** Erst wenn der Vorhang zu ist, wechseln Fenster und Meldungen die Farbe. */
const COVERED_AFTER_MS = 260;

const TABS: readonly {
  route: RoomRoute;
  label: string;
  icon: ReactNode;
  pages: readonly RoomRoute['page'][];
}[] = [
  {
    route: { page: 'start' },
    label: 'Weiterhören',
    icon: <OpenBookIcon />,
    pages: ['start'],
  },
  {
    route: { page: 'shelf' },
    label: 'Bücher',
    icon: <ShelfIcon />,
    pages: ['shelf', 'book'],
  },
  {
    route: { page: 'podcasts' },
    label: 'Podcasts',
    icon: <TableMicIcon />,
    pages: ['podcasts', 'podcast'],
  },
  {
    route: { page: 'search', tab: 'podcasts' },
    label: 'Stöbern',
    icon: <SearchIcon />,
    pages: ['search'],
  },
];

function parentOf(route: RoomRoute): RoomRoute {
  if (route.page === 'book') return { page: 'shelf' };
  if (route.page === 'podcast') return { page: 'podcasts' };
  return { page: 'start' };
}

/**
 * Kopfkino: der zweite Raum der App, nur für Gesprochenes. Er liegt über der
 * Musik, die darunter stehen bleibt, wo sie war.
 */
export default function Room({
  route,
  isAdmin,
  isMusicPlaying,
}: {
  route: RoomRoute;
  isAdmin: boolean;
  isMusicPlaying: boolean;
}) {
  const { item } = useSpoken();
  const isPlayerOpen = route.page === 'player' && item !== null;
  // Der Player liegt über der Seite, von der er kam.
  const baseRef = useRef<RoomRoute>({ page: 'start' });
  if (route.page !== 'player') baseRef.current = route;
  const base = baseRef.current;
  const baseHash = encodeRoomHash(base);
  const isCalm = useReducedMotion() ?? false;
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const places = useRef(new Map<string, number>());
  const lastDepth = useRef(0);
  const isDetail = base.page === 'book' || base.page === 'podcast';

  useEffect(() => {
    const unlock = lockPageScroll();
    const root = document.documentElement;
    const themeColor = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    const musicColor = themeColor?.content;
    const timer = setTimeout(() => {
      root.dataset.room = 'kopfkino';
      if (themeColor && rootRef.current) {
        themeColor.content = getComputedStyle(rootRef.current)
          .getPropertyValue('--st-bg')
          .trim();
      }
    }, COVERED_AFTER_MS);
    rootRef.current?.focus({ preventScroll: true });
    return () => {
      clearTimeout(timer);
      unlock();
      delete root.dataset.room;
      if (themeColor && musicColor) themeColor.content = musicColor;
    };
  }, []);

  // Vorwärts beginnt jede Seite oben, zurück dort, wo man sie verlassen hat.
  useLayoutEffect(() => {
    const depth = roomDepth();
    const isBack = depth < lastDepth.current;
    lastDepth.current = depth;
    if (scrollerRef.current) {
      scrollerRef.current.scrollTop = isBack
        ? (places.current.get(baseHash) ?? 0)
        : 0;
    }
  }, [baseHash]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        document.querySelector('[aria-modal="true"]') ||
        target?.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return;
      }
      const player = spokenPlayer();
      if (event.key === 'Escape') {
        if (isPlayerOpen || isDetail) goBack(parentOf(route));
        else leaveRoom();
      } else if (
        (event.key === ' ' && !target?.closest('button, a')) ||
        event.key === 'k'
      ) {
        player.toggle();
      } else if (event.key === 'ArrowLeft') player.skip(-SKIP_SEC);
      else if (event.key === 'ArrowRight') player.skip(SKIP_SEC);
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isDetail, isPlayerOpen, route]);

  return (
    <motion.div
      ref={rootRef}
      tabIndex={-1}
      className="kk"
      role="region"
      aria-label="Kopfkino: Podcasts und Hörbücher"
      data-no-sheet-swipe="true"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.32, delay: 0.14 } }}
      transition={{ duration: 0.24 }}
    >
      <motion.div
        aria-hidden="true"
        className="kk__glow"
        data-page={base.page}
        initial={{ opacity: 0, scale: 0.6 }}
        animate={
          isCalm
            ? { opacity: 1, scale: 1 }
            : { opacity: [0, 0.7, 0.25, 1], scale: 1 }
        }
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
        transition={{ duration: 0.7, delay: 0.2, times: [0, 0.25, 0.4, 1] }}
      >
        <span />
      </motion.div>
      <header className="kk-top">
        {isDetail ? (
          <button
            type="button"
            className="kk-round st-focus"
            aria-label="Zurück"
            onClick={() => {
              goBack(parentOf(base));
            }}
          >
            <BackIcon size={22} />
          </button>
        ) : (
          <span className="kk-top__name kk-serif">Kopfkino</span>
        )}
        <motion.button
          type="button"
          className="kk-home st-focus"
          whileTap={{ scale: 0.94 }}
          transition={SPRING.bouncy}
          onClick={() => {
            triggerHapticFeedback(12);
            leaveRoom();
          }}
        >
          <span
            className="kk-home__disc"
            data-spinning={isMusicPlaying || undefined}
          >
            <DiscIcon size={19} />
          </span>
          Zur Musik
        </motion.button>
      </header>

      <div
        ref={scrollerRef}
        className="kk-scroll"
        inert={isPlayerOpen}
        onScroll={(event) => {
          places.current.set(baseHash, event.currentTarget.scrollTop);
        }}
      >
        <motion.main
          key={baseHash.replace(/^(#\/kopfkino\/search)\/.*/, '$1')}
          className="kk-page-in"
          initial={{ opacity: 0, x: isCalm ? 0 : 22 }}
          animate={{ opacity: 1, x: 0 }}
          transition={SPRING.soft}
        >
          <ErrorBoundary
            fallbackTitle="Seite konnte nicht geladen werden"
            resetKey={baseHash}
          >
            {base.page === 'shelf' ? (
              <ShelfPage isAdmin={isAdmin} />
            ) : base.page === 'podcasts' ? (
              <PodcastsPage />
            ) : base.page === 'search' ? (
              <SearchPage tab={base.tab} />
            ) : base.page === 'book' ? (
              <BookPage id={base.id} />
            ) : base.page === 'podcast' ? (
              <PodcastPage id={base.id} />
            ) : (
              <StartPage />
            )}
          </ErrorBoundary>
        </motion.main>
      </div>

      <footer className="kk-foot" inert={isPlayerOpen}>
        <AnimatePresence initial={false}>
          {item ? (
            <MiniStrip
              key="strip"
              onOpen={() => {
                goTo({ page: 'player' });
              }}
            />
          ) : null}
        </AnimatePresence>
        <nav className="kk-tabs" aria-label="Kopfkino">
          {TABS.map((tab) => {
            const isActive = tab.pages.includes(base.page);
            return (
              <button
                key={tab.label}
                type="button"
                className="kk-tab st-focus"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => {
                  triggerHapticFeedback(8);
                  if (isActive && !isDetail) {
                    scrollerRef.current?.scrollTo({
                      top: 0,
                      behavior: isCalm ? 'auto' : 'smooth',
                    });
                  } else {
                    goTo(tab.route);
                  }
                }}
              >
                {isActive ? (
                  <motion.span
                    layoutId="kk-ribbon"
                    aria-hidden="true"
                    className="kk-tab__ribbon"
                    transition={SPRING.snappy}
                  />
                ) : null}
                <span className="kk-tab__icon">{tab.icon}</span>
                <span className="kk-tab__label">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </footer>

      <AnimatePresence>
        {isPlayerOpen ? (
          <SpokenPlayerPage
            key="player"
            onClose={() => {
              goBack(base);
            }}
          />
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
}
