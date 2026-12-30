import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { RipAlbum, RipSettings } from '../../shared/rip.js';

const run = promisify(execFile);
const MAX_NAME = 80;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Ein Name, den Windows als Datei und Ordner annimmt. */
export function safeName(name: string, fallback: string): string {
  const clean = name
    .replace(/[<>:"/\\|?*\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME)
    .replace(/[. ]+$/, '')
    .replace(/^\.+/, '');
  if (!clean) return fallback;
  return RESERVED.test(clean) ? `${clean}_` : clean;
}

/** Ein neuer Ordner für das Album; Vorhandenes wird nie überschrieben. */
export async function makeAlbumFolder(
  root: string,
  album: RipAlbum,
): Promise<string> {
  const parent = path.join(root, safeName(album.artist, 'Unbekannt'));
  await fs.promises.mkdir(parent, { recursive: true });
  const name = safeName(album.title, 'CD');
  for (let count = 1; ; count += 1) {
    const folder = path.join(
      parent,
      count > 1 ? `${name} (${String(count)})` : name,
    );
    try {
      await fs.promises.mkdir(folder);
      return folder;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

function codec({ format, mp3 }: RipSettings): string[] {
  if (format === 'flac') return ['-c:a', 'flac', '-compression_level', '8'];
  if (format === 'm4a') return ['-c:a', 'aac', '-b:a', '256k'];
  const quality = mp3 === 'v0' ? ['-q:a', '0'] : ['-b:a', `${mp3}k`];
  return ['-c:a', 'libmp3lame', ...quality, '-id3v2_version', '3'];
}

/** Macht aus dem rohen Ton eines Titels eine Datei mit allen Angaben. */
export async function encodeTrack(options: {
  ffmpeg: string;
  settings: RipSettings;
  album: RipAlbum;
  number: number;
  pcm: string;
  cover: string | null;
  folder: string;
  signal: AbortSignal;
}): Promise<string> {
  const { album, number, cover, settings } = options;
  const track = album.tracks.find((each) => each.number === number);
  const title = track?.title || `Titel ${String(number)}`;
  const file = path.join(
    options.folder,
    `${String(number).padStart(2, '0')} ${safeName(title, 'Titel')}.${settings.format}`,
  );
  const tags: Record<string, string> = {
    title,
    artist: track?.artist || album.artist,
    album: album.title,
    album_artist: album.artist,
    date: album.year,
    track: `${String(number)}/${String(album.tracks.length)}`,
    ...(album.releaseId && { MUSICBRAINZ_ALBUMID: album.releaseId }),
  };
  await run(
    options.ffmpeg,
    [
      ...['-v', 'error', '-nostdin', '-n'],
      ...['-f', 's16le', '-ar', '44100', '-ac', '2', '-i', options.pcm],
      ...(cover ? ['-i', cover] : []),
      ...['-map', '0:a'],
      ...(cover
        ? ['-map', '1:v', '-c:v', 'copy', '-disposition:v', 'attached_pic']
        : []),
      ...codec(settings),
      ...Object.entries(tags).flatMap(([key, value]) =>
        value ? ['-metadata', `${key}=${value}`] : [],
      ),
      file,
    ],
    { signal: options.signal, windowsHide: true },
  );
  return file;
}
