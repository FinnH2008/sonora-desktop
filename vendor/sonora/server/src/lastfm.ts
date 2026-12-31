import { createHash } from 'node:crypto';
import {
  type EnvConfig,
  type LastfmStatusResponse,
  UpstreamError,
  ValidationError,
} from '@sonora/core';
import type { LastfmJob, SonoraRepositories } from '@sonora/db';
import { buildPoliteUserAgent } from './lyrics.js';

export const LASTFM_KEY_SETTING = 'lastfm.api_key';
export const LASTFM_SECRET_SETTING = 'lastfm.shared.secret';

const TIMEOUT_MS = 8_000;
const MAX_ATTEMPTS = 8;
/** Last.fm zählt nur Titel, die länger als 30 Sekunden sind. */
const MIN_DURATION_MS = 30_000;
/** Fehlernummern von Last.fm. */
const INVALID_SESSION = 9;
const TEMPORARY = new Set([8, 11, 16, 29]);

interface Context {
  config: EnvConfig;
  repos: SonoraRepositories;
}

interface Keys {
  apiKey: string;
  secret: string;
}

export class LastfmError extends UpstreamError {
  constructor(
    message: string,
    /** Fehlernummer von Last.fm; `null` bei Netz- und HTTP-Fehlern. */
    readonly lastfmCode: number | null = null,
  ) {
    super(message);
  }
}

export function readLastfmKeys(repos: SonoraRepositories): Keys | null {
  const settings = repos.settings.listSettings();
  const read = (key: string): string => {
    const value = settings.find((setting) => setting.key === key)?.value;
    return typeof value === 'string' ? value.trim() : '';
  };
  const apiKey = read(LASTFM_KEY_SETTING);
  const secret = read(LASTFM_SECRET_SETTING);
  return apiKey && secret ? { apiKey, secret } : null;
}

/** Signatur, wie Last.fm sie verlangt: sortierte Paare, Geheimnis, MD5. */
export function signLastfm(
  params: Record<string, string>,
  secret: string,
): string {
  const joined = Object.keys(params)
    .sort()
    .map((name) => `${name}${params[name] ?? ''}`)
    .join('');
  return createHash('md5').update(`${joined}${secret}`, 'utf8').digest('hex');
}

