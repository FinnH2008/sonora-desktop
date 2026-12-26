import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SpokenChapter } from '@sonora/core';
import type {
  AudiobookInput,
  KnownAudiobook,
  SonoraRepositories,
} from '@sonora/db';
import type { IAudioMetadata } from 'music-metadata';
import { cacheCoverImageBytes } from './cover.js';
import {
  isIgnoredMediaEntryName,
  parseAudioFileResilient,
  readSafeBinaryFile,
} from './metadata-utils.js';
import {
  type DiscoveredAudioFile,
  streamLibraryAudioFiles,
} from './scanner.js';

/** What browsers play without conversion, plus `.m4b`, the usual book file. */
export const SPOKEN_AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mp3',
  '.m4b',
  '.m4a',
  '.mp4',
  '.aac',
  '.ogg',
  '.oga',
  '.opus',
  '.flac',
  '.wav',
]);

const PARSE_AT_ONCE = 4;
const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MAX_CHAPTERS = 1000;
/** Shorter pieces are chapters with an album name of their own, not books. */
const MIN_SPLIT_BOOK_SEC = 20 * 60;
/** Separates the folder from the name of one of several books inside it. */
const SPLIT = '//';
const PART_FOLDER =
  /^(?:.*[\s_.([-])?(?:cd|disc|disk|dvd|kassette|cassette|tape|teil|part)[\s_.-]*\d{1,3}[)\]]?$/i;

export interface ScanAudiobookFolderOptions {
  coverCacheDir?: string | undefined;
  signal?: AbortSignal | undefined;
}

export interface AudiobookScanResult {
  /** `false` when the folder itself could not be read; nothing changed then. */
  isReadable: boolean;
  added: number;
  updated: number;
  removed: number;
}

/** One folder with audio, its CD folders included. */
interface Unit {
  directory: string;
  files: DiscoveredAudioFile[];
}

interface ParsedFile {
  file: DiscoveredAudioFile;
  durationSec: number;
  tags: IAudioMetadata['common'];
  chapters: SpokenChapter[];
}

const compareNames = new Intl.Collator('de', {
  numeric: true,
  sensitivity: 'base',
}).compare;

const directoryOf = (relativePath: string) => {
  const directory = path.posix.dirname(relativePath);
  return directory === '.' ? '' : directory;
};

/** `Dune/CD 1` belongs to `Dune`, but a `CD 1` right in the root stands alone. */
function unitDirectory(relativePath: string): string {
  const directory = directoryOf(relativePath);
  const parent = directoryOf(directory);
  return parent !== '' && PART_FOLDER.test(path.posix.basename(directory))
    ? parent
    : directory;
}

function signatureOf(files: readonly DiscoveredAudioFile[]): string {
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(
      `${file.relativePath}\0${String(file.sizeBytes)}\0${String(file.mtimeMs)}\n`,
    );
  }
  return hash.digest('hex');
}

const text = (value: string | undefined | null) => {
  const trimmed = value?.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed : null;
};

function readChapters(
  metadata: IAudioMetadata,
  durationSec: number,
): SpokenChapter[] {
  return (metadata.format.chapters ?? [])
    .map((chapter) => ({
      title: text(chapter.title) ?? '',
      startSec: chapter.start / (chapter.timeScale ?? 1),
    }))
    .filter(({ startSec }) => startSec >= 0 && startSec < durationSec)
    .sort((a, b) => a.startSec - b.startSec);
}

async function parseUnit(
  unit: Unit,
  signal: AbortSignal | undefined,
): Promise<ParsedFile[]> {
  const parsed: ParsedFile[] = [];
  const queue = [...unit.files];
  const work = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      if (signal?.aborted) return;
      try {
        const metadata = await parseAudioFileResilient(file.fullPath, {
          skipCovers: true,
          includeChapters: true,
          ...(signal ? { signal } : {}),
        });
        const durationSec = metadata.format.duration ?? 0;
        if (durationSec <= 0) continue;
        parsed.push({
          file,
          durationSec,
          tags: metadata.common,
          chapters: readChapters(metadata, durationSec),
        });
      } catch {
        // Eine kaputte Datei soll nicht das ganze Buch verstecken.
      }
    }
  };
  await Promise.all(Array.from({ length: PARSE_AT_ONCE }, work));
  return sortParts(parsed);
}

