import { restWhileHidden } from '../shared/quiet.js';
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../../vendor/sonora/web/src/App.js';
import { SonoraApiClientError } from '../../vendor/sonora/web/src/client.js';
import { restPulse } from '../../vendor/sonora/web/src/studio/audio-pulse.js';
import { openStartCurtain } from '../../vendor/sonora/web/src/studio/start/start-curtain.js';
import { listenToDesktop } from '../shared/desktop-client.js';
import type { Connection } from '../shared/state.js';
import { bridgeMediaSession } from './media-bridge.js';
import { setServerOrigin } from './server-origin.js';
import { setSpeakerOffer } from './speaker-offer.js';
import './ui.css';

/** Der Start der Weboberfläche, so wie ihn die Desktop-App braucht. */

// Ohne Netz antwortet die App selbst, also darf nie jemand aufs Netz warten.
onlineManager.setEventListener(() => () => undefined);
onlineManager.setOnline(true);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) =>
        !(
          error instanceof SonoraApiClientError &&
          [401, 403, 404, 503].includes(error.statusCode)
        ) && failureCount < 1,
    },
  },
});

/** Beim Einlesen kommen Titel im Sekundentakt; so oft muss niemand neu laden. */
const REFRESH_GAP_MS = 2000;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let refreshedAt = 0;
function refreshSoon(): void {
  refreshTimer ??= setTimeout(
    () => {
      refreshTimer = null;
      refreshedAt = Date.now();
      void queryClient.invalidateQueries();
    },
    Math.max(0, refreshedAt + REFRESH_GAP_MS - Date.now()),
  );
}

restWhileHidden(restPulse);

const runCommand = bridgeMediaSession();
let connection: Connection | null = null;
let music = '';
listenToDesktop((event) => {
  if (event.type === 'player') {
    runCommand(event.command);
    return;
  }
  if (event.type === 'play') {
    window.dispatchEvent(
      new CustomEvent('sonora:play-tracks', { detail: event.tracks }),
    );
    return;
  }
  if (event.type !== 'state') return;
  const { state } = event;
  setServerOrigin(state.server?.origin ?? '');
  setSpeakerOffer(state.speakerOffer);
  const isOffline = state.connection !== 'online' || state.local !== null;
  // Beim Einlesen kommen erst die Titel, dann ihre Namen und Cover.
  const nextMusic = `${String(state.storage.trackCount)}|${String(state.local?.scan.done ?? 0)}`;
  const hasChanged =
    (connection !== null && connection !== state.connection) ||
    // Offline ist die Mediathek genau das, was mitgenommen wurde.
    (isOffline && music !== nextMusic);
  connection = state.connection;
  music = nextMusic;
  if (hasChanged) refreshSoon();
});

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <MotionConfig reducedMotion="user">
          <App />
        </MotionConfig>
      </QueryClientProvider>
    </StrictMode>,
  );
  void openStartCurtain(queryClient);
}