async function call(
  config: EnvConfig,
  keys: Keys,
  method: string,
  params: Record<string, string>,
): Promise<unknown> {
  const signed = { ...params, method, api_key: keys.apiKey };
  const body = new URLSearchParams({
    ...signed,
    api_sig: signLastfm(signed, keys.secret),
    format: 'json',
  });
  let response: Response;
  try {
    response = await fetch(config.LASTFM_BASE_URL, {
      method: 'POST',
      redirect: 'error',
      headers: { 'User-Agent': buildPoliteUserAgent(config.APP_NAME) },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new LastfmError('Last.fm ist gerade nicht erreichbar.');
  }
  const data: unknown = await response.json().catch(() => null);
  if (typeof data === 'object' && data !== null && 'error' in data) {
    const code = Number(data.error);
    const text = 'message' in data ? String(data.message) : 'unbekannt';
    throw new LastfmError(`Last.fm meldet: ${text}`, code);
  }
  if (!response.ok || data === null) {
    throw new LastfmError(
      `Last.fm antwortet mit HTTP ${String(response.status)}.`,
    );
  }
  return data;
}

function requireKeys(repos: SonoraRepositories): Keys {
  const keys = readLastfmKeys(repos);
  if (!keys) {
    throw new ValidationError(
      'Last.fm ist noch nicht eingerichtet. Trage die Schlüssel in der Verwaltung unter „Dienste“ ein.',
    );
  }
  return keys;
}

export function getLastfmStatus(
  userId: string,
  repos: SonoraRepositories,
): LastfmStatusResponse {
  const account = repos.lastfm.get(userId);
  return {
    configured: readLastfmKeys(repos) !== null,
    connected: account.sessionKey !== null,
    waiting: account.sessionKey === null && account.pendingToken !== null,
    username: account.username,
    enabled: account.enabled,
    lastScrobbledAt: account.lastScrobbledAt,
    lastError: account.lastError,
    counts: repos.lastfm.counts(userId),
  };
}

/** Erster Schritt: Token holen und die Seite zum Bestätigen nennen. */
export async function startLastfmLogin(
  userId: string,
  { config, repos }: Context,
): Promise<string> {
  const keys = requireKeys(repos);
  const data = await call(config, keys, 'auth.getToken', {});
  const token =
    typeof data === 'object' && data !== null && 'token' in data
      ? String(data.token)
      : '';
  if (!token) throw new LastfmError('Last.fm hat kein Token geschickt.');
  repos.lastfm.save(userId, { pendingToken: token, lastError: null });
  const url = new URL('https://www.last.fm/api/auth/');
  url.searchParams.set('api_key', keys.apiKey);
  url.searchParams.set('token', token);
  return url.toString();
}

/** Zweiter Schritt, nachdem man bei Last.fm zugestimmt hat. */
export async function finishLastfmLogin(
  userId: string,
  { config, repos }: Context,
): Promise<void> {
  const keys = requireKeys(repos);
  const token = repos.lastfm.get(userId).pendingToken;
  if (!token) {
    throw new ValidationError('Starte die Verbindung zuerst neu.');
  }
  const data = await call(config, keys, 'auth.getSession', { token });
  const session =
    typeof data === 'object' && data !== null && 'session' in data
      ? (data.session as { name?: unknown; key?: unknown })
      : null;
  if (typeof session?.key !== 'string' || typeof session.name !== 'string') {
    throw new LastfmError('Last.fm hat keine Anmeldung geschickt.');
  }
  repos.lastfm.save(userId, {
    sessionKey: session.key,
    username: session.name,
    pendingToken: null,
    enabled: true,
    lastError: null,
  });
}

function trackParams(
  trackId: string,
  repos: SonoraRepositories,
): Record<string, string> | null {
  const track = repos.catalog.getTrackById(trackId);
  if (!track.primaryArtistId || track.durationMs < MIN_DURATION_MS) return null;
  const params: Record<string, string> = {
    artist: repos.catalog.getArtistById(track.primaryArtistId).name,
    track: track.title,
    duration: String(Math.round(track.durationMs / 1000)),
  };
  if (track.albumId) {
    params.album = repos.catalog.getAlbumById(track.albumId).title;
  }
  if (track.trackNumber !== null) {
    params.trackNumber = String(track.trackNumber);
  }
  if (track.mbid) params.mbid = track.mbid;
  return params;
}

/** Ein zu Ende gehörter Titel. `true`, wenn er jetzt wartet. */
export function enqueueLastfmScrobble(
  userId: string,
  trackId: string,
  playedAtIso: string | undefined,
  repos: SonoraRepositories,
): boolean {
  const account = repos.lastfm.get(userId);
  if (!account.sessionKey || !account.enabled || !readLastfmKeys(repos)) {
    return false;
  }
  const params = trackParams(trackId, repos);
  if (!params) return false;
  const at = playedAtIso ? Date.parse(playedAtIso) : Number.NaN;
  repos.lastfm.enqueue(
    userId,
    Math.floor((Number.isFinite(at) ? at : Date.now()) / 1000),
    params,
  );
  return true;
}

/** „Läuft gerade“. Scheitert still: Der Hinweis ist sofort wieder alt. */
export async function sendLastfmNowPlaying(
  userId: string,
  trackId: string,
  { config, repos }: Context,
): Promise<boolean> {
  const account = repos.lastfm.get(userId);
  const keys = readLastfmKeys(repos);
  if (!keys || !account.sessionKey || !account.enabled) return false;
  const params = trackParams(trackId, repos);
  if (!params) return false;
  try {
    await call(config, keys, 'track.updateNowPlaying', {
      ...params,
      sk: account.sessionKey,
    });
    return true;
  } catch (err) {
    repos.lastfm.save(userId, {
      lastError: err instanceof Error ? err.message : 'Unbekannter Fehler',
    });
    return false;
  }
}

const inFlight = new Set<string>();

async function deliver(
  job: LastfmJob,
  keys: Keys,
  { config, repos }: Context,
): Promise<boolean> {
  const sessionKey = repos.lastfm.get(job.userId).sessionKey;
  if (!sessionKey) return false;
  try {
    await call(config, keys, 'track.scrobble', {
      ...job.payload,
      timestamp: String(job.listenedAtSec),
      sk: sessionKey,
    });
    repos.lastfm.markSent(job.id);
    repos.lastfm.save(job.userId, {
      lastScrobbledAt: new Date().toISOString(),
      lastError: null,
    });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unbekannter Fehler';
    const code = err instanceof LastfmError ? err.lastfmCode : null;
    if (code === INVALID_SESSION) {
      // Zugriff bei Last.fm entzogen: neu verbinden, Titel bleiben liegen.
      repos.lastfm.save(job.userId, { sessionKey: null, lastError: message });
      return false;
    }
    const isRetry =
      (code === null || TEMPORARY.has(code)) &&
      job.attemptCount + 1 < MAX_ATTEMPTS;
    const delayMs = Math.min(3_600_000, 2 ** job.attemptCount * 5_000);
    repos.lastfm.markError(
      job.id,
      message,
      isRetry ? new Date(Date.now() + delayMs).toISOString() : null,
    );
    repos.lastfm.save(job.userId, { lastError: message });
    return false;
  }
}

export async function flushLastfmQueue(
  context: Context,
  userId: string | null = null,
): Promise<{ sent: number; failed: number }> {
  const result = { sent: 0, failed: 0 };
  const keys = readLastfmKeys(context.repos);
  if (!keys) return result;
  for (const job of context.repos.lastfm.listDue(userId)) {
    if (inFlight.has(job.id)) continue;
    inFlight.add(job.id);
    try {
      if (await deliver(job, keys, context)) result.sent += 1;
      else result.failed += 1;
    } finally {
      inFlight.delete(job.id);
    }
  }
  return result;
}
