import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  type DiscTrack,
  MIN_TRACK_SECTORS,
  MP3_KBPS,
} from '../../shared/disc.js';
import { DesktopError } from '../errors.js';

export const SECTOR_BYTES = 2352;
const BYTES_PER_SECOND = 44_100 * 4;
/** So laut ist eine übliche CD von heute. */
const TARGET_LUFS = -12;
const MOST_BOOST_DB = 6;
const MOST_CUT_DB = -15;
/** Länger dürfen Namen auf einer Daten-CD nicht sein. */
const MAX_FILE_NAME = 60;

/** Liest aus Sonora, gleich ob mit Server oder ohne. */
export type ReadMusic = (
  path: string,
  signal: AbortSignal,
) => Promise<Response>;

export interface PrepareOptions {
  tracks: readonly DiscTrack[];
  isLevelled: boolean;
  /** Leerer Ordner, in dem alles entsteht. */
  directory: string;
  ffmpeg: string;
  read: ReadMusic;
  signal: AbortSignal;
  onProgress: (done: number) => void;
}

interface Source {
  file: string;
  mime: string;
}

function unreadable(track: DiscTrack, cause?: unknown): DesktopError {
  return new DesktopError(
    'UNREADABLE',
    `„${track.title}“ lässt sich nicht lesen. Nimm den Titel von der CD und versuch es noch einmal.`,
    400,
    { cause },
  );
}

/** Startet FFmpeg und sammelt, was es zu sagen hat. */
async function convert(
  ffmpeg: string,
  args: string[],
  signal: AbortSignal,
  onSound?: (chunk: Buffer) => Promise<void> | void,
): Promise<string> {
  signal.throwIfAborted();
  const child = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-y', ...args], {
    signal,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  ended.catch(() => undefined);
  let notes = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (text: string) => {
    notes = (notes + text).slice(-8000);
  });
  for await (const chunk of child.stdout) await onSound?.(chunk as Buffer);
  const code = await ended;
  if (code !== 0) throw new Error(`FFmpeg endet mit ${String(code)}: ${notes}`);
  return notes;
}

/** Wie viel lauter oder leiser der Titel auf die CD kommt, in Dezibel. */
async function measureGain(
  ffmpeg: string,
  file: string,
  signal: AbortSignal,
): Promise<number> {
  const notes = await convert(
    ffmpeg,
    ['-i', file, '-map', '0:a:0', '-af', 'ebur128=framelog=quiet'].concat(
      '-f',
      'null',
      '-',
    ),
    signal,
  );
  const loudness = Number(/I:\s+(-?[\d.]+) LUFS/.exec(notes)?.[1]);
  // Stille hat keine Lautheit; sie bleibt, wie sie ist.
  if (!Number.isFinite(loudness) || loudness < -60) return 0;
  return Math.min(MOST_BOOST_DB, Math.max(MOST_CUT_DB, TARGET_LUFS - loudness));
}

function gainFilters(gain: number): string[] {
  if (Math.abs(gain) < 0.3) return [];
  return [
    `volume=${gain.toFixed(2)}dB`,
    ...(gain > 0 ? ['alimiter=limit=0.95:level=disabled'] : []),
  ];
}

/** Holt die Titel im Voraus, damit beim Umwandeln niemand wartet. */
class Sources {
  private readonly started = new Map<number, Promise<Source>>();

  constructor(private readonly options: PrepareOptions) {}

  take(index: number): Promise<Source> {
    const { tracks } = this.options;
    for (const wanted of [index, index + 1]) {
      const track = tracks[wanted];
      if (!track || this.started.has(wanted)) continue;
      const source = this.fetch(track, wanted);
      source.catch(() => undefined);
      this.started.set(wanted, source);
    }
    const source = this.started.get(index);
    if (!source) throw new RangeError(`Titel ${String(index)} gibt es nicht.`);
    return source;
  }

  private async fetch(track: DiscTrack, index: number): Promise<Source> {
    const { directory, read, signal } = this.options;
    const response = await read(
      `/api/stream/${encodeURIComponent(track.id)}?format=raw&maxBitrate=9216`,
      signal,
    );
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw unreadable(track);
    }
    const file = path.join(directory, `quelle-${String(index)}`);
    await pipeline(
      Readable.fromWeb(response.body as never),
      fs.createWriteStream(file),
      { signal },
    );
    return { file, mime: response.headers.get('content-type') ?? '' };
  }
}

