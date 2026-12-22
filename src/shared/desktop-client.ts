import type { DesktopEvent } from './state.js';

/** Spricht mit dem Hauptprozess; alles läuft über dieselbe Adresse. */
export async function callDesktop<T>(
  route: string,
  body: Record<string, unknown> = {},
): Promise<T> {
  const response = await fetch(`/__desktop/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as T & { error?: { message?: string } };
  if (!response.ok) {
    throw new Error(data.error?.message ?? 'Das hat nicht geklappt.');
  }
  return data;
}

/** Hört dauerhaft zu, was die App meldet, und verbindet sich notfalls neu. */
export function listenToDesktop(
  onEvent: (event: DesktopEvent) => void,
): () => void {
  const abort = new AbortController();
  const listen = async () => {
    const response = await fetch('/__desktop/events', { signal: abort.signal });
    if (!response.body) return;
    const reader = response.body
      .pipeThrough(new TextDecoderStream())
      .getReader();
    let rest = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      const lines = (rest + value).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (line) onEvent(JSON.parse(line) as DesktopEvent);
      }
    }
  };
  const run = () => {
    void listen()
      .catch(() => undefined)
      .then(() => {
        if (!abort.signal.aborted) setTimeout(run, 500);
      });
  };
  run();
  return () => {
    abort.abort();
  };
}
