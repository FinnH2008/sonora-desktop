import type { PodcastSuggestion } from '@sonora/core';
import { z } from 'zod';
import { AnswerCache, type PublicWeb } from './web.js';

/** Apple's podcast directory: open to everyone, no key, no account. */
const APPLE = 'https://itunes.apple.com';
const COUNTRY = 'de';
const SEARCH_LIMIT = 30;
const TOP_LIMIT = 30;
const FRESH_MS = 30 * 60_000;

const ResultSchema = z.object({
  collectionId: z.number().int(),
  collectionName: z.string(),
  artistName: z.string().optional(),
  artworkUrl600: z.string().optional(),
  artworkUrl100: z.string().optional(),
  feedUrl: z.string().optional(),
});
const ResultsSchema = z.object({ results: z.array(z.unknown()) });

const LabelSchema = z.object({ label: z.string() });
const TopSchema = z.object({
  feed: z.object({ entry: z.array(z.unknown()).default([]) }),
});
const TopEntrySchema = z.object({
  'im:name': LabelSchema,
  'im:artist': LabelSchema.optional(),
  'im:image': z.array(LabelSchema).default([]),
  id: z.object({ attributes: z.object({ 'im:id': z.string() }) }),
});

/** Every picture exists in any size; the address says which one to send. */
function readCover(url: string | undefined): string | null {
  return url?.startsWith('https://')
    ? url.replace(/\/\d+x\d+(\w*\.\w+)$/, '/400x400$1')
    : null;
}

function toSuggestion(raw: unknown): PodcastSuggestion | null {
  const { success, data } = ResultSchema.safeParse(raw);
  if (!success) return null;
  return {
    directoryId: data.collectionId,
    title: data.collectionName,
    author: data.artistName ?? null,
    coverUrl: readCover(data.artworkUrl600 ?? data.artworkUrl100),
    feedUrl: data.feedUrl ?? null,
  };
}

export class PodcastDirectory {
  private readonly answers = new AnswerCache<PodcastSuggestion[]>(FRESH_MS);

  constructor(private readonly web: PublicWeb) {}

  /** Without words: what many people listen to right now. */
  search(words: string, signal: AbortSignal): Promise<PodcastSuggestion[]> {
    return this.answers.get(words.toLowerCase(), () =>
      words ? this.ask(words, signal) : this.popular(signal),
    );
  }

  /** The feed behind an entry of the directory. */
  async findFeed(
    directoryId: number,
    signal: AbortSignal,
  ): Promise<string | null> {
    const answer = await this.web.json(
      `${APPLE}/lookup?id=${String(directoryId)}&entity=podcast`,
      ResultsSchema,
      signal,
    );
    return (
      answer.results.map(toSuggestion).find((item) => item?.feedUrl)?.feedUrl ??
      null
    );
  }

  private async ask(
    words: string,
    signal: AbortSignal,
  ): Promise<PodcastSuggestion[]> {
    const query = new URLSearchParams({
      media: 'podcast',
      country: COUNTRY,
      limit: String(SEARCH_LIMIT),
      term: words,
    });
    const answer = await this.web.json(
      `${APPLE}/search?${query.toString()}`,
      ResultsSchema,
      signal,
    );
    // Manche Einträge haben keinen offenen Feed, die kann niemand abspielen.
    return answer.results
      .map(toSuggestion)
      .filter((item) => item !== null)
      .filter(({ feedUrl }) => feedUrl !== null);
  }

  private async popular(signal: AbortSignal): Promise<PodcastSuggestion[]> {
    const { feed } = await this.web.json(
      `${APPLE}/${COUNTRY}/rss/toppodcasts/limit=${String(TOP_LIMIT)}/json`,
      TopSchema,
      signal,
    );
    return feed.entry.flatMap((raw) => {
      const { success, data } = TopEntrySchema.safeParse(raw);
      if (!success) return [];
      return {
        directoryId: Number(data.id.attributes['im:id']),
        title: data['im:name'].label,
        author: data['im:artist']?.label ?? null,
        coverUrl: readCover(data['im:image'].at(-1)?.label),
        feedUrl: null,
      };
    });
  }
}
