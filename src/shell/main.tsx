import { restWhileHidden } from '../shared/quiet.js';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  StrictMode,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createRoot } from 'react-dom/client';
import { useAccentTheme } from '../../vendor/sonora/web/src/design-system/accent.js';
import { loadUiPrefs } from '../../vendor/sonora/web/src/prefs.js';
import { useCoverPalette } from '../../vendor/sonora/web/src/studio/CatalogParts.js';
import { SPRING } from '../../vendor/sonora/web/src/studio/motion.js';
import { callDesktop } from '../shared/desktop-client.js';
import type { CollectionView, Connection } from '../shared/state.js';
import type { DiscPlan } from '../shared/disc.js';
import { CaseStage } from './CaseStage.js';
import { CdStage } from './cds/CdStage.js';
import { ConnectStage } from './ConnectStage.js';
import { collectionHash } from './format.js';
import { SettingsStage } from './SettingsStage.js';
import { SignInBar } from './SignInBar.js';
import { SpeakerStage } from './SpeakerStage.js';
import { type Panel, TitleBar } from './TitleBar.js';
import { useDesktopState } from './useDesktop.js';
import { useSpeakerSound } from './useSpeakerSound.js';
import './shell.css';

/** Einstellungen der Oberfläche; ihre Änderungen kommen über den Speicher an. */
function useUiPrefs() {
  const [prefs, setPrefs] = useState(() => loadUiPrefs());
  useEffect(() => {
    const sync = () => {
      setPrefs(loadUiPrefs());
      window.dispatchEvent(new Event('sonora:ui-prefs-changed'));
    };
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('storage', sync);
    };
  }, []);
  return prefs;
}

/** Ein kurzer Hinweis, wenn der Server kommt oder geht. */
function useConnectionNote(connection: Connection | null): string | null {
  const previous = useRef<Connection | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = connection;
    if (before === null || connection === null || before === connection) return;
    setNote(
      connection === 'lost'
        ? 'Server nicht erreichbar. Die Wiedergabe läuft aus dem Koffer.'
        : connection === 'chosen'
          ? 'Offline-Modus: nur, was im Koffer liegt.'
          : 'Wieder verbunden.',
    );
    const timer = setTimeout(() => {
      setNote(null);
    }, 4500);
    return () => {
      clearTimeout(timer);
    };
  }, [connection]);
  return note;
}

/** Gehört zu einem Server und stimmt beim nächsten nicht mehr. */
const PER_SERVER = [
  'sonora_connected_speaker_id',
  'sonora_party_session',
  'sonora.search.recent.v1',
];

/** Der Rahmen trägt denselben Look wie die Oberfläche darunter. */
function useLook(): void {
  useEffect(() => {
    const apply = () => {
      let look = 'neu';
      try {
        const saved: unknown = JSON.parse(
          localStorage.getItem('sonora.ui.prefs.v1') ?? '{}',
        );
        if (
          typeof saved === 'object' &&
          saved !== null &&
          'look' in saved &&
          saved.look === 'klassisch'
        ) {
          look = 'klassisch';
        }
      } catch {
        // Unlesbar heißt: noch nichts gewählt.
      }
      document.documentElement.dataset.look = look;
    };
    apply();
    window.addEventListener('storage', apply);
    return () => {
      window.removeEventListener('storage', apply);
    };
  }, []);
}

/** `true`, solange in der Oberfläche die Anmeldung wartet. */
function useSignInWaiting(isSignedOut: boolean): boolean {
  const [isWaiting, setWaiting] = useState(false);
  useEffect(() => {
    if (!isSignedOut) return;
    // Partygäste haben kein Konto und brauchen den ganzen Platz.
    const look = () => {
      setWaiting(
        !['localStorage', 'sessionStorage'].some((name) =>
          window[name as 'localStorage'].getItem('sonora_party_session'),
        ),
      );
    };
    look();
    const timer = setInterval(look, 1000);
    return () => {
      clearInterval(timer);
      setWaiting(false);
    };
  }, [isSignedOut]);
  return isWaiting;
}

