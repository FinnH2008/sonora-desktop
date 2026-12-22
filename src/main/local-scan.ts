import type { Album, Artist, Track } from '@sonora/core';
import { AlbumReleaseTypeSchema } from '@sonora/core';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Library } from './library.js';
import {
  type AudioTags,
  audioKind,
  findCoverFile,
  type Picture,
  readTags,
} from './local-tags.js';
import { fold } from './offline-api.js';

export interface ScanProgress {
  done: number;
  total: number;
  /** Dateien in Formaten, die die App nicht spielen kann. */
  skipped: number;
}

export interface ScanOptions {
  library: Library;
  folders: readonly string[];
  /** Verkleinert ein Bild; `null` heißt: so lassen, wie es ist. */
  shrinkImage: (picture: Picture) => Picture | null;
  onProgress: (progress: ScanProgress) => void;
  signal: AbortSignal;
}

interface FoundFile {
  file: string;
  size: number;
  mtimeMs: number;
}

interface Folder {
  directory: string;
  root: string;
  files: FoundFile[];
  coverFile: string | null;
}

const CHUNK = 60;
const PARALLEL = 4;

export function localId(kind: string, value: string): string {
  return createHash('sha256')
    .update(`${kind}|${value}`)
    .digest('hex')
    .slice(0, 24);
}

export function libraryId(folder: string): string {
  return localId('library', folder);
}

/** Liegt `file` in `folder`? */
export function isInside(folder: string, file: string): boolean {
  const relative = path.relative(folder, file);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) &&
      relative !== '..' &&
      !path.isAbsolute(relative))
  );
}

/** Sucht alle Musikdateien, ohne Verknüpfungen zu folgen. */
async function walk(
  root: string,
  unreadable: string[],
  signal: AbortSignal,
): Promise<{ folders: Folder[]; skipped: number }> {
  const folders: Folder[] = [];
  let skipped = 0;
  const waiting = [root];
  while (waiting.length > 0) {
    signal.throwIfAborted();
    const directory = waiting.pop() ?? root;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(directory, { withFileTypes: true });
    } catch {
      unreadable.push(directory);
      continue;
    }
    const names: string[] = [];
    const files: FoundFile[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name.startsWith('$')) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        waiting.push(full);
      } else if (entry.isFile()) {
        names.push(entry.name);
        const kind = audioKind(entry.name);
        if (kind === 'unplayable') skipped += 1;
        if (kind !== 'playable') continue;
        const stats = await fs.promises.stat(full).catch(() => null);
        if (!stats) unreadable.push(full);
        else {
          files.push({
            file: full,
            size: stats.size,
            mtimeMs: Math.round(stats.mtimeMs),
          });
        }
      }
    }
    if (files.length === 0) continue;
    files.sort((a, b) => a.file.localeCompare(b.file, 'de', { numeric: true }));
    const cover = findCoverFile(names);
    folders.push({
      directory,
      root,
      files,
      coverFile: cover ? path.join(directory, cover) : null,
    });
  }
  return { folders, skipped };
}

/** Ordner wie „CD 2“ gehören zum Album eine Ebene höher. */
function albumFolder(directory: string): string {
  return /^(?:cd|disc|disk)\s*\d+$/i.test(path.basename(directory))
    ? path.dirname(directory)
    : directory;
}

function describeAlbum(
  tags: AudioTags,
  folder: Folder,
): { id: string; title: string } | null {
  const home = albumFolder(folder.directory);
  if (!tags.album) {
    // Lose Dateien ganz oben sind kein Album.
    return home === folder.root
      ? null
      : { id: localId('album', home), title: path.basename(home) };
  }
  const owner = tags.albumArtist ? `a:${fold(tags.albumArtist)}` : `d:${home}`;
  return {
    id: localId('album', `${fold(tags.album)}|${owner}`),
    title: tags.album,
  };
}

function saveArtist(library: Library, name: string): string {
  const id = localId('artist', fold(name));
  if (!library.artists.has(id)) {
    const now = new Date().toISOString();
    const artist: Artist = {
      id,
      name,
      normalizedName: fold(name),
      sortName: null,
      mbid: null,
      createdAt: now,
      updatedAt: now,
    };
    library.saveArtist(artist);
  }
  return id;
}

