import {
  type FreeAudiobook,
  type FreeAudiobookSearchQuery,
  NotFoundError,
  type SpokenChapter,
} from '@sonora/core';
import type { AudiobookInput } from '@sonora/db';
import { z } from 'zod';
import { htmlToText, parseClock } from './feed-parser.js';
import type { PublicWeb } from './web.js';

/**
 * LibriVox: volunteers read books whose copyright has run out, free for
 * everyone. The recordings live at the Internet Archive, which can be searched
 * without key or account.
 */
const ARCHIVE = 'https://archive.org';
const ROWS = 48;
const LANGUAGES: Record<FreeAudiobookSearchQuery['language'], string> = {
  de: '(German OR Deutsch OR ger OR deu)',
  en: '(English OR eng)',
};
/** Best sound first; all of them are plain MP3. */
const FORMATS = ['128Kbps MP3', 'VBR MP3', '64Kbps MP3'] as const;

/** The archive answers with one value or a list, as it likes. */
const LooseText = z
  .union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))])
  .transform((value) =>
    (Array.isArray(value) ? value : [value]).map(String).join(', '),
  );

const SearchSchema = z.object({
  response: z.object({ docs: z.array(z.unknown()) }),
});
const DocSchema = z.object({
  identifier: z.string(),
  title: LooseText,
  creator: LooseText.optional(),
  runtime: LooseText.optional(),
});

export const ItemSchema = z.object({
  metadata: z
    .object({
      title: LooseText,
      creator: LooseText.optional(),
      description: LooseText.optional(),
      collection: LooseText.optional(),
    })
    .optional(),
  files: z.array(z.unknown()).default([]),
});
const FileSchema = z.object({
  name: z.string(),
  format: z.string(),
  title: LooseText.optional(),
  track: LooseText.optional(),
  length: LooseText.optional(),
  size: LooseText.optional(),
});
type ArchiveFile = z.infer<typeof FileSchema>;

/** Words only: everything else has a meaning in the archive's search. */
export function buildArchiveQuery({
  q,
  language,
}: FreeAudiobookSearchQuery): string {
  const words = q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 10) ?? [];
  return [
    'collection:librivoxaudio',
    'mediatype:audio',
    `language:${LANGUAGES[language]}`,
    ...words.map((word) => `(title:"${word}" OR creator:"${word}")`),
  ].join(' AND ');
}

const sameNames = (a: string, b: string) => {
  const [one, other] = [a, b].map((names) =>
    names.toLowerCase().replace(/\b(?:and|und)\b|[^\p{L}]/gu, ''),
  );
  return one === other;
};

/** The author has a line of their own, some titles name them once more. */
function cleanTitle(raw: string, creator = ''): string {
  const title = raw
    .replace(/\s*\((?:librivox|version \d+|dramatic reading)[^)]*\)/gi, '')
    .trim();
  const [, work, names] = /^(.+?),?\s+(?:by|von)\s+(.+)$/i.exec(title) ?? [];
  return work && names && sameNames(names, creator) ? work : title;
}

function readAuthor(creator: string | undefined): string | null {
  if (!creator || /^(?:unknown|unbekannt|anonym(?:ous)?)$/i.test(creator)) {
    return null;
  }
  return /^various(?: authors)?$/i.test(creator) ? 'Verschiedene' : creator;
}

/** Old entries write hours as „16:31.09“ or count only minutes: „991.09“. */
const readRuntime = (runtime = '') =>
  parseClock(runtime.replace(/^(\d+(?::\d\d)?)\.(\d\d)$/, '$1:$2'));

const CREDITS = /^(?:eine )?librivox\S* (?:recording|aufnahme)\b/i;
const READ_BY =
  /\b(?:read|gelesen)(?: (?:in|auf) (?:the original )?\p{L}+)? (?:by|von) ((?:\b\p{Lu}\.|[^\n.(])+)\.?/iu;
const NOTICE =
  /\b(?:for (?:further|more) (?:information|free audio ?books?)|weitere informationen über die leser|download m4b|m4b audio ?book)\b.*$/i;
/** Longer than this, the credits already run into the story. */
const MAX_CREDITS = 260;

function nameReaders(raw: string): string {
  if (/volunteers|freiwillige/i.test(raw)) return 'Freiwilligen';
  const names = raw.split(/\s*;\s*/).filter(Boolean);
  return names.length > 4
    ? `${names.slice(0, 3).join(', ')} und ${String(names.length - 3)} weiteren`
    : names.join(', ').trim();
}

/**
 * The text opens with who read what and ends with links to the catalogue.
 * Between them is what the book is about.
 */
export function readDescription(raw: string): {
  narrator: string | null;
  description: string | null;
} {
  const lines = htmlToText(
    raw
      .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, '$1')
      .replace(/[^\S\n]*\n/g, '<br>'),
  )
    .split('\n')
    .map((line) => line.replace(NOTICE, '').trim());
  let readers: string | undefined;
  const story = lines.filter((line) => {
    if (line.length < 60 && /\bm4b\b/i.test(line)) return false;
    if (!CREDITS.test(line) && !/^(?:read|gelesen) /i.test(line)) return true;
    readers ??= READ_BY.exec(line)?.[1];
    return line.length > MAX_CREDITS;
  });
  const [first = ''] = story;
  const readBy = CREDITS.test(first) ? READ_BY.exec(first) : null;
  if (readBy) story[0] = first.slice(readBy.index + readBy[0].length).trim();
  return {
    narrator: readers ? nameReaders(readers) || null : null,
    description:
      story
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim() || null,
  };
}

