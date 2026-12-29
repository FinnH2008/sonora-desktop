import crypto from 'node:crypto';
import {
  type AiQuestionResponse,
  type AnswerAiQuestionRequest,
  NotFoundError,
  UpstreamError,
} from '@sonora/core';
import type { AskLlm } from './ai-chat.js';

/** So lange darf ein Gerät an einer Antwort sitzen, samt Laden des Modells. */
const ANSWER_TIMEOUT_MS = 10 * 60_000;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function defer<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  // Niemand wartet mehr darauf, wenn die App weg ist.
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

interface Job {
  /** Was die App als Nächstes bekommt: eine Frage oder das Ergebnis. */
  next: Deferred<unknown>;
  open: { id: string; answer: Deferred<string>; timer: NodeJS.Timeout } | null;
}

/**
 * Vermittelt Fragen an ein Modell, das auf dem Gerät der App läuft. Der Server
 * kann die App nicht anrufen, deshalb antwortet er mit der Frage, und die App
 * holt sich mit der Antwort die nächste ab, bis die Playlist fertig ist.
 */
export class AiQuestionDesk {
  /** Je Nutzer der neueste Wunsch. */
  private readonly jobs = new Map<string, Job>();

  /** Beginnt eine Arbeit und liefert ihre erste Frage oder das Ergebnis. */
  start<T>(
    userId: string,
    work: (ask: AskLlm) => Promise<T>,
  ): Promise<T | AiQuestionResponse> {
    this.cancel(userId, 'Ein neuer Wunsch ist dazwischengekommen.');
    const job: Job = { next: defer<unknown>(), open: null };
    this.jobs.set(userId, job);
    const ask: AskLlm = (question) => {
      if (this.jobs.get(userId) !== job) {
        return Promise.reject(new UpstreamError('Dieser Wunsch ist vorbei.'));
      }
      const id = crypto.randomUUID();
      const answer = defer<string>();
      const timer = setTimeout(() => {
        this.cancel(userId, 'Die KI auf deinem Gerät hat nicht geantwortet.');
      }, ANSWER_TIMEOUT_MS);
      timer.unref();
      job.open = { id, answer, timer };
      const response: AiQuestionResponse = {
        question: {
          id,
          messages: question.messages,
          schema: question.format.schema,
          temperature: question.temperature,
          maxTokens: question.maxTokens,
        },
      };
      job.next.resolve(response);
      return answer.promise;
    };
    const first = job.next.promise;
    work(ask)
      .then(
        (result) => {
          job.next.resolve(result);
        },
        (error: unknown) => {
          job.next.reject(error);
        },
      )
      .finally(() => {
        if (this.jobs.get(userId) === job) this.jobs.delete(userId);
      });
    return first as Promise<T | AiQuestionResponse>;
  }

  /** Nimmt eine Antwort an und liefert die nächste Frage oder das Ergebnis. */
  answer(
    userId: string,
    questionId: string,
    answer: AnswerAiQuestionRequest,
  ): Promise<unknown> {
    const job = this.jobs.get(userId);
    if (!job?.open || job.open.id !== questionId) {
      throw new NotFoundError(
        'Diese Frage ist nicht mehr offen. Fang den Wunsch noch einmal an.',
      );
    }
    const { open } = job;
    clearTimeout(open.timer);
    job.open = null;
    job.next = defer<unknown>();
    const { promise } = job.next;
    if ('content' in answer) open.answer.resolve(answer.content);
    else open.answer.reject(new UpstreamError(answer.problem));
    return promise;
  }

  close(): void {
    for (const userId of [...this.jobs.keys()]) {
      this.cancel(userId, 'Der Server wird gerade beendet.');
    }
  }

  private cancel(userId: string, reason: string): void {
    const job = this.jobs.get(userId);
    if (!job) return;
    this.jobs.delete(userId);
    if (!job.open) return;
    clearTimeout(job.open.timer);
    job.open.answer.reject(new UpstreamError(reason));
    job.open = null;
  }
}
