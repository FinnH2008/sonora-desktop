import {
  ConfigError,
  type UpnpCommandRequest,
  type UpnpRendererDevice,
  type UpnpRendererStatus,
} from '@sonora/core';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { sonoraApi } from '../../client.js';
import { useToast } from '../../design-system/components.js';
import {
  createLatestValueSender,
  MAX_CAST_QUEUE_TRACKS,
  pauseLocalPlaybackForCast,
} from './remote-actions.js';

export type PendingCastTarget =
  | { kind: 'track'; trackId: string; label: string }
  | { kind: 'radio'; stationId: string; label: string }
  | { kind: 'queue'; trackIds: string[]; startIndex?: number; label: string };

/** Ergebnis der letzten Suche, steht direkt bei der Geräteliste. */
export type ScanOutcome = 'none' | 'found' | null;

interface UpnpCastContextValue {
  renderers: UpnpRendererDevice[];
  /** Die Liste ist mindestens einmal angekommen. */
  isReady: boolean;
  activeRenderer: UpnpRendererDevice | null;
  status: UpnpRendererStatus | null;
  /** Zeitpunkt der letzten Meldung, für die laufende Zeitanzeige. */
  statusAtMs: number;
  isDrawerOpen: boolean;
  pendingTarget: PendingCastTarget | null;
  isBusy: boolean;
  isScanning: boolean;
  scanOutcome: ScanOutcome;
  openCastDrawer: (target?: PendingCastTarget | null) => void;
  closeCastDrawer: () => void;
  selectRenderer: (rendererId: string) => void;
  discoverRenderers: () => Promise<void>;
  registerRenderer: (descriptionUrl: string) => Promise<boolean>;
  /** Schickt Musik an ein Gerät; ohne Angabe an das gewählte. */
  cast: (target: PendingCastTarget, rendererId?: string) => Promise<boolean>;
  sendCommand: (command: UpnpCommandRequest) => Promise<void>;
  /** Solange eine Ansicht zusieht, kommt der Stand in kurzen Abständen. */
  watch: () => () => void;
}

const UpnpCastContext = createContext<UpnpCastContextValue | null>(null);

const STORAGE_KEY = 'sonora_active_upnp_renderer_id';
const WATCHED_POLL_MS = 2500;
const QUIET_POLL_MS = 4500;
/** So lange gilt die eigene Lautstärke mehr als eine ältere Meldung. */
const VOLUME_HOLD_MS = 2500;