/** Geht alle Titel der Reihe nach durch und räumt hinter sich auf. */
async function eachTrack(
  options: PrepareOptions,
  work: (
    track: DiscTrack,
    source: Source,
    gain: number,
    report: (done: number) => void,
  ) => Promise<void>,
): Promise<void> {
  const { tracks, ffmpeg, isLevelled, signal, onProgress } = options;
  const sources = new Sources(options);
  for (const [index, track] of tracks.entries()) {
    const source = await sources.take(index);
    try {
      const gain = isLevelled
        ? await measureGain(ffmpeg, source.file, signal)
        : 0;
      await work(track, source, gain, (done) => {
        onProgress((index + Math.min(1, done)) / tracks.length);
      });
    } catch (error) {
      if (signal.aborted || error instanceof DesktopError) throw error;
      if (error instanceof Error && 'code' in error) throw error;
      throw unreadable(track, error);
    }
    await fs.promises.rm(source.file, { force: true });
    onProgress((index + 1) / tracks.length);
  }
}

/**
 * Macht aus allen Titeln eine einzige lange Tondatei. Weil die Grenzen der
 * Titel nur Marken darin sind, bleibt ein lückenloses Album lückenlos.
 */
export async function prepareSound(
  options: PrepareOptions,
): Promise<{ pcm: string; sectors: number[] }> {
  const { directory, ffmpeg, signal } = options;
  const pcm = path.join(directory, 'ton.pcm');
  const file = await fs.promises.open(pcm, 'w');
  const ends: number[] = [];
  let written = 0;
  try {
    await eachTrack(options, async (track, source, gain, report) => {
      const start = written;
      const length = (track.durationMs / 1000) * BYTES_PER_SECOND;
      await convert(
        ffmpeg,
        [
          '-v',
          'error',
          '-i',
          source.file,
          '-map',
          '0:a:0',
          '-af',
          [
            ...gainFilters(gain),
            'aresample=44100:filter_size=64:cutoff=0.97:dither_method=triangular',
          ].join(','),
          '-ac',
          '2',
          '-c:a',
          'pcm_s16le',
          '-f',
          's16le',
          '-',
        ],
        signal,
        async (chunk) => {
          await file.write(chunk);
          written += chunk.length;
          if (length > 0) report((written - start) / length);
        },
      );
      if (written === start) throw unreadable(track);
      const missing =
        (MIN_TRACK_SECTORS + 1) * SECTOR_BYTES - (written - start);
      if (missing > 0) {
        await file.write(Buffer.alloc(missing));
        written += missing;
      }
      ends.push(Math.round(written / SECTOR_BYTES));
    });
    const last = Math.ceil(written / SECTOR_BYTES);
    ends[ends.length - 1] = last;
    await file.truncate(last * SECTOR_BYTES);
  } finally {
    await file.close();
  }
  return {
    pcm,
    sectors: ends.map((end, index) => end - (ends[index - 1] ?? 0)),
  };
}

/** Ein Dateiname, den Windows, Mac und jedes Autoradio lesen. */
export function fileName(track: DiscTrack, index: number, count: number) {
  const number = String(index + 1).padStart(count > 99 ? 3 : 2, '0');
  const name =
    `${number} ${track.artist ? `${track.artist} - ` : ''}${track.title}`
      .normalize('NFC')
      .replace(/[<>:"/\\|?*\p{Cc}]/gu, ' ')
      .replace(/\s+/g, ' ')
      .slice(0, MAX_FILE_NAME)
      .replace(/[. ]+$/, '');
  return `${name}.mp3`;
}

/** Legt jeden Titel als MP3 in einen Ordner. Was schon eine ist, bleibt es. */
export async function prepareFiles(
  options: PrepareOptions,
): Promise<{ folder: string }> {
  const { directory, ffmpeg, signal, tracks } = options;
  const folder = path.join(directory, 'musik');
  await fs.promises.mkdir(folder);
  let index = 0;
  await eachTrack(options, async (track, source, gain) => {
    const isReady = gain === 0 && /mpeg|mp3/i.test(source.mime);
    const filters = gainFilters(gain);
    await convert(
      ffmpeg,
      [
        '-v',
        'error',
        '-i',
        source.file,
        '-map',
        '0:a:0',
        ...(isReady
          ? ['-c:a', 'copy']
          : [
              ...(filters.length > 0 ? ['-af', filters.join(',')] : []),
              '-ac',
              '2',
              '-ar',
              '44100',
              '-c:a',
              'libmp3lame',
              '-b:a',
              `${String(MP3_KBPS)}k`,
            ]),
        '-map_metadata',
        '-1',
        '-id3v2_version',
        '3',
        '-write_id3v1',
        '1',
        ...Object.entries({
          title: track.title,
          artist: track.artist,
          album: track.album,
          track: String(index + 1),
        }).flatMap(([key, value]) => ['-metadata', `${key}=${value}`]),
        '-f',
        'mp3',
        path.join(folder, fileName(track, index, tracks.length)),
      ],
      signal,
    );
    index += 1;
  });
  return { folder };
}