/** Fasst zusammen, was die Titel über ihr Album sagen. */
function saveAlbum(library: Library, id: string): void {
  const items = [...library.tracks.values()].filter(
    ({ track }) => track.albumId === id,
  );
  const first = items[0];
  if (!first) return;
  const raw = items.map(({ track }) => track.rawTags as Partial<AudioTags>);
  const owners = new Set(
    items.map(
      ({ track }, index) => raw[index]?.albumArtist ?? track.artistName ?? '',
    ),
  );
  const isCompilation =
    raw.some((tags) => tags.isCompilation) || owners.size > 1;
  const [owner = ''] = owners;
  const albumArtist = owners.size === 1 && owner ? owner : null;
  const artistId = albumArtist ? saveArtist(library, albumArtist) : null;
  const years = raw.map((tags) => tags.year ?? 0).filter((year) => year > 0);
  const type = AlbumReleaseTypeSchema.safeParse(
    raw.find((tags) => tags.releaseType)?.releaseType,
  );
  const title = first.track.albumTitle ?? '';
  const now = new Date().toISOString();
  const album: Album = {
    id,
    title,
    normalizedTitle: fold(title),
    sortTitle: null,
    albumArtistId: artistId,
    releaseYear: years.length > 0 ? Math.min(...years) : null,
    isCompilation,
    releaseType: type.success
      ? type.data
      : isCompilation
        ? 'compilation'
        : 'album',
    mbid: null,
    mbReleaseGroupId: null,
    coverArtPath: library.hasCover(id) ? 'cover' : null,
    replaygainAlbumGain: first.track.replaygainAlbumGain,
    replaygainAlbumPeak: null,
    createdAt: library.albums.get(id)?.album.createdAt ?? now,
    updatedAt: now,
  };
  library.saveAlbum({
    album,
    artists:
      artistId && albumArtist
        ? [{ artistId, artistName: albumArtist, position: 0 }]
        : [],
  });
}

async function saveCover(
  { library, shrinkImage }: ScanOptions,
  id: string,
  picture: Picture,
): Promise<void> {
  const { mime, data } = shrinkImage(picture) ?? picture;
  if (/^image\/(?:jpe?g|png|webp|gif|bmp)$/i.test(mime)) {
    await library.saveCover(id, mime, data);
  }
}

async function readCoverFile(file: string): Promise<Picture | null> {
  const data = await fs.promises.readFile(file).catch(() => null);
  if (!data) return null;
  const type = path.extname(file).slice(1).toLowerCase().replace('jpg', 'jpeg');
  return { mime: `image/${type}`, data };
}

