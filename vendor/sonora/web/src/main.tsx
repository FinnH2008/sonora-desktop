import { ConfigError } from '@sonora/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.js';
import { SonoraApiClientError } from './client.js';
import { openStartCurtain } from './studio/start/start-curtain.js';
import { keepFresh } from './utils/fresh-version.js';
import './index.css';
import './studio/studio.css';
import './studio/worlds.css';
import './studio/look-neu.css';
import './studio/glow.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      retry: (failureCount, error) => {
        if (
          error instanceof SonoraApiClientError &&
          (error.statusCode === 401 ||
            error.statusCode === 403 ||
            error.statusCode === 404)
        ) {
          return false;
        }
        return failureCount < 1;
      },
    },
  },
});

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new ConfigError('Missing #root element in index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionConfig reducedMotion="user">
        <App />
      </MotionConfig>
    </QueryClientProvider>
  </StrictMode>,
);
void openStartCurtain(queryClient);

if (import.meta.env.PROD) {
  keepFresh(() => queryClient.isMutating() > 0);
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // Ignore registration failures on non-HTTPS LAN origins or restricted browsers
      });
    });
  }
}