/** Folder by folder, then by track number if the numbers can be trusted. */
function sortParts(files: ParsedFile[]): ParsedFile[] {
  const byDirectory = new Map<string, ParsedFile[]>();
  for (const entry of files) {
    const directory = directoryOf(entry.file.relativePath);
    const group = byDirectory.get(directory);
    if (group) group.push(entry);
    else byDirectory.set(directory, [entry]);
  }
  return [...byDirectory.entries()]
    .sort(([a], [b]) => compareNames(a, b))
    .flatMap(([, group]) => {
      const place = ({ tags }: ParsedFile) =>
        (tags.disk.no ?? 1) * 100_000 + (tags.track.no ?? 0);
      const hasNumbers =
        group.every(({ tags }) => tags.track.no) &&
        new Set(group.map(place)).size === group.length;
      return group.sort((a, b) =>
        hasNumbers
          ? place(a) - place(b)
          : compareNames(a.file.relativePath, b.file.relativePath),
      );
    });
}

/** Album names often end with the number of the CD. */
const stripPart = (name: string) =>
  name
    .replace(
      /[\s,;:._([-]*(?:cd|disc|disk|kassette|teil|part)[\s_.-]*\d{1,3}(?:\s*(?:von|of|\/)\s*\d{1,3})?[)\]]?\s*$/i,
      '',
    )
    .trim() || name.trim();

/**
 * A folder is normally one book. In the root, or where all files are `.m4b`,
 * every file may be its own; the album tags tell which belong together.
 */
function splitUnit(
  directory: string,
  files: ParsedFile[],
): Array<{ key: string; files: ParsedFile[] }> {
  const holdsSingles =
    directory === '' ||
    files.every(({ file }) => /\.m4b$/i.test(file.relativePath));
  const albumOf = ({ tags }: ParsedFile) => {
    const album = text(tags.album);
    return album ? stripPart(album) : null;
  };
  const groups = new Map<string, ParsedFile[]>();
  for (const entry of files) {
    const name =
      albumOf(entry)?.toLowerCase() ??
      (holdsSingles ? path.posix.basename(entry.file.relativePath) : '');
    const group = groups.get(name);
    if (group) group.push(entry);
    else groups.set(name, [entry]);
  }
  const isSplit =
    directory === '' ||
    (groups.size > 1 &&
      (holdsSingles ||
        (!groups.has('') &&
          [...groups.values()].every(
            (group) =>
              group.reduce((sum, entry) => sum + entry.durationSec, 0) >=
              MIN_SPLIT_BOOK_SEC,
          ))));
  return isSplit
    ? [...groups].map(([name, group]) => ({
        key: `${directory}${SPLIT}${name}`,
        files: group,
      }))
    : [{ key: directory, files }];
}

function mostCommon(values: ReadonlyArray<string | null>): string | null {
  const counts = new Map<string, number>();
  for (const value of values) {
    if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts].sort(([, a], [, b]) => b - a)[0]?.[0] ?? null;
}

const nameFromFile = (relativePath: string) =>
  path.posix
    .basename(relativePath, path.posix.extname(relativePath))
    .replace(/_/g, ' ')
    .trim();

/** What a path like `Michael Ende/Momo` or `Michael Ende - Momo` says. */
function readPath(key: string, first: ParsedFile) {
  const directory = key.split(SPLIT)[0] ?? '';
  const isSplit = key.includes(SPLIT);
  const segments = directory.split('/').filter(Boolean);
  const name = isSplit
    ? nameFromFile(first.file.relativePath)
    : (segments.pop() ?? '').replace(/_/g, ' ').trim();
  const [, before, after] = /^(.{2,}?)\s+[-–—]\s+(.{2,})$/.exec(name) ?? [];
  return {
    title: after ?? name,
    author: before ?? segments.at(-1) ?? null,
  };
}

