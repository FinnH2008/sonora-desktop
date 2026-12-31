import { spawn } from 'node:child_process';
import { UpstreamError, ValidationError } from '@sonora/core';
import { z } from 'zod';

export const ACOUSTID_KEY_SETTING = 'acoustid.api_key';
export const DEFAULT_ACOUSTID_BASE_URL = 'https://api.acoustid.org';

/** So viel vom Anfang genügt Chromaprint. */
const FINGERPRINT_SECONDS = 120;
const FFMPEG_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_MATCHES = 5;
/** Erlaubt sind drei Anfragen pro Sekunde. */
const MIN_INTERVAL_MS = 350;

export interface AcoustIdMatch {
  /** 0 bis 1: wie gut der Klang passt. */
  score: number;
  recordingMbid: string;
  title: string;
  artists: string[];
  album: string | null;
}

/** Chromaprint-Fingerabdruck, so wie AcoustID ihn erwartet. */
export function fingerprintFile(
  filePath: string,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        '-i',
        filePath,
        '-map',
        '0:a:0',
        '-t',
        String(FINGERPRINT_SECONDS),
        '-f',
        'chromaprint',
        '-fp_format',
        'base64',
        '-',
      ],
      {
        shell: false,
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: FFMPEG_TIMEOUT_MS,
        ...(signal ? { signal } : {}),
      },
    );
    const chunks: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => {
      reject(new ValidationError('ffmpeg ließ sich nicht starten.'));
    });
    child.on('close', (code) => {
      const fingerprint = Buffer.concat(chunks).toString('ascii').trim();
      if (code === 0 && fingerprint) resolve(fingerprint);
      else {
        reject(
          new ValidationError(
            'Für diese Datei ließ sich kein Klang-Fingerabdruck erzeugen.',
          ),
        );
      }
    });
  });
}

const ResponseSchema = z.object({
  status: z.string(),
  results: z
    .array(
      z.object({
        score: z.number(),
        recordings: z
          .array(
            z.object({
              id: z.string(),
              title: z.string().optional(),
              artists: z.array(z.object({ name: z.string() })).optional(),
              releasegroups: z
                .array(
                  z.object({
                    title: z.string().optional(),
                    type: z.string().optional(),
                    secondarytypes: z.array(z.string()).optional(),
                  }),
                )
                .optional(),
            }),
          )
          .optional(),
      }),
    )
    .optional(),
});

/** Bevorzugt ein reguläres Album vor Samplern und Singles. */
function pickAlbum(
  groups: ReadonlyArray<{
    title?: string | undefined;
    type?: string | undefined;
    secondarytypes?: string[] | undefined;
  }>,
): string | null {
  const album = groups.find(
    (group) => group.type === 'Album' && !group.secondarytypes?.length,
  );
  return (album ?? groups[0])?.title ?? null;
}

export function parseAcoustIdResponse(data: unknown): AcoustIdMatch[] {
  const parsed = ResponseSchema.safeParse(data);
  if (!parsed.success || parsed.data.status !== 'ok') {
    throw new UpstreamError(
      'AcoustID hat die Anfrage abgelehnt. Prüfe den Schlüssel unter „Dienste“.',
    );
  }
  const matches: AcoustIdMatch[] = [];
  const seen = new Set<string>();
  for (const result of parsed.data.results ?? []) {
    for (const recording of result.recordings ?? []) {
      const artists = (recording.artists ?? []).map((artist) => artist.name);
      if (!recording.title || artists.length === 0) continue;
      const key = `${recording.title}\n${artists.join(';')}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push({
        score: result.score,
        recordingMbid: recording.id,
        title: recording.title,
        artists,
        album: pickAlbum(recording.releasegroups ?? []),
      });
    }
  }
  return matches.sort((a, b) => b.score - a.score).slice(0, MAX_MATCHES);
}

let nextRequestAt = 0;

export interface IdentifyOptions {
  apiKey: string;
  durationMs: number;
  baseUrl?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  signal?: AbortSignal | undefined;
}

/** Erkennt eine Datei an ihrem Klang. */
export async function identifyByFingerprint(
  filePath: string,
  options: IdentifyOptions,
): Promise<AcoustIdMatch[]> {
  const fingerprint = await fingerprintFile(filePath, options.signal);
  const wait = nextRequestAt - Date.now();
  nextRequestAt = Math.max(Date.now(), nextRequestAt) + MIN_INTERVAL_MS;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  let data: unknown;
  try {
    const response = await (options.fetchImpl ?? fetch)(
      `${options.baseUrl ?? DEFAULT_ACOUSTID_BASE_URL}/v2/lookup`,
      {
        method: 'POST',
        redirect: 'error',
        body: new URLSearchParams({
          client: options.apiKey,
          duration: String(Math.round(options.durationMs / 1000)),
          fingerprint,
          meta: 'recordings releasegroups compress',
        }),
        signal: AbortSignal.any([
          AbortSignal.timeout(REQUEST_TIMEOUT_MS),
          ...(options.signal ? [options.signal] : []),
        ]),
      },
    );
    data = await response.json();
  } catch {
    throw new UpstreamError('AcoustID ist gerade nicht erreichbar.');
  }
  return parseAcoustIdResponse(data);
}
