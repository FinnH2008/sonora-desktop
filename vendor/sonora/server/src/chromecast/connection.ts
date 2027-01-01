/** Eine Leitung zu einem Cast-Gerät: Fragen, Antworten, Lebenszeichen. */
import tls from 'node:tls';
import { UpstreamError } from '@sonora/core';
import {
  CAST_NS,
  type CastMessage,
  createFrameReader,
  encodeCastFrame,
} from './protocol.js';

export type CastPayload = Record<string, unknown>;

export interface CastConnection {
  readonly isOpen: boolean;
  /** Schickt eine Frage und wartet auf die Antwort mit derselben Nummer. */
  request(
    destinationId: string,
    namespace: string,
    payload: CastPayload,
  ): Promise<CastPayload>;
  send(destinationId: string, namespace: string, payload: CastPayload): void;
  close(): void;
}

export interface CastConnectionOptions {
  host: string;
  port: number;
  timeoutMs: number;
  onEvent: (message: CastMessage, payload: CastPayload) => void;
  onClose: () => void;
}

const SENDER_ID = 'sender-0';
const HEARTBEAT_MS = 5_000;

function parsePayload(text: string): CastPayload | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object'
      ? (value as CastPayload)
      : null;
  } catch {
    return null;
  }
}

export function openCastConnection(
  options: CastConnectionOptions,
): Promise<CastConnection> {
  return new Promise((resolve, reject) => {
    const waiting = new Map<
      number,
      { done: (payload: CastPayload) => void; fail: (err: Error) => void }
    >();
    const read = createFrameReader();
    let requestId = 0;
    let open = false;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let silentBeats = 0;

    // Cast devices identify themselves with their own certificate, which no
    // public authority signs, so it cannot be checked. The caller only ever
    // passes private LAN addresses here.
    const socket = tls.connect({
      host: options.host,
      port: options.port,
      rejectUnauthorized: false,
    });
    const deadline = setTimeout(() => {
      socket.destroy();
    }, options.timeoutMs);
    deadline.unref();

    const send = (
      destinationId: string,
      namespace: string,
      payload: CastPayload,
    ): void => {
      if (socket.destroyed) return;
      socket.write(
        encodeCastFrame({
          sourceId: SENDER_ID,
          destinationId,
          namespace,
          payload: JSON.stringify(payload),
        }),
      );
    };

    const connection: CastConnection = {
      get isOpen() {
        return open;
      },
      send,
      request(destinationId, namespace, payload) {
        requestId += 1;
        const id = requestId;
        return new Promise((done, fail) => {
          if (socket.destroyed) {
            fail(new UpstreamError('Das Cast-Gerät ist nicht erreichbar'));
            return;
          }
          const timer = setTimeout(() => {
            waiting.delete(id);
            fail(new UpstreamError('Das Cast-Gerät antwortet nicht'));
          }, options.timeoutMs);
          timer.unref();
          waiting.set(id, {
            done: (answer) => {
              clearTimeout(timer);
              done(answer);
            },
            fail: (err) => {
              clearTimeout(timer);
              fail(err);
            },
          });
          send(destinationId, namespace, { ...payload, requestId: id });
        });
      },
      close() {
        socket.destroy();
      },
    };

    socket.once('secureConnect', () => {
      clearTimeout(deadline);
      open = true;
      send('receiver-0', CAST_NS.connection, { type: 'CONNECT' });
      heartbeat = setInterval(() => {
        silentBeats += 1;
        if (silentBeats > 3) {
          socket.destroy();
          return;
        }
        send('receiver-0', CAST_NS.heartbeat, { type: 'PING' });
      }, HEARTBEAT_MS);
      heartbeat.unref();
      resolve(connection);
    });

    socket.on('data', (chunk: Buffer) => {
      silentBeats = 0;
      const messages = read(chunk);
      if (!messages) {
        socket.destroy();
        return;
      }
      for (const message of messages) {
        const payload = parsePayload(message.payload);
        if (!payload) continue;
        if (message.namespace === CAST_NS.heartbeat) {
          if (payload.type === 'PING') {
            send(message.sourceId, CAST_NS.heartbeat, { type: 'PONG' });
          }
          continue;
        }
        const id = payload.requestId;
        const pending = typeof id === 'number' ? waiting.get(id) : undefined;
        if (pending && typeof id === 'number') {
          waiting.delete(id);
          pending.done(payload);
        }
        options.onEvent(message, payload);
      }
    });

    socket.on('error', () => {
      // 'close' follows and cleans up
    });

    socket.once('close', () => {
      clearTimeout(deadline);
      if (heartbeat) clearInterval(heartbeat);
      const lost = new UpstreamError(
        'Das Cast-Gerät ist nicht erreichbar, prüfe, ob beide im selben Netz sind',
      );
      for (const pending of waiting.values()) pending.fail(lost);
      waiting.clear();
      if (open) {
        open = false;
        options.onClose();
      } else {
        reject(lost);
      }
    });
  });
}
