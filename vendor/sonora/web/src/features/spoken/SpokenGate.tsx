import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence } from 'motion/react';
import {
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { ErrorBoundary } from '../../components/ErrorBoundary.js';
import { currentTurn, onTurnChange } from '../../player/audio-turn.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { leaveRoom, useRoomRoute } from './route.js';

const loadRoom = () => import('./Room.js');
const Room = lazy(loadRoom);
const SpokenPill = lazy(() => import('./SpokenPill.js'));

/** Schon beim Öffnen von „Mehr“ holen, dann geht die Tür sofort auf. */
export const preloadRoom = (): void => {
  void loadRoom().catch(() => undefined);
};

/**
 * Die Tür zwischen Musik und Kopfkino. Der Raum selbst wird erst geladen,
 * wenn ihn jemand betritt.
 */
export function SpokenGate({ isAdmin }: { isAdmin: boolean }) {
  const route = useRoomRoute();
  const turn = useSyncExternalStore(onTurnChange, currentTurn, currentTurn);
  const { isPlaying, volumePercent, isMuted, isPlayerSheetOpen } = usePlayer();
  const isSpokenTurn = turn === 'spoken';
  const isOpen = route !== null;

  // Eine Lautstärke für die ganze App.
  useEffect(() => {
    if (!isOpen && !isSpokenTurn) return;
    void import('./player/instance.js').then(({ spokenPlayer }) => {
      spokenPlayer().setVolume(isMuted ? 0 : volumePercent / 100);
    });
  }, [isMuted, isOpen, isSpokenTurn, volumePercent]);

  // Bleibt nach dem ersten Mal verbunden: Die letzte Stelle kommt oft erst an,
  // wenn schon wieder Musik läuft.
  const queryClient = useQueryClient();
  const isInUse = isOpen || isSpokenTurn;
  const [hasBeenUsed, setHasBeenUsed] = useState(isInUse);
  if (isInUse && !hasBeenUsed) setHasBeenUsed(true);
  useEffect(() => {
    if (!hasBeenUsed) return;
    let isGone = false;
    let disconnect: (() => void) | undefined;
    void import('./player/instance.js').then(
      ({ applyProgress, spokenPlayer }) => {
        if (isGone) return;
        disconnect = spokenPlayer().onSaved((item, progress) => {
          applyProgress(queryClient, item, progress);
        });
      },
    );
    return () => {
      isGone = true;
      disconnect?.();
    };
  }, [hasBeenUsed, queryClient]);

  return (
    <>
      <Suspense fallback={isOpen ? <div className="st-room-curtain" /> : null}>
        <AnimatePresence>
          {route ? (
            <div key="room" className="st-room">
              <ErrorBoundary
                fallbackTitle="Kopfkino lädt nicht"
                onReset={leaveRoom}
              >
                <Room
                  route={route}
                  isAdmin={isAdmin}
                  isMusicPlaying={isPlaying}
                />
              </ErrorBoundary>
            </div>
          ) : null}
        </AnimatePresence>
      </Suspense>
      {isSpokenTurn ? (
        <Suspense fallback={null}>
          <SpokenPill isVisible={!isOpen && !isPlayerSheetOpen} />
        </Suspense>
      ) : null}
    </>
  );
}
