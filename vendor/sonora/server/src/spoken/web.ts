import { NotFoundError, UpstreamError, ValidationError } from '@sonora/core';
import type { z } from 'zod';
import { validateAndResolveExternalUrl } from '../url-guard.js';

const MAX_REDIRECTS = 10;
/** Podcast hosts send listeners through chains of counters every time. */
const REMEMBER_TARGET_MS = 10 * 60_000;
const MAX_REMEMBERED = 200;

export interface WebOptions {
  fetchImpl?: typeof fetch | undefined;
  /** Rejects addresses in the own network. */
  validateUrl?: ((url: string) => Promise<string>) | undefined;
}

export interface OpenOptions {
  headers?: Record<string, string>;
  signal: AbortSignal;
  /** Goes straight to where the last request ended up. */
  remembersTarget?: boolean;
}

const LABEL = 'Adresse';

/** Listeners tap a cover and never see the address, so the label only confuses. */
async function validatePublicUrl(url: string): Promise<string> {
  try {
    return await validateAndResolveExternalUrl(url, {
      allowHttp: true,
      allowPrivateNetwork: false,
      label: LABEL,
    });
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    throw new ValidationError(err.message.replace(`${LABEL}: `, ''));
  }
}

/** Fetches from the open web and follows redirects only to public addresses. */
export class PublicWeb {
  private readonly fetchImpl: typeof fetch;
  private readonly validateUrl: (url: string) => Promise<string>;
  private readonly targets = new Map<string, { url: string; until: number }>();

  constructor(options: WebOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.validateUrl = options.validateUrl ?? validatePublicUrl;
  }

  /** Answers with any final status; only an unreachable server throws. */
  async open(url: string, options: OpenOptions): Promise<Response> {
    const known = this.targets.get(url);
    if (options.remembersTarget && known && known.until > Date.now()) {
      const response = await this.follow(known.url, options);
      if (response.ok || response.status === 416) return response;
      await response.body?.cancel().catch(() => undefined);
      this.targets.delete(url);
    }
    return this.follow(url, options, url);
  }

  async text(
    url: string,
    options: OpenOptions & { maxBytes: number },
  ): Promise<{ response: Response; text: string }> {
    const response = await this.open(url, options);
    if (response.status === 304) return { response, text: '' };
    await assertOk(response);
    const bytes = await readCapped(response, options.maxBytes);
    return { response, text: decodeText(bytes, response.headers) };
  }

  async json<T>(
    url: string,
    schema: z.ZodType<T>,
    signal: AbortSignal,
  ): Promise<T> {
    const { text } = await this.text(url, {
      signal,
      headers: { accept: 'application/json' },
      maxBytes: 8 * 1024 * 1024,
    });
    try {
      return schema.parse(JSON.parse(text));
    } catch (err) {
      throw new UpstreamError('Die Antwort war nicht zu verstehen.', {
        cause: err,
      });
    }
  }

  private async follow(
    start: string,
    options: OpenOptions,
    rememberAs?: string,
  ): Promise<Response> {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const safeUrl = await this.validateUrl(url);
      let response: Response;
      try {
        response = await this.fetchImpl(safeUrl, {
          redirect: 'manual',
          signal: options.signal,
          headers: { 'user-agent': 'Sonora/1.0 (Podcast)', ...options.headers },
        });
      } catch (err) {
        if (options.signal.aborted) throw err;
        throw new UpstreamError('Der Anbieter ist gerade nicht erreichbar.', {
          cause: err,
        });
      }
      const location = response.headers.get('location');
      if (
        ![301, 302, 303, 307, 308].includes(response.status) ||
        location === null
      ) {
        if (options.remembersTarget && rememberAs && response.ok && hop > 0) {
          this.remember(rememberAs, safeUrl);
        }
        return response;
      }
      await response.body?.cancel().catch(() => undefined);
      url = new URL(location, safeUrl).toString();
    }
    throw new UpstreamError('Der Anbieter leitet immer nur weiter.');
  }

  private remember(from: string, url: string): void {
    this.targets.delete(from);
    this.targets.set(from, { url, until: Date.now() + REMEMBER_TARGET_MS });
    if (this.targets.size > MAX_REMEMBERED) {
      const [oldest] = this.targets.keys();
      if (oldest !== undefined) this.targets.delete(oldest);
    }
  }
}

/** Remembers answers for a while, so typing back and forth asks only once. */
export class AnswerCache<T> {
  private readonly answers = new Map<string, { until: number; value: T }>();

  constructor(
    private readonly freshMs: number,
    private readonly maxAnswers = 100,
  ) {}

  async get(key: string, ask: () => Promise<T>): Promise<T> {
    const known = this.answers.get(key);
    if (known && known.until > Date.now()) return known.value;
    const value = await ask();
    this.answers.delete(key);
    this.answers.set(key, { until: Date.now() + this.freshMs, value });
    const [oldest] = this.answers.keys();
    if (this.answers.size > this.maxAnswers && oldest !== undefined) {
      this.answers.delete(oldest);
    }
    return value;
  }
}

export async function assertOk(response: Response): Promise<void> {
  if (response.ok) return;
  await response.body?.cancel().catch(() => undefined);
  if (response.status === 404 || response.status === 410) {
    throw new NotFoundError('Das gibt es beim Anbieter nicht mehr.');
  }
  throw new UpstreamError(
    `Der Anbieter hat mit einem Fehler geantwortet (HTTP ${String(response.status)}).`,
  );
}

export async function readCapped(
  response: Response,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new UpstreamError('Die Antwort des Anbieters ist zu groß.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** Older feeds are not always UTF-8 and only say so in their first line. */
function decodeText(bytes: Buffer, headers: Headers): string {
  const declared =
    /<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(
      bytes.subarray(0, 200).toString('latin1'),
    )?.[1] ??
    /charset=["']?([\w-]+)/i.exec(headers.get('content-type') ?? '')?.[1] ??
    'utf-8';
  try {
    return new TextDecoder(declared).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}
