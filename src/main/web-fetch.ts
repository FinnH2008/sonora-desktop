import type { FetchLike } from './server-link.js';

/** Antworten, die lange offen bleiben: Ton, Radio und Neuigkeiten. */
const LONG_LIVED =
  /\/(?:api\/stream\/[^/?]+|radio-stations\/[^/]+\/stream|events)(?:\?|$)/;

/**
 * Electron schließt die Verbindung nicht, wenn niemand mehr zuhört: Jedes
 * weggeklickte Lied hielt eine fest, und mehr als sechs je Server erlaubt
 * Chromium nicht. Danach stand die ganze App. Hier endet mit dem Zuhören auch
 * die Anfrage.
 */
export function closeWhenUnread(fetchImpl: FetchLike): FetchLike {
  return async (url, init = {}) => {
    const abort = new AbortController();
    const outer = init.signal;
    const forward = () => {
      abort.abort(outer?.reason);
    };
    if (outer?.aborted) forward();
    outer?.addEventListener('abort', forward, { once: true });
    const release = () => {
      outer?.removeEventListener('abort', forward);
    };

    let response: Response;
    try {
      response = await fetchImpl(url, { ...init, signal: abort.signal });
    } catch (error) {
      release();
      throw error;
    }
    if (!response.body) {
      release();
      return response;
    }
    const reader = response.body.getReader();
    const body = new ReadableStream<Uint8Array>({
      pull: async (controller) => {
        try {
          const { done, value } = await reader.read();
          if (done) {
            release();
            controller.close();
          } else {
            controller.enqueue(value);
          }
        } catch (error) {
          release();
          controller.error(error);
        }
      },
      cancel: () => {
        release();
        abort.abort();
      },
    });
    const { status, statusText, headers } = response;
    return new Response(body, { status, statusText, headers });
  };
}

/** Ton bekommt eigene Leitungen, damit er Seiten und Covern keine nimmt. */
export function twoLanes(normal: FetchLike, longLived: FetchLike): FetchLike {
  return (url, init) => (LONG_LIVED.test(url) ? longLived : normal)(url, init);
}
