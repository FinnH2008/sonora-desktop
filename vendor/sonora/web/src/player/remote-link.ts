import type { RemotePlayerOrderMessage } from '@sonora/core';
import { SonoraApiClientError } from '../client.js';

const RETRY_MS = [3000, 6000, 15_000, 60_000] as const;
/** Der Server ruft spätestens alle 25 s. Bleibt es länger still, ist die Leitung tot. */
export const SILENCE_MS = 60_000;
/** `EventSource.CLOSED`: Der Browser versucht es nicht mehr selbst. */
const CLOSED = 2;

/** So viel braucht die Verbindung von der Ereignisleitung. */
export interface OrderSource {
  readonly readyState: number;
  onerror: ((event: Event) => unknown) | null;
  addEventListener: (
    type: string,
    listener: (event: MessageEvent<string>) => void,
  ) => void;
  close: () => void;
}

export interface RemoteLink {
  /** Meldet den Stand, `answers` nennt den damit erledigten Auftrag. */
  tell: (answers?: string) => Promise<void>;
  isOpen: () => boolean;
  close: () => void;
}

/**
 * Hält die Leitung eines Lautsprechers am Leben: verbindet neu, wenn sie
 * abreißt, still wird oder der Server das Gerät vergessen hat, und wiederholt
 * Meldungen, die nicht angekommen sind.
 */
export function openRemoteLink({
  createSource,
  report,
  onHello,
  onOrder,
}: {
  createSource: () => OrderSource;
  /** Schickt den Stand hinüber und wirft, wenn er nicht angekommen ist. */
  report: (answers: string | undefined) => Promise<void>;
  onHello: () => void;
  onOrder: (message: RemotePlayerOrderMessage) => void;
}): RemoteLink {
  let source: OrderSource | null = null;
  let isGone = false;
  let isOpen = false;
  let connectFailures = 0;
  let reportFailures = 0;
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let reportTimer: ReturnType<typeof setTimeout> | undefined;
  let silenceTimer: ReturnType<typeof setTimeout> | undefined;
  /** Auftrag, dessen Erledigung der Server noch nicht gehört hat. */
  let unanswered: string | undefined;

  const pauseAfter = (failures: number) =>
    RETRY_MS[Math.min(failures, RETRY_MS.length - 1)] ?? 60_000;

  const drop = () => {
    clearTimeout(silenceTimer);
    clearTimeout(reportTimer);
    clearTimeout(connectTimer);
    source?.close();
    source = null;
    isOpen = false;
  };
  const restart = (pauseMs: number) => {
    drop();
    connectTimer = setTimeout(connect, pauseMs);
  };

  const tell = async (answers?: string): Promise<void> => {
    const stream = source;
    if (!stream || !isOpen) return;
    if (answers !== undefined) unanswered = answers;
    const sent = unanswered;
    try {
      await report(sent);
    } catch (error) {
      // Die Leitung von damals gibt es nicht mehr, die neue meldet selbst.
      if (source !== stream) return;
      const pause = pauseAfter(reportFailures);
      reportFailures += 1;
      if (error instanceof SonoraApiClientError && error.statusCode === 404) {
        restart(pause);
      } else {
        clearTimeout(reportTimer);
        reportTimer = setTimeout(() => void tell(), pause);
      }
      return;
    }
    if (unanswered === sent) unanswered = undefined;
    reportFailures = 0;
  };

  function connect(): void {
    if (isGone) return;
    const stream = createSource();
    source = stream;
    const expectMore = () => {
      clearTimeout(silenceTimer);
      silenceTimer = setTimeout(() => {
        restart(0);
      }, SILENCE_MS);
    };
    const listen = (
      type: string,
      heard: (event: MessageEvent<string>) => void,
    ) => {
      stream.addEventListener(type, (event) => {
        if (source !== stream) return;
        expectMore();
        heard(event);
      });
    };
    listen('hello', () => {
      connectFailures = 0;
      isOpen = true;
      onHello();
      void tell();
    });
    listen('ping', () => undefined);
    listen('order', (event) => {
      onOrder(JSON.parse(event.data) as RemotePlayerOrderMessage);
    });
    stream.onerror = () => {
      if (source !== stream) return;
      isOpen = false;
      // Solange der Browser es selbst noch einmal versucht, reicht warten.
      if (stream.readyState !== CLOSED) return;
      const pause = pauseAfter(connectFailures);
      connectFailures += 1;
      restart(pause);
    };
    expectMore();
  }

  connect();
  return {
    tell,
    isOpen: () => isOpen,
    close: () => {
      isGone = true;
      drop();
    },
  };
}
