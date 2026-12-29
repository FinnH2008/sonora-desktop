import type { AiQuestion } from '@sonora/core';
import { DesktopError } from '../errors.js';
import { json } from '../http.js';
import type { OwnAi } from './own-ai.js';

const ROUTE = /^\/api\/v1\/ai-playlists\/(status|wake|generate|refine)$/;

/** Reicht eine Anfrage an den Server weiter, so wie die App das immer tut. */
export type Relay = (request: Request) => Promise<Response>;

export function isAiRoute(pathname: string): boolean {
  return ROUTE.test(pathname);
}

function readQuestion(data: unknown): AiQuestion | null {
  const question = (data as { question?: AiQuestion } | null)?.question;
  return question && Array.isArray(question.messages) ? question : null;
}

/**
 * Setzt die KI dieses Rechners an die Stelle der KI des Servers. Der sucht
 * weiter die Titel aus, fragt aber hier nach. Die Oberfläche merkt nichts davon.
 */
export async function answerWithOwnAi(
  ai: OwnAi,
  request: Request,
  relay: Relay,
): Promise<Response> {
  const url = new URL(request.url);
  const route = ROUTE.exec(url.pathname)?.[1];
  if (route === 'status') {
    const response = await relay(request);
    if (!response.ok) return response;
    await ai.ready;
    return json({ ...((await response.json()) as object), ...ai.status });
  }
  if (route === 'wake') {
    void ai.wake().catch(() => undefined);
    return json({ status: 'ok' }, 202);
  }

  await ai.ready;
  ai.assertReady();
  const { signal } = request;
  const post = (pathname: string, body: unknown) =>
    relay(
      new Request(new URL(pathname, url), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  let response = await post(url.pathname, {
    ...((await request.json()) as object),
    engine: 'client',
  });
  for (;;) {
    if (!response.ok) return response;
    const data: unknown = await response.json();
    const question = readQuestion(data);
    if (!question) return json(data, response.status);
    const answer = await ai.ask(question, signal).then(
      (content) => ({ content }),
      (error: unknown) => ({
        problem:
          error instanceof DesktopError
            ? error.message
            : 'Der Wunsch wurde abgebrochen.',
      }),
    );
    response = await post(
      `/api/v1/ai-playlists/questions/${encodeURIComponent(question.id)}/answer`,
      answer,
    );
  }
}