function buildChapters(files: ParsedFile[], title: string): SpokenChapter[] {
  const names = files.map(({ tags }) => text(tags.title));
  const areNamesUseful =
    names.every((name) => name !== null) &&
    new Set(names).size === names.length;
  const chapters: SpokenChapter[] = [];
  let startSec = 0;
  files.forEach((entry, index) => {
    if (entry.chapters.length > 1) {
      for (const chapter of entry.chapters) {
        chapters.push({
          title: chapter.title,
          startSec: startSec + chapter.startSec,
        });
      }
    } else {
      const own = areNamesUseful && files.length > 1 ? names[index] : null;
      chapters.push({
        title: own && own !== title ? own : '',
        startSec,
      });
    }
    startSec += entry.durationSec;
  });
  // Ein Buch aus einem Stück ohne Marken hat keine Kapitel.
  if (chapters.length < 2) return [];
  return chapters.slice(0, MAX_CHAPTERS).map((chapter, index) => ({
    title: chapter.title || `Kapitel ${String(index + 1)}`,
    startSec: Math.round(chapter.startSec * 1000) / 1000,
  }));
}

async function findCover(
  root: string,
  key: string,
  files: ParsedFile[],
  options: ScanAudiobookFolderOptions,
): Promise<string | null> {
  const { coverCacheDir, signal } = options;
  const [first] = files;
  if (!coverCacheDir || !first) return null;
  const store = (imageBytes: Uint8Array, ext: string) =>
    cacheCoverImageBytes({ imageBytes, ext, coverCacheDir, signal });

  const isSplit = key.includes(SPLIT);
  const own = nameFromFile(first.file.relativePath).toLowerCase();
  const directories = new Set([
    key.split(SPLIT)[0] ?? '',
    directoryOf(first.file.relativePath),
  ]);
  const candidates: Array<{ relativePath: string; rank: number }> = [];
  for (const directory of directories) {
    const names = await fs.promises
      .readdir(path.join(root, directory))
      .catch(() => []);
    for (const name of names) {
      const ext = path.extname(name).toLowerCase();
      if (!IMAGE_EXTENSIONS.has(ext) || isIgnoredMediaEntryName(name)) continue;
      const base = nameFromFile(name).toLowerCase();
      const isNamedCover = /^(?:cover|folder|front|poster)\b/.test(base);
      if (isSplit && base !== own) continue;
      candidates.push({
        relativePath: path.posix.join(directory, name),
        rank: isSplit || isNamedCover ? 0 : 2,
      });
    }
  }
  candidates.sort((a, b) => a.rank - b.rank);
  const fromFolder = async (rank: number) => {
    for (const candidate of candidates) {
      if (candidate.rank !== rank) continue;
      const bytes = await readSafeBinaryFile(root, candidate.relativePath);
      const stored =
        bytes &&
        (await store(
          bytes,
          path.extname(candidate.relativePath).toLowerCase(),
        ));
      if (stored) return stored;
    }
    return null;
  };
  const embedded = async () => {
    try {
      const { common } = await parseAudioFileResilient(first.file.fullPath);
      const picture = common.picture?.[0];
      return picture
        ? await store(
            picture.data,
            picture.format.includes('png') ? '.png' : '.jpg',
          )
        : null;
    } catch {
      return null;
    }
  };
  return (await fromFolder(0)) ?? (await embedded()) ?? (await fromFolder(2));
}

async function describeBook(
  root: string,
  key: string,
  files: ParsedFile[],
  signature: string,
  options: ScanAudiobookFolderOptions,
): Promise<AudiobookInput | null> {
  const [first] = files;
  if (!first) return null;
  const fromPath = readPath(key, first);
  const album = mostCommon(files.map(({ tags }) => text(tags.album)));
  const title = album
    ? stripPart(album)
    : files.length === 1
      ? (text(first.tags.title) ?? fromPath.title)
      : fromPath.title;
  const author =
    mostCommon(files.map(({ tags }) => text(tags.albumartist))) ??
    mostCommon(files.map(({ tags }) => text(tags.artist))) ??
    fromPath.author;
  const narrator = mostCommon(
    files.map(({ tags }) => text(tags.composer?.join(', '))),
  );
  return {
    sourceKey: key,
    title,
    author,
    narrator: narrator === author ? null : narrator,
    description:
      text(first.tags.longDescription) ??
      text(first.tags.description?.[0]) ??
      text(first.tags.comment?.[0]?.text),
    year: first.tags.year ?? null,
    coverArtPath: await findCover(root, key, files, options),
    signature,
    chapters: buildChapters(files, title),
    parts: files.map(({ file, durationSec }) => ({
      location: file.relativePath,
      durationSec,
    })),
  };
}