export function UpnpCastProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const { pushToast } = useToast();
  const [renderers, setRenderers] = useState<UpnpRendererDevice[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [status, setStatus] = useState<UpnpRendererStatus | null>(null);
  const [statusAtMs, setStatusAtMs] = useState(0);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<PendingCastTarget | null>(
    null,
  );
  const [isBusy, setIsBusy] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanOutcome, setScanOutcome] = useState<ScanOutcome>(null);
  const [watchers, setWatchers] = useState(0);
  const hasScannedRef = useRef(false);
  const volumeHoldRef = useRef(0);

  const activeRenderer = useMemo(
    () =>
      renderers.find((renderer) => renderer.id === selectedId) ??
      renderers[0] ??
      null,
    [renderers, selectedId],
  );
  const activeId = activeRenderer?.id ?? null;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;

  const report = useCallback(
    (error: unknown, fallback: string) => {
      pushToast(error instanceof Error ? error.message : fallback, 'danger');
    },
    [pushToast],
  );

  const applyStatus = useCallback((next: UpnpRendererStatus) => {
    if (next.rendererId !== activeIdRef.current) return;
    setStatusAtMs(Date.now());
    setStatus((previous) =>
      previous && Date.now() < volumeHoldRef.current
        ? { ...next, volume: previous.volume }
        : next,
    );
  }, []);

  const discoverRenderers = useCallback(async () => {
    hasScannedRef.current = true;
    setIsScanning(true);
    setScanOutcome(null);
    try {
      const result = await sonoraApi.discoverUpnpRenderers();
      setRenderers(result.renderers);
      setScanOutcome(result.renderers.length > 0 ? 'found' : 'none');
    } catch (error) {
      report(error, 'Die Suche hat nicht geklappt');
    } finally {
      setIsScanning(false);
    }
  }, [report]);

  const isWatched = isDrawerOpen || watchers > 0;

  // Beim ersten Hinsehen einmal suchen, wenn der Server noch kein Gerät kennt.
  useEffect(() => {
    if (!enabled) return undefined;
    let isGone = false;
    sonoraApi.listUpnpRenderers().then(
      (result) => {
        if (isGone) return;
        setRenderers(result.renderers);
        setIsReady(true);
        if (
          isWatched &&
          result.renderers.length === 0 &&
          !hasScannedRef.current
        ) {
          void discoverRenderers();
        }
      },
      () => {
        if (!isGone) setIsReady(true);
      },
    );
    return () => {
      isGone = true;
    };
  }, [enabled, isWatched, discoverRenderers]);

  const transportState = status?.transportState;
  const isInUse =
    transportState === 'PLAYING' ||
    transportState === 'PAUSED_PLAYBACK' ||
    transportState === 'TRANSITIONING';
  useEffect(() => {
    if (!enabled || !activeId || !(isWatched || isInUse)) return undefined;
    let isGone = false;
    const load = () => {
      if (document.hidden) return;
      sonoraApi.getUpnpRendererStatus(activeId).then(
        (next) => {
          if (!isGone) applyStatus(next);
        },
        () => {
          // Ein stummes Gerät meldet sich beim nächsten Mal wieder.
        },
      );
    };
    load();
    const timer = window.setInterval(
      load,
      isWatched ? WATCHED_POLL_MS : QUIET_POLL_MS,
    );
    return () => {
      isGone = true;
      window.clearInterval(timer);
    };
  }, [enabled, activeId, isWatched, isInUse, applyStatus]);

  const watch = useCallback(() => {
    setWatchers((count) => count + 1);
    return () => {
      setWatchers((count) => count - 1);
    };
  }, []);

  const selectRenderer = useCallback((rendererId: string) => {
    if (activeIdRef.current !== rendererId) setStatus(null);
    activeIdRef.current = rendererId;
    volumeHoldRef.current = 0;
    setSelectedId(rendererId);
    try {
      window.localStorage.setItem(STORAGE_KEY, rendererId);
    } catch {
      // Ohne Speicher gilt die Wahl bis zum Neuladen.
    }
  }, []);

  const openCastDrawer = useCallback((target?: PendingCastTarget | null) => {
    setPendingTarget(target ?? null);
    setIsDrawerOpen(true);
  }, []);

  const closeCastDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    setPendingTarget(null);
  }, []);

  const registerRenderer = useCallback(
    async (descriptionUrl: string) => {
      setIsBusy(true);
      try {
        const { renderer } =
          await sonoraApi.registerUpnpRenderer(descriptionUrl);
        setRenderers((previous) => [
          renderer,
          ...previous.filter((item) => item.id !== renderer.id),
        ]);
        selectRenderer(renderer.id);
        return true;
      } catch (error) {
        report(error, 'Unter dieser Adresse meldet sich kein Lautsprecher');
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [report, selectRenderer],
  );

  const cast = useCallback(
    async (target: PendingCastTarget, rendererId?: string) => {
      const targetId = rendererId ?? activeIdRef.current;
      if (!targetId) {
        openCastDrawer(target);
        return false;
      }
      selectRenderer(targetId);
      setIsBusy(true);
      pauseLocalPlaybackForCast();
      try {
        if (target.kind === 'queue') {
          // Der Server nimmt höchstens MAX_CAST_QUEUE_TRACKS ab dem Starttitel.
          const start = Math.max(
            0,
            Math.min(target.startIndex ?? 0, target.trackIds.length - 1),
          );
          const result = await sonoraApi.castQueueToUpnpRenderer(targetId, {
            trackIds: target.trackIds.slice(
              start,
              start + MAX_CAST_QUEUE_TRACKS,
            ),
            startIndex: 0,
            autoPlay: true,
          });
          applyStatus(result.status);
        } else {
          applyStatus(
            await sonoraApi.castToUpnpRenderer(
              targetId,
              target.kind === 'track'
                ? { trackId: target.trackId, autoPlay: true }
                : { radioStationId: target.stationId, autoPlay: true },
            ),
          );
        }
        setPendingTarget(null);
        return true;
      } catch (error) {
        report(error, 'Der Lautsprecher hat die Musik nicht angenommen');
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [applyStatus, openCastDrawer, report, selectRenderer],
  );

  // Die Lautstärke geht eigene Wege: Sie blockiert keine Tasten, und solange
  // eine Anfrage läuft, wird nur der neueste Wert nachgeschickt.
  const volumeSender = useMemo(
    () =>
      activeId
        ? createLatestValueSender<number>(
            async (volume) => {
              await sonoraApi.sendUpnpRendererCommand(activeId, {
                command: 'volume',
                volume,
              });
            },
            (error) => {
              volumeHoldRef.current = 0;
              report(error, 'Die Lautstärke wurde nicht übernommen');
            },
          )
        : null,
    [activeId, report],
  );

  const sendCommand = useCallback(
    async (command: UpnpCommandRequest) => {
      const targetId = activeIdRef.current;
      if (!targetId) return;
      if (command.command === 'volume') {
        volumeHoldRef.current = Date.now() + VOLUME_HOLD_MS;
        setStatus((previous) =>
          previous ? { ...previous, volume: command.volume } : previous,
        );
        volumeSender?.push(command.volume);
        return;
      }
      setIsBusy(true);
      try {
        applyStatus(await sonoraApi.sendUpnpRendererCommand(targetId, command));
      } catch (error) {
        report(error, 'Der Lautsprecher reagiert nicht');
      } finally {
        setIsBusy(false);
      }
    },
    [applyStatus, report, volumeSender],
  );

  const value = useMemo<UpnpCastContextValue>(
    () => ({
      renderers,
      isReady,
      activeRenderer,
      status,
      statusAtMs,
      isDrawerOpen,
      pendingTarget,
      isBusy,
      isScanning,
      scanOutcome,
      openCastDrawer,
      closeCastDrawer,
      selectRenderer,
      discoverRenderers,
      registerRenderer,
      cast,
      sendCommand,
      watch,
    }),
    [
      renderers,
      isReady,
      activeRenderer,
      status,
      statusAtMs,
      isDrawerOpen,
      pendingTarget,
      isBusy,
      isScanning,
      scanOutcome,
      openCastDrawer,
      closeCastDrawer,
      selectRenderer,
      discoverRenderers,
      registerRenderer,
      cast,
      sendCommand,
      watch,
    ],
  );

  return (
    <UpnpCastContext.Provider value={value}>
      {children}
    </UpnpCastContext.Provider>
  );
}

export function useUpnpCast(): UpnpCastContextValue {
  const value = useContext(UpnpCastContext);
  if (!value) {
    throw new ConfigError('useUpnpCast braucht einen UpnpCastProvider');
  }
  return value;
}
