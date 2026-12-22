import type { AudioCodec, LyricsLine, TrackLyrics } from '@sonora/core';
import { type IAudioMetadata, parseFile } from 'music-metadata';
import fs from 'node:fs';
import path from 'node:path';

/** Was Chromium abspielt; andere Formate zählt der Einleser nur. */
const PLAYABLE: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.m4b': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
};
const UNPLAYABLE = new Set([
  '.wma',
  '.aif',
  '.aiff',
  '.ape',
  '.wv',
  '.alac',
  '.dsf',
  '.dff',
  '.mpc',
]);
const COVER_NAMES =
  /^(?:cover|folder|front|albumart|album)\.(?:jpe?g|png|webp)$/i;

export function audioKind(name: string): 'playable' | 'unplayable' | null {
  const extension = path.extname(name).toLowerCase();
  if (extension in PLAYABLE) return 'playable';
  return UNPLAYABLE.has(extension) ? 'unplayable' : null;
}

export function findCoverFile(names: readonly string[]): string | undefined {
  return names.find((name) => COVER_NAMES.test(name));
}

export interface Picture {
  mime: string;
  data: Uint8Array;
}

export interface AudioTags {
  title: string;
  artists: string[];
  albumArtist: string | null;
  album: string | null;
  year: number | null;
  isCompilation: boolean;
  releaseType: string | null;
  trackNumber: number | null;
  discNumber: number;
  genres: string[];
  durationMs: number;
  codec: AudioCodec;
  container: string;
  mime: string;
  bitrateKbps: number | null;
  sampleRateHz: number | null;
  channels: number | null;
  bitsPerSample: number | null;
  trackGain: number | null;
  albumGain: number | null;
  lyrics: Pick<
    TrackLyrics,
    'source' | 'isSynced' | 'rawLyrics' | 'lines'
  > | null;
  picture: Picture | null;
}

/** „03 - Wer - Was.mp3“ sagt genug, wenn die Datei keine Angaben hat. */
export function readFileName(file: string): {
  title: string;
  artist: string | null;
  trackNumber: number | null;
} {
  const name = path.basename(file, path.extname(file)).replaceAll('_', ' ');
  const match = /^(?:(\d{1,3})(?:\s*[.)-]\s*|\s+))?(.+)$/.exec(name.trim());
  const rest = match?.[2]?.trim() ?? name;
  const split = /^(.+?)\s+[-–]\s+(.+)$/.exec(rest);
  return {
    title: split?.[2] ?? rest,
    artist: split?.[1] ?? null,
    trackNumber: match?.[1] ? Number(match[1]) : null,
  };
}

/** Liest Liedtext mit Zeitmarken wie „[01:23.45]Zeile“. */
export function parseLrc(raw: string): {
  isSynced: boolean;
  lines: LyricsLine[];
} {
  const shift = Number(/^\s*\[offset:\s*([+-]?\d+)\s*\]/im.exec(raw)?.[1] ?? 0);
  const lines: LyricsLine[] = [];
  for (const row of raw.split(/\r?\n/)) {
    const marks = [...row.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    const text = row.replace(/\[[^\]]*\]/g, '').trim();
    for (const [, minutes, seconds, fraction = '0'] of marks) {
      const ms = Number(fraction.padEnd(3, '0').slice(0, 3));
      const at = Number(minutes) * 60_000 + Number(seconds) * 1000 + ms;
      lines.push({ timeMs: Math.max(0, at - shift), text });
    }
  }
  if (lines.length > 0) {
    return { isSynced: true, lines: lines.sort((a, b) => a.timeMs - b.timeMs) };
  }
  return {
    isSynced: false,
    lines: raw
      .split(/\r?\n/)
      .filter((row) => row.trim() !== '')
      .map((text) => ({ timeMs: 0, text: text.trim() })),
  };
}