/** A renamed or moved folder keeps everyone's place in the book. */
function findMoved(
  book: AudiobookInput,
  missing: Map<string, KnownAudiobook>,
): KnownAudiobook | null {
  const durationSec = book.parts.reduce(
    (sum, part) => sum + part.durationSec,
    0,
  );
  for (const known of missing.values()) {
    if (
      known.title === book.title &&
      known.author === book.author &&
      Math.abs(known.durationSec - durationSec) < 1
    ) {
      return known;
    }
  }
  return null;
}

/** Brings the books in the database in line with the audiobook folder. */
export async function scanAudiobookFolder(
  repos: SonoraRepositories,
  root: string,
  options: ScanAudiobookFolderOptions = {},
): Promise<AudiobookScanResult> {
  const { signal } = options;
  const result = { isReadable: true, added: 0, updated: 0, removed: 0 };
  const unreadable = await fs.promises.readdir(root).then(
    () => false,
    () => true,
  );
  if (unreadable) return { ...result, isReadable: false };

  const units = new Map<string, Unit>();
  const failed: string[] = [];
  for await (const batch of streamLibraryAudioFiles(root, {
    signal,
    extensions: SPOKEN_AUDIO_EXTENSIONS,
    onError: ({ filePath }) => failed.push(filePath),
  })) {
    for (const file of batch) {
      if (file.sizeBytes === 0) continue;
      const directory = unitDirectory(file.relativePath);
      const unit = units.get(directory);
      if (unit) unit.files.push(file);
      else units.set(directory, { directory, files: [file] });
    }
  }
  if (signal?.aborted) return result;

  const knownByUnit = new Map<string, KnownAudiobook[]>();
  const missing = new Map<string, KnownAudiobook>();
  for (const known of repos.audiobooks.listKnown('folder')) {
    const directory = known.sourceKey.split(SPLIT)[0] ?? '';
    knownByUnit.set(directory, [...(knownByUnit.get(directory) ?? []), known]);
    missing.set(known.sourceKey, known);
  }

  const changed: Array<{ unit: Unit; signature: string }> = [];
  for (const unit of units.values()) {
    unit.files.sort((a, b) => compareNames(a.relativePath, b.relativePath));
    const signature = signatureOf(unit.files);
    // Ein Teilbuch, das wegfiel, behält die alte Unterschrift und zählt nicht.
    const same = (knownByUnit.get(unit.directory) ?? []).filter(
      (known) => known.signature === signature,
    );
    if (same.length === 0) {
      changed.push({ unit, signature });
      continue;
    }
    const returned = same.filter(({ isAvailable }) => !isAvailable);
    repos.audiobooks.setAvailable(
      returned.map(({ id }) => id),
      true,
    );
    result.added += returned.length;
    for (const { sourceKey } of same) missing.delete(sourceKey);
  }

  const save = (book: AudiobookInput) => {
    const known = missing.get(book.sourceKey);
    if (known) {
      missing.delete(book.sourceKey);
      repos.audiobooks.save('folder', book, known.id);
      result.updated += 1;
      return;
    }
    const moved = findMoved(book, missing);
    if (moved) missing.delete(moved.sourceKey);
    repos.audiobooks.save('folder', book, moved?.id);
    if (moved) result.updated += 1;
    else result.added += 1;
  };

  for (const { unit, signature } of changed) {
    const files = await parseUnit(unit, signal);
    if (signal?.aborted) return result;
    for (const part of splitUnit(unit.directory, files)) {
      const book = await describeBook(
        root,
        part.key,
        part.files,
        signature,
        options,
      );
      if (signal?.aborted) return result;
      if (book) save(book);
    }
  }

  // Was in einem gerade unlesbaren Ordner lag, gilt nicht als gelöscht.
  const gone = [...missing.values()].filter(
    ({ sourceKey, isAvailable }) =>
      isAvailable &&
      !failed.some(
        (place) =>
          place === '.' ||
          sourceKey === place ||
          sourceKey.startsWith(`${place}/`),
      ),
  );
  repos.audiobooks.setAvailable(
    gone.map(({ id }) => id),
    false,
  );
  result.removed = gone.length;
  return result;
}
