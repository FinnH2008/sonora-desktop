import { DesktopError, OfflineError } from './errors.js';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Dauert eine Antwort länger, prüft ein kurzer Anruf, ob der Server lebt. */
const SUSPICIOUS_AFTER_MS = 4000;
const PROBE_TIMEOUT_MS = 3500;
const RETRY_EVERY_MS = 10_000;

export interface ServerIdentity {
  origin: string;
  name: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Fragt eine Adresse, ob dort ein Sonora-Server antwortet. */
export async function identifyServer(
  fetchImpl: FetchLike,
  origin: string,
  timeoutMs: number,
): Promise<ServerIdentity | null> {
  const ask = async (path: string): Promise<unknown> => {
    const response = await fetchImpl(`${origin}${path}`, {
      headers: { accept: 'application/json' },
      credentials: 'omit',
      // Leitet der Server auf HTTPS um, gilt die sichere Adresse, und die
      // steht als eigener Vorschlag in der Liste.
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok ? ((await response.json()) as unknown) : null;
  };
  const health = await ask('/healthz');
  if (!isRecord(health) || typeof health.appName !== 'string') return null;
  const session = await ask('/api/auth/session');
  if (!isRecord(session) || typeof session.setupRequired !== 'boolean') {
    return null;
  }
  return { origin, name: health.appName };
}

/** Welche Adressen zu einer Eingabe wie „musik.example.de“ passen könnten. */
export function candidateOrigins(input: string): string[] {
  const trimmed = input.trim();
  if (trimmed === '') return [];
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
  const parse = (raw: string): string | null => {
    try {
      const url = new URL(raw);
      return url.protocol === 'http:' || url.protocol === 'https:'
        ? url.origin
        : null;
    } catch {
      return null;
    }
  };
  if (hasScheme) {
    const origin = parse(trimmed);
    if (!origin) return [];
    return origin.startsWith('http:')
      ? [origin, origin.replace('http:', 'https:')]
      : [origin];
  }
  const plain = parse(`http://${trimmed}`);
  const secure = parse(`https://${trimmed}`);
  if (!plain || !secure) return [];
  const { hostname, port } = new URL(plain);
  const isLocal =
    /^[\d.]+$/.test(hostname) ||
    hostname.startsWith('[') ||
    !hostname.includes('.') ||
    /\.(?:local|lan|home|fritz\.box|internal)$/.test(hostname);
  if (!isLocal) return [secure, plain];
  return port === '' ? [plain.concat(':3000'), plain, secure] : [plain, secure];
}

export async function findServer(
  fetchImpl: FetchLike,
  input: string,
): Promise<ServerIdentity> {
  const candidates = candidateOrigins(input);
  if (candidates.length === 0) {
    throw new DesktopError(
      'ADDRESS_INVALID',
      'Das ist keine Adresse. Sie sieht zum Beispiel so aus: 192.168.1.20:3000',
    );
  }
  let certificateProblem = false;
  let somethingAnswered = false;
  const answers = await Promise.all(
    candidates.map(async (origin) => {
      try {
        const found = await identifyServer(fetchImpl, origin, 6000);
        somethingAnswered ||= found === null;
        return found;
      } catch (error) {
        if (error instanceof SyntaxError) somethingAnswered = true;
        if (error instanceof Error && /ERR_CERT/.test(error.message)) {
          certificateProblem = true;
        }
        return null;
      }
    }),
  );
  const found = answers.find((answer) => answer !== null);
  if (found) return found;
  if (certificateProblem) {
    throw new DesktopError(
      'CERTIFICATE',
      'Der Server hat kein gültiges Zertifikat. Im Heimnetz geht es auch mit http:// davor.',
    );
  }
  throw new DesktopError(
    'SERVER_NOT_FOUND',
    somethingAnswered
      ? 'Dort antwortet etwas, aber kein Sonora. Stimmt der Port?'
      : 'Unter dieser Adresse antwortet niemand. Läuft der Server, und bist du im richtigen Netz?',
  );
}

/** Die Leitung zum Server: hängt die Sitzung an und merkt, wenn er weg ist. */
export class ServerLink {
  private reachable = true;
  private probing: Promise<boolean> | null = null;
  private retryTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly options: {
      fetch: FetchLike;
      onReachableChange: () => void;
      getOrigin: () => string | null;
      getToken: () => string | null;
      isOfflineChosen: () => boolean;
    },
  ) {}

  get connection(): 'online' | 'lost' | 'chosen' {
    if (this.options.isOfflineChosen()) return 'chosen';
    return this.reachable ? 'online' : 'lost';
  }

  get isOnline(): boolean {
    return this.connection === 'online' && this.options.getOrigin() !== null;
  }

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const origin = this.options.getOrigin();
    if (!this.isOnline || !origin) throw new OfflineError();

    const abort = new AbortController();
    const outer = init.signal;
    const forwardAbort = () => {
      abort.abort();
    };
    if (outer?.aborted) forwardAbort();
    outer?.addEventListener('abort', forwardAbort, { once: true });
    // Ein ausgeschalteter Rechner antwortet nicht mit einem Fehler, sondern gar
    // nicht. Damit niemand eine halbe Minute wartet, fragt die App kurz nach.
    const suspicion = setTimeout(() => {
      void this.probe().then((alive) => {
        if (!alive) abort.abort();
      });
    }, SUSPICIOUS_AFTER_MS);

    try {
      const headers = new Headers(init.headers);
      const token = this.options.getToken();
      if (token) headers.set('x-sonora-session', token);
      const response = await this.options.fetch(`${origin}${path}`, {
        ...init,
        headers,
        credentials: 'omit',
        signal: abort.signal,
      });
      const type = response.headers.get('content-type') ?? '';
      if (
        [502, 503, 504].includes(response.status) &&
        !type.includes('application/json')
      ) {
        // Der Proxy davor lebt, Sonora dahinter nicht.
        this.setReachable(false);
        throw new OfflineError();
      }
      return response;
    } catch (error) {
      if (error instanceof OfflineError || outer?.aborted) throw error;
      if (await this.probe()) {
        throw new DesktopError(
          'CONNECTION_BROKEN',
          'Die Verbindung zum Server ist abgerissen. Versuch es noch einmal.',
          502,
        );
      }
      throw new OfflineError();
    } finally {
      clearTimeout(suspicion);
    }
  }

  /** Holt JSON; alles außer 2xx ist ein Fehler. */
  async getJson(path: string, signal?: AbortSignal): Promise<unknown> {
    const response = await this.request(path, {
      headers: { accept: 'application/json' },
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new DesktopError(
        'HTTP_ERROR',
        `Der Server hat mit ${String(response.status)} geantwortet.`,
        response.status,
      );
    }
    return (await response.json()) as unknown;
  }

  /** Prüft die Leitung und stellt den Zustand danach ein. */
  probe(): Promise<boolean> {
    this.probing ??= this.askHealth().finally(() => {
      this.probing = null;
    });
    return this.probing;
  }

  /** Nach einem Serverwechsel: wieder von vorn vertrauen. */
  reset(): void {
    this.setReachable(true);
  }

  dispose(): void {
    if (this.retryTimer) clearInterval(this.retryTimer);
    this.retryTimer = null;
  }

  private async askHealth(): Promise<boolean> {
    const origin = this.options.getOrigin();
    if (!origin) return false;
    let alive: boolean;
    try {
      const response = await this.options.fetch(`${origin}/healthz`, {
        credentials: 'omit',
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      alive = response.ok;
      await response.body?.cancel();
    } catch {
      alive = false;
    }
    if (origin === this.options.getOrigin()) this.setReachable(alive);
    return alive;
  }

  private setReachable(reachable: boolean): void {
    if (!reachable && !this.retryTimer) {
      this.retryTimer = setInterval(() => {
        void this.probe();
      }, RETRY_EVERY_MS);
      this.retryTimer.unref();
    }
    if (reachable && this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.reachable === reachable) return;
    this.reachable = reachable;
    this.options.onReachableChange();
  }
}