/** Liest neue und geänderte Dateien eines Ordners und legt sie ab. */
async function readChunk(
  options: ScanOptions,
  folder: Folder,
  files: readonly FoundFile[],
): Promise<number> {
  const { library } = options;
  let skipped = 0;
  const waiting = [...files];
  const read: { found: FoundFile; tags: AudioTags }[] = [];
  const work = async () => {
    for (let found = waiting.shift(); found; found = waiting.shift()) {
      const tags = await readTags(found.file).catch(() => null);
      if (tags) read.push({ found, tags });
      else skipped += 1;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  options.signal.throwIfAborted();

  const covered = new Set<string>();
  const albums = new Map<AudioTags, ReturnType<typeof describeAlbum>>();
  for (const { found, tags } of read) {
    const album = describeAlbum(tags, folder);
    albums.set(tags, album);
    const coverId = album?.id ?? localId('track', found.file);
    if (covered.has(coverId)) continue;
    const picture =
      tags.picture ??
      (folder.coverFile && album && !library.hasCover(coverId)
        ? await readCoverFile(folder.coverFile)
        : null);
    if (!picture) continue;
    covered.add(coverId);
    await saveCover(options, coverId, picture);
  }
  options.signal.throwIfAborted();

  const now = new Date().toISOString();
  library.transaction(() => {
    const touched = new Set<string>();
    for (const { found, tags } of read) {
      const id = localId('track', found.file);
      const album = albums.get(tags) ?? null;
      const artists = tags.artists.map((artistName, position) => ({
        artistId: saveArtist(library, artistName),
        artistName,
        role: position === 0 ? ('main' as const) : ('featured' as const),
        position,
      }));
      const before = library.tracks.get(id)?.track;
      if (before?.albumId) touched.add(before.albumId);
      if (album) touched.add(album.id);
      const track: Track = {
        id,
        libraryId: libraryId(folder.root),
        albumId: album?.id ?? null,
        primaryArtistId: artists[0]?.artistId ?? null,
        artistName: tags.artists[0] ?? null,
        albumTitle: album?.title ?? null,
        title: tags.title,
        trackNumber: tags.trackNumber,
        discNumber: tags.discNumber,
        durationMs: tags.durationMs,
        filePath: path.relative(folder.root, found.file).replaceAll('\\', '/'),
        fileSizeBytes: found.size,
        fileMtimeMs: found.mtimeMs,
        fileHashSha256: id,
        codec: tags.codec,
        container: tags.container,
        bitrateKbps: tags.bitrateKbps,
        sampleRateHz: tags.sampleRateHz,
        channels: tags.channels,
        bitsPerSample: tags.bitsPerSample,
        mbid: null,
        mbReleaseTrackId: null,
        replaygainTrackGain: tags.trackGain,
        replaygainTrackPeak: null,
        replaygainAlbumGain: tags.albumGain,
        replaygainAlbumPeak: null,
        rawTags: {
          albumArtist: tags.albumArtist,
          year: tags.year,
          isCompilation: tags.isCompilation,
          releaseType: tags.releaseType,
        },
        coverArtPath: library.hasCover(album?.id ?? id) ? 'cover' : null,
        deletedAt: null,
        createdAt: before?.createdAt ?? now,
        updatedAt: now,
      };
      library.saveTrack(
        {
          track,
          artists,
          genres: tags.genres.map((name) => ({
            id: localId('genre', fold(name)),
            name,
          })),
          lyrics: tags.lyrics
            ? {
                trackId: id,
                instrumental: false,
                fetchedAt: now,
                ...tags.lyrics,
              }
            : null,
          features: null,
          file: found.file,
        },
        tags.mime,
        found.size,
      );
    }
    for (const id of touched) saveAlbum(library, id);
  });
  return skipped;
}

/**
 * Gleicht die Ordner mit der Bibliothek ab. Nur neue und geänderte Dateien
 * werden gelesen. Ist ein Ordner gerade nicht erreichbar, etwa weil die
 * Festplatte nicht steckt, bleiben seine Titel in der Liste.
 */
export async function scanFolders(options: ScanOptions): Promise<ScanProgress> {
  const { library, folders, signal, onProgress } = options;
  const unreadable: string[] = [];
  const progress: ScanProgress = { done: 0, total: 0, skipped: 0 };
  const found: Folder[] = [];
  for (const folder of folders) {
    const result = await walk(folder, unreadable, signal);
    found.push(...result.folders);
    progress.skipped += result.skipped;
  }

  const seen = new Set<string>();
  const changed = found.map((folder) => ({
    folder,
    files: folder.files.filter(({ file, size, mtimeMs }) => {
      const id = localId('track', file);
      // Überlappende Ordner führen dieselbe Datei nur einmal.
      if (seen.has(id)) return false;
      seen.add(id);
      const known = library.tracks.get(id)?.track;
      return (
        known?.fileSizeBytes !== size ||
        known.fileMtimeMs !== mtimeMs ||
        known.libraryId !== libraryId(folder.root)
      );
    }),
  }));
  progress.total = changed.reduce((sum, { files }) => sum + files.length, 0);
  onProgress({ ...progress });

  library.removeTracks(
    [...library.tracks]
      .filter(
        ([id, { file = '' }]) =>
          !seen.has(id) &&
          !(
            folders.some((folder) => isInside(folder, file)) &&
            unreadable.some((place) => isInside(place, file))
          ),
      )
      .map(([id]) => id),
  );

  for (const { folder, files } of changed) {
    for (let start = 0; start < files.length; start += CHUNK) {
      const chunk = files.slice(start, start + CHUNK);
      progress.skipped += await readChunk(options, folder, chunk);
      progress.done += chunk.length;
      onProgress({ ...progress });
    }
  }
  return progress;
}
