import path from 'node:path';
import {
  type OpenPodcastRequest,
  NotFoundError,
  SonoraError,
  ValidationError,
} from '@sonora/core';
import type { PodcastFeedInput, SonoraRepositories } from '@sonora/db';
import { cacheCoverImageBytes } from '@sonora/scanner';
import type { PodcastDirectory } from './directory.js';
import { parsePodcastFeed } from './feed-parser.js';
import { assertOk, type PublicWeb, readCapped } from './web.js';

const FEED_TIMEOUT_MS = 25_000;
const MAX_FEED_BYTES = 40 * 1024 * 1024;
const MAX_COVER_BYTES = 12 * 1024 * 1024;
const FRESH_MS = 55 * 60_000;
/** Looking at a podcast that is already known does not ask the feed again. */
const FRESH_ON_OPEN_MS = 10 * 60_000;
const AT_ONCE = 3;

export interface SpokenLogger {
  warn: (obj: unknown, message: string) => void;
}

interface FeedAnswer {
  feed: PodcastFeedInput | null;
  etag: string | null;
  lastModified: string | null;
}

/** Follows podcast feeds: opens new ones and looks for new episodes. */
export class PodcastFeeds {
  private readonly closing = new AbortController();
  private readonly running = new Map<string, Promise<void>>();
  private readonly checkedAt = new Map<string, number>();

  constructor(
    private readonly options: {
      repos: SonoraRepositories;
      web: PublicWeb;
      directory: PodcastDirectory;
      coverCacheDir: string;
      log: SpokenLogger;
    },
  ) {}

  close(): void {
    this.closing.abort();
  }

  /** Finds or adds the podcast behind an address or a directory entry. */
  async open({ feedUrl, directoryId }: OpenPodcastRequest): Promise<string> {
    const { podcasts } = this.options.repos;
    const address =
      feedUrl ??
      (directoryId === undefined
        ? null
        : await this.options.directory.findFeed(directoryId, this.deadline()));
    if (!address) {
      throw new NotFoundError('Dieser Podcast hat keinen offenen Feed.');
    }
    const url = normalizeFeedUrl(address);
    const known = podcasts.findIdByFeedUrl(url);
    if (known) {
      if (Date.now() - (this.checkedAt.get(known) ?? 0) > FRESH_ON_OPEN_MS) {
        await this.check(known);
      }
      return known;
    }
    const answer = await this.fetchFeed(url);
    if (!answer.feed || answer.feed.episodes.length === 0) {
      throw new NotFoundError('In diesem Podcast gibt es nichts zu hören.');
    }
    // Zwei Leute können denselben Podcast im selben Moment öffnen.
    const id =
      podcasts.findIdByFeedUrl(url) ?? podcasts.create(url, answer.feed);
    podcasts.markChecked(id, { ...answer, error: null });
    this.checkedAt.set(id, Date.now());
    await this.saveCover(id);
    return id;
  }

  /** Looks at every followed feed that has not been read for an hour. */
  async checkDue(): Promise<void> {
    const { podcasts } = this.options.repos;
    const due = podcasts.listDue(new Date(Date.now() - FRESH_MS).toISOString());
    const work = async () => {
      for (let id = due.shift(); id !== undefined; id = due.shift()) {
        if (this.closing.signal.aborted) return;
        await this.check(id);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  }

  /** Never throws: a feed that is down for a day says so on its page. */
  check(id: string): Promise<void> {
    const running = this.running.get(id);
    if (running) return running;
    const work = this.checkNow(id).finally(() => {
      this.running.delete(id);
    });
    this.running.set(id, work);
    return work;
  }

  private async checkNow(id: string): Promise<void> {
    const { podcasts } = this.options.repos;
    this.checkedAt.set(id, Date.now());
    try {
      const state = podcasts.getFeedState(id);
      const answer = await this.fetchFeed(state.feedUrl, state);
      if (this.closing.signal.aborted) return;
      if (!answer.feed) {
        podcasts.markChecked(id, { error: null });
        return;
      }
      podcasts.saveFeed(id, answer.feed);
      podcasts.markChecked(id, { ...answer, error: null });
      if (!state.coverArtPath || state.imageUrl !== answer.feed.imageUrl) {
        await this.saveCover(id);
      }
    } catch (err) {
      if (this.closing.signal.aborted) return;
      this.options.log.warn({ err, podcastId: id }, 'Podcast feed failed');
      podcasts.markChecked(id, {
        error:
          err instanceof SonoraError
            ? err.message
            : 'Der Feed ist gerade nicht lesbar.',
      });
    }
  }

  private async fetchFeed(
    url: string,
    known?: { etag: string | null; lastModified: string | null },
  ): Promise<FeedAnswer> {
    const { response, text } = await this.options.web.text(url, {
      signal: this.deadline(),
      maxBytes: MAX_FEED_BYTES,
      headers: {
        accept: 'application/rss+xml, application/xml;q=0.9, */*;q=0.5',
        ...(known?.etag ? { 'if-none-match': known.etag } : {}),
        ...(known?.lastModified
          ? { 'if-modified-since': known.lastModified }
          : {}),
      },
    });
    return {
      feed: response.status === 304 ? null : await parsePodcastFeed(text, url),
      etag: response.headers.get('etag'),
      lastModified: response.headers.get('last-modified'),
    };
  }

  private async saveCover(id: string): Promise<void> {
    const { repos, web, coverCacheDir, log } = this.options;
    const { imageUrl } = repos.podcasts.getFeedState(id);
    if (!imageUrl) return;
    const file = await fetchCover(
      web,
      imageUrl,
      coverCacheDir,
      this.deadline(),
    ).catch((err: unknown) => {
      log.warn({ err, podcastId: id }, 'Podcast cover failed');
      return null;
    });
    if (file && !this.closing.signal.aborted) repos.podcasts.setCover(id, file);
  }

  private deadline(): AbortSignal {
    return AbortSignal.any([
      this.closing.signal,
      AbortSignal.timeout(FEED_TIMEOUT_MS),
    ]);
  }
}

/** Fetches a picture into the cover cache; `null` when it is none. */
export async function fetchCover(
  web: PublicWeb,
  url: string,
  coverCacheDir: string,
  signal: AbortSignal,
): Promise<string | null> {
  const response = await web.open(url, { signal });
  await assertOk(response);
  const imageBytes = await readCapped(response, MAX_COVER_BYTES);
  const extension = path.extname(new URL(url).pathname).toLowerCase();
  return cacheCoverImageBytes({
    imageBytes,
    ext: ['.png', '.webp'].includes(extension) ? extension : '.jpg',
    coverCacheDir,
    signal,
  });
}

/** People paste addresses in every shape, some apps with their own prefix. */
export function normalizeFeedUrl(raw: string): string {
  const address = raw.trim().replace(/^(?:feed|podcast|pcast|itpc):/i, '');
  const withScheme = /^https?:\/\//i.test(address)
    ? address
    : `https://${address.replace(/^\/+/, '')}`;
  try {
    const url = new URL(withScheme);
    url.hash = '';
    return url.toString();
  } catch {
    throw new ValidationError('Das ist keine Adresse eines Podcasts.');
  }
}