function Shell() {
  const [burnRequest, setBurnRequest] = useState<DiscPlan | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  useLook();
  const [isAboutAi, setAboutAi] = useState(false);
  const state = useDesktopState({
    onBurn: (plan) => {
      setBurnRequest(plan);
      setPanel('cds');
    },
    onAi: () => {
      setAboutAi(true);
      setPanel('settings');
    },
  });
  const prefs = useUiPrefs();
  useSpeakerSound(state);
  const [problem, setProblem] = useState<string | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Mit Server oder ohne: Erst wenn die Musik einen Ort hat, geht es los.
  const home = state?.local ? 'lokal' : (state?.server?.origin ?? null);
  const isSignInWaiting = useSignInWaiting(
    Boolean(state?.server) && state?.userName === null,
  );
  const player = state?.player;
  const glow = useCoverPalette(
    player?.cover,
    player?.title ?? 'Sonora',
  ).accentHex;
  const note = useConnectionNote(state?.server ? state.connection : null);
  const { theme } = prefs;
  useAccentTheme(theme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    void callDesktop('theme', { theme }).catch(() => undefined);
  }, [theme]);

  useEffect(() => {
    if (!panel) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [panel]);

  // Wer den Brenntisch verlässt, findet dort beim nächsten Mal das Regal.
  useEffect(() => {
    if (panel !== 'cds') setBurnRequest(null);
    if (panel !== 'settings') setAboutAi(false);
  }, [panel]);

  useEffect(() => {
    if (!problem) return;
    const timer = setTimeout(() => {
      setProblem(null);
    }, 5000);
    return () => {
      clearTimeout(timer);
    };
  }, [problem]);

  const act = useCallback((route: string, body?: Record<string, unknown>) => {
    if (['disconnect', 'servers/remove', 'collections/play'].includes(route)) {
      setPanel(null);
    }
    if (route === 'disconnect' || route === 'servers/remove') {
      for (const key of PER_SERVER) {
        localStorage.removeItem(key);
        sessionStorage.removeItem(key);
      }
    }
    void callDesktop(route, body).catch((error: unknown) => {
      setProblem(
        error instanceof Error ? error.message : 'Das hat nicht geklappt.',
      );
    });
  }, []);

  const openPage = useCallback((hash: string) => {
    const frame = frameRef.current?.contentWindow;
    if (frame) frame.location.hash = hash;
    setPanel(null);
  }, []);
  const open = useCallback(
    (view: CollectionView) => {
      openPage(collectionHash(view));
    },
    [openPage],
  );

  const showNews = useCallback(() => {
    setPanel(null);
    frameRef.current?.contentWindow?.dispatchEvent(
      new Event('sonora:show-news'),
    );
  }, []);

  // Eine offene Eingabe in der Oberfläche soll die Tasten gleich bekommen.
  const focusFrame = (event: SyntheticEvent<HTMLIFrameElement>) => {
    event.currentTarget.contentWindow?.focus();
  };

  const message = problem ?? note;
  return (
    <>
      <TitleBar
        state={state}
        panel={panel}
        logo={prefs.logoVariant}
        glow={glow}
        onAction={act}
        onJob={() => {
          openPage('#/admin');
        }}
        onPanel={(next) => {
          // Frische Zahlen zum freien Platz, sobald jemand hinschaut.
          void fetch('/__desktop/state').catch(() => undefined);
          setPanel((current) => (current === next ? null : next));
        }}
        onRetry={() => {
          act('retry');
        }}
      />

      <AnimatePresence>
        {state && !home ? <ConnectStage key="connect" state={state} /> : null}
      </AnimatePresence>

      {state?.local?.broken ? (
        <main className="sh-app flex flex-col items-center justify-center gap-5 bg-[var(--st-bg)] px-8 text-center">
          <h1 className="text-[34px] font-bold tracking-tight">
            Sonora konnte nicht starten
          </h1>
          <p className="max-w-[46ch] text-[16px] leading-relaxed text-[var(--st-text-2)]">
            Deine Musik und deine Playlists sind noch da. Oft hilft ein neuer
            Versuch oder ein Neustart des Rechners.
          </p>
          <button
            type="button"
            className="h-12 rounded-full bg-[var(--st-text)] px-7 text-[15px] font-semibold text-[var(--st-bg)]"
            onClick={() => {
              act('retry');
            }}
          >
            Noch einmal versuchen
          </button>
        </main>
      ) : home ? (
        <motion.main
          key={home}
          className="sh-app"
          style={{ bottom: isSignInWaiting ? 64 : 0 }}
          inert={panel !== null}
          initial={{ opacity: 0, scale: 1.06 }}
          animate={{
            opacity: panel ? 0.35 : 1,
            scale: panel ? 0.9 : 1,
            y: panel ? 34 : 0,
            borderRadius: panel ? 22 : 0,
          }}
          transition={SPRING.glide}
        >
          <iframe
            ref={frameRef}
            src={home === 'lokal' ? '/ui.html?lokal' : '/ui.html'}
            title="Sonora"
            allow="fullscreen; autoplay; clipboard-write; screen-wake-lock"
            onLoad={focusFrame}
          />
        </motion.main>
      ) : null}

      <AnimatePresence>
        {state?.server && isSignInWaiting && !panel ? (
          <SignInBar
            key="server"
            server={state.server}
            onSwitch={() => {
              act('disconnect');
            }}
          />
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {state && home && panel ? (
          <motion.section
            key="panel"
            aria-label={
              panel === 'case'
                ? state.local
                  ? 'Regal'
                  : 'Koffer'
                : panel === 'cds'
                  ? 'CDs'
                  : panel === 'speakers'
                    ? 'Lautsprecher'
                    : 'Einstellungen der App'
            }
            className="sh-stage flex flex-col bg-[var(--st-bg)]"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={SPRING.glide}
          >
            <div className="relative z-10 flex items-center gap-1 px-6 pb-3 pt-5 md:px-12">
              {(
                [
                  ['case', state.local ? 'Regal' : 'Koffer'],
                  ['cds', 'CDs'],
                  ['speakers', 'Lautsprecher'],
                  ['settings', 'Einstellungen'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={panel === id}
                  onClick={() => {
                    setPanel(id);
                  }}
                  className={`relative h-10 rounded-full px-4 text-[15px] font-semibold transition-colors ${
                    panel === id
                      ? 'text-[var(--st-text)]'
                      : 'text-[var(--st-text-2)] hover:text-[var(--st-text)]'
                  }`}
                >
                  {panel === id ? (
                    <motion.span
                      layoutId="sh-tab"
                      transition={SPRING.snappy}
                      className="absolute inset-0 rounded-full bg-[var(--st-fill)]"
                    />
                  ) : null}
                  <span className="relative">{label}</span>
                </button>
              ))}
              <span className="flex-1" />
              <button
                type="button"
                className="h-10 rounded-full px-4 text-[15px] font-semibold text-[var(--st-text-2)] hover:text-[var(--st-text)]"
                onClick={() => {
                  setPanel(null);
                }}
              >
                Fertig
              </button>
            </div>
            {panel === 'case' ? (
              <CaseStage state={state} onAction={act} onOpen={open} />
            ) : panel === 'cds' ? (
              <CdStage
                burner={state.burner}
                rip={state.rip}
                request={burnRequest}
                onProblem={setProblem}
                onOpen={openPage}
                onLeave={() => {
                  setPanel(null);
                }}
              />
            ) : panel === 'speakers' ? (
              <SpeakerStage state={state} onAction={act} />
            ) : (
              <SettingsStage
                isAboutAi={isAboutAi}
                state={state}
                onAction={act}
                onShowNews={showNews}
              />
            )}
          </motion.section>
        ) : null}
      </AnimatePresence>

      <div aria-live="polite">
        <AnimatePresence>
          {message ? (
            <motion.p
              key={message}
              className="pointer-events-none fixed left-1/2 top-[52px] z-50 max-w-[calc(100vw-32px)] rounded-full bg-[var(--st-raised)] px-5 py-2.5 text-[14px] font-semibold shadow-[0_18px_50px_-12px_rgba(0,0,0,0.7)] ring-1 ring-[var(--st-hairline-strong)]"
              initial={{ y: -64, x: '-50%', opacity: 0, scale: 0.8 }}
              animate={{ y: 0, x: '-50%', opacity: 1, scale: 1 }}
              exit={{ y: -64, x: '-50%', opacity: 0, scale: 0.8 }}
              transition={SPRING.bouncy}
            >
              {message}
            </motion.p>
          ) : null}
        </AnimatePresence>
      </div>
    </>
  );
}

restWhileHidden();

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        <Shell />
      </MotionConfig>
    </StrictMode>,
  );
}