function classify(
  extension: string,
  { format }: IAudioMetadata,
): { codec: AudioCodec; container: string } | null {
  const codec = `${format.codec ?? ''} ${format.container ?? ''}`.toLowerCase();
  if (codec.includes('alac') || codec.includes('apple lossless')) return null;
  if (codec.includes('opus')) return { codec: 'opus', container: 'Ogg/Opus' };
  switch (extension) {
    case '.mp3':
      return { codec: 'mp3', container: 'MPEG' };
    case '.flac':
      return { codec: 'flac', container: 'FLAC' };
    case '.wav':
      return { codec: 'wav', container: 'WAV' };
    case '.ogg':
    case '.oga':
      return codec.includes('flac')
        ? { codec: 'flac', container: 'Ogg/FLAC' }
        : { codec: 'vorbis', container: 'Ogg' };
    default:
      return { codec: 'aac', container: 'M4A/AAC' };
  }
}

async function readLyrics(
  file: string,
  { common }: IAudioMetadata,
): Promise<AudioTags['lyrics']> {
  const sidecar = `${file.slice(0, -path.extname(file).length)}.lrc`;
  const raw = await fs.promises.readFile(sidecar, 'utf8').catch(() => null);
  if (raw?.trim()) {
    return { source: 'sidecar', rawLyrics: raw, ...parseLrc(raw) };
  }
  const own = common.lyrics?.[0];
  if (own?.syncText.length) {
    const lines = own.syncText.map((line) => ({
      timeMs: Math.max(0, Math.round(line.timestamp ?? 0)),
      text: line.text.trim(),
    }));
    return { source: 'embedded', rawLyrics: null, isSynced: true, lines };
  }
  if (own?.text?.trim()) {
    return { source: 'embedded', rawLyrics: own.text, ...parseLrc(own.text) };
  }
  return null;
}

const rounded = (value: number | undefined): number | null =>
  value === undefined || !Number.isFinite(value) ? null : Math.round(value);

const clean = (value: string | undefined): string | null => {
  // NUL-Zeichen stehen in alten ID3-Angaben gern am Ende.
  const trimmed = value?.replaceAll('\0', '').trim();
  return trimmed ? trimmed : null;
};

/** `null`: Das Format steckt zwar in der Datei, die App kann es nicht spielen. */
export async function readTags(file: string): Promise<AudioTags | null> {
  const extension = path.extname(file).toLowerCase();
  const metadata = await parseFile(file, { duration: true });
  const { common, format } = metadata;
  const kind = classify(extension, metadata);
  // Ohne Abtastrate steckt kein Ton darin: leere oder abgeschnittene Datei.
  if (!kind || !format.sampleRate) return null;
  const fallback = readFileName(file);
  const artists = [
    ...new Set((common.artists ?? []).map((name) => clean(name))),
  ].filter((name) => name !== null);
  const single = clean(common.artist);
  const picture =
    common.picture?.find((item) => /front/i.test(item.type ?? '')) ??
    common.picture?.[0];
  return {
    title: clean(common.title) ?? fallback.title,
    artists:
      artists.length > 0
        ? artists
        : [single ?? (common.title ? null : fallback.artist)].filter(
            (name) => name !== null,
          ),
    albumArtist: clean(common.albumArtist),
    album: clean(common.album),
    year: common.year ?? null,
    isCompilation: common.compilation ?? false,
    releaseType: clean(common.releaseType?.[0])?.toLowerCase() ?? null,
    trackNumber: common.trackNumber ?? fallback.trackNumber,
    discNumber: Math.max(1, common.discNumber ?? 1),
    genres: [
      ...new Set(
        (common.genres ?? [])
          .flatMap((genre) => genre.split(/[;/]/))
          .map((genre) => clean(genre)),
      ),
    ].filter((genre) => genre !== null),
    durationMs: rounded((format.duration ?? 0) * 1000) ?? 0,
    ...kind,
    mime: PLAYABLE[extension] ?? 'application/octet-stream',
    bitrateKbps: rounded((format.bitrate ?? NaN) / 1000),
    sampleRateHz: rounded(format.sampleRate),
    channels: rounded(format.numberOfChannels),
    bitsPerSample: rounded(format.bitsPerSample),
    trackGain: common.replayGainTrackGain?.dB ?? null,
    albumGain: common.replayGainAlbumGain?.dB ?? null,
    lyrics: await readLyrics(file, metadata),
    picture: picture ? { mime: picture.format, data: picture.data } : null,
  };
}