const smallCover = (identifier: string) =>
  `${ARCHIVE}/services/img/${encodeURIComponent(identifier)}`;

function toBook(raw: unknown): FreeAudiobook | null {
  const { success, data } = DocSchema.safeParse(raw);
  if (!success) return null;
  return {
    identifier: data.identifier,
    title: cleanTitle(data.title, data.creator),
    author: readAuthor(data.creator),
    coverUrl: smallCover(data.identifier),
    durationSec: readRuntime(data.runtime),
  };
}

function trackNumber(file: ArchiveFile): number {
  const track = /^\d+/.exec(file.track ?? '')?.[0];
  return track ? Number(track) : Number.MAX_SAFE_INTEGER;
}

/** Some titles are only the name of the file: „114_frau_holle“. */
function spellOut(title: string): string {
  if (!title.includes('_')) return title;
  const chapter = /(?:^|_)(?:ch|chapter|kap|kapitel)_?0*(\d+)$/i.exec(title);
  if (chapter) return `Kapitel ${chapter[1] ?? ''}`;
  const words = title.replace(/^(\d{1,3})_+/, '$1 - ').replace(/_+/g, ' ');
  return words.replace(/\p{L}/u, (letter) => letter.toUpperCase());
}

/** The list numbers chapters itself, unless the number is all that differs. */
function chapterTitles(raw: string[], book: string): string[] {
  const titles = raw.map(spellOut);
  // „1 Laying Plans - 2 Waging War“ braucht seine Nummern.
  const isCounted =
    titles.every((title) => /^\d{1,3} \p{L}/u.test(title)) &&
    !titles.some((title) => / - \d+ /.test(title));
  const number = isCounted ? /^\d{1,3} / : /^\d{1,3}\s*[-.:]\s*/;
  const bare = titles.map((title) => {
    const rest = title.startsWith(book) ? title.slice(book.length) : '';
    return (/^\s*[-:]\s*(.+)$/.exec(rest)?.[1] ?? title)
      .replace(number, '')
      .trim();
  });
  return new Set(bare).size > bare.length / 2 ? bare : titles;
}

/** Turns an item of the archive into a book Sonora can keep. */
export function readArchiveItem(
  identifier: string,
  { metadata, files: rawFiles }: z.output<typeof ItemSchema>,
): AudiobookInput & { coverUrls: string[] } {
  const files = rawFiles.flatMap((raw) => {
    const { success, data } = FileSchema.safeParse(raw);
    return success ? data : [];
  });
  const format = FORMATS.find((name) =>
    files.some((file) => file.format === name),
  );
  const audio = files
    .filter((file) => file.format === format && /\.mp3$/i.test(file.name))
    .map((file) => ({ ...file, seconds: parseClock(file.length ?? '') ?? 0 }))
    .filter(({ seconds }) => seconds > 0)
    .sort(
      (a, b) =>
        trackNumber(a) - trackNumber(b) ||
        a.name.localeCompare(b.name, 'en', { numeric: true }),
    );
  // Nur LibriVox: Anderswo im Archiv liegt auch Geschütztes.
  if (
    !metadata ||
    audio.length === 0 ||
    !metadata.collection?.toLowerCase().includes('librivox')
  ) {
    throw new NotFoundError('Dieses Hörbuch gibt es bei LibriVox nicht mehr.');
  }
  const address = (name: string) =>
    `${ARCHIVE}/download/${encodeURIComponent(identifier)}/${name
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`;
  const title = cleanTitle(metadata.title, metadata.creator);
  const titles = chapterTitles(
    audio.map((file) => file.title ?? ''),
    title,
  );
  let startSec = 0;
  const chapters: SpokenChapter[] = audio.map((file, index) => {
    const chapter = {
      title: titles[index] || `Kapitel ${String(index + 1)}`,
      startSec,
    };
    startSec += file.seconds;
    return chapter;
  });
  // Die PNG-Dateien zeigen nur den Verlauf des Tons.
  const cover = files
    .filter(({ format: kind }) => kind === 'JPEG')
    .sort((a, b) => Number(b.size ?? 0) - Number(a.size ?? 0))[0];
  return {
    sourceKey: identifier,
    title,
    author: readAuthor(metadata.creator),
    ...readDescription(metadata.description ?? ''),
    year: null,
    coverArtPath: null,
    signature: null,
    chapters,
    parts: audio.map((file) => ({
      location: address(file.name),
      durationSec: file.seconds,
    })),
    coverUrls: [
      ...(cover ? [address(cover.name)] : []),
      smallCover(identifier),
    ],
  };
}

export async function searchLibrivox(
  web: PublicWeb,
  query: FreeAudiobookSearchQuery,
  signal: AbortSignal,
): Promise<FreeAudiobook[]> {
  const params = new URLSearchParams({
    q: buildArchiveQuery(query),
    rows: String(ROWS),
    page: '1',
    output: 'json',
  });
  for (const field of ['identifier', 'title', 'creator', 'runtime']) {
    params.append('fl[]', field);
  }
  params.append('sort[]', 'downloads desc');
  const answer = await web.json(
    `${ARCHIVE}/advancedsearch.php?${params.toString()}`,
    SearchSchema,
    signal,
  );
  return answer.response.docs.map(toBook).filter((book) => book !== null);
}

export async function fetchLibrivoxBook(
  web: PublicWeb,
  identifier: string,
  signal: AbortSignal,
): Promise<AudiobookInput & { coverUrls: string[] }> {
  return readArchiveItem(
    identifier,
    await web.json(
      `${ARCHIVE}/metadata/${encodeURIComponent(identifier)}`,
      ItemSchema,
      signal,
    ),
  );
}
