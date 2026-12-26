import {
  type EnvConfig,
  type FreeAudiobook,
  type FreeAudiobookSearchQuery,
  type PodcastSuggestion,
  type SpokenContinue,
  type SpokenHomeResponse,
  UpstreamError,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import { PodcastDirectory } from './directory.js';
import { AudiobookShelf } from './folder.js';
import { fetchLibrivoxBook, searchLibrivox } from './librivox.js';
import { fetchCover, PodcastFeeds, type SpokenLogger } from './podcasts.js';
import {
  AnswerCache,
  assertOk,
  PublicWeb,
  readCapped,
  type WebOptions,
} from './web.js';

const ANSWER_TIMEOUT_MS = 20_000;
const LOOK_FOR_DUE_MS = 10 * 60_000;
const NEW_FOR_DAYS = 21;
const MAX_NEW = 24;
const MAX_CONTINUE = 12;
/** Podcasts and books someone only looked at are forgotten after this time. */
const KEEP_UNUSED_DAYS = 7;
const DAY_MS = 86_400_000;
const LIBRIVOX_FRESH_MS = 6 * 60 * 60_000;
const MAX_ART_BYTES = 5 * 1024 * 1024;

export interface SpokenServiceOptions {
  config: EnvConfig;
  repos: SonoraRepositories;
  log: SpokenLogger;
  onFolderChanged: (libraryIds: readonly string[]) => void;
  web?: WebOptions | undefined;
}

/** Podcasts and audiobooks: everything behind the second room of the app. */
export class SpokenService {
  readonly web: PublicWeb;
  readonly feeds: PodcastFeeds;
  readonly shelf: AudiobookShelf;
  private readonly directory: PodcastDirectory;
  private readonly freeBooks = new AnswerCache<FreeAudiobook[]>(
    LIBRIVOX_FRESH_MS,
  );
  private readonly closing = new AbortController();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly options: SpokenServiceOptions) {
    const { config, repos, log, onFolderChanged } = options;
    this.web = new PublicWeb(options.web);
    this.directory = new PodcastDirectory(this.web);
    this.shelf = new AudiobookShelf({ config, repos, log, onFolderChanged });
    this.feeds = new PodcastFeeds({
      repos,
      web: this.web,
      directory: this.directory,
      coverCacheDir: config.COVER_CACHE_DIR,
      log,
    });
  }

  start(): void {
    void this.shelf.scan();
    this.lookForNews();
    this.timer = setInterval(() => {
      this.lookForNews();
    }, LOOK_FOR_DUE_MS);
    this.timer.unref();
  }

  async close(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.closing.abort();
    this.feeds.close();
    await this.shelf.close();
  }

  private lookForNews(): void {
    const { repos, log } = this.options;
    try {
      const before = new Date(
        Date.now() - KEEP_UNUSED_DAYS * DAY_MS,
      ).toISOString();
      repos.podcasts.removeUnused(before);
      repos.audiobooks.removeUnused(before);
    } catch (err) {
      log.warn({ err }, 'Forgetting unused podcasts failed');
    }
    void this.feeds.checkDue().catch((err: unknown) => {
      log.warn({ err }, 'Looking for new episodes failed');
    });
  }

  async home(userId: string): Promise<SpokenHomeResponse> {
    const { audiobooks, podcasts } = this.options.repos;
    this.shelf.lookAgainSoon();
    const begun: SpokenContinue[] = [
      ...audiobooks
        .listBegun(userId, MAX_CONTINUE)
        .map((book) => ({ kind: 'book' as const, book })),
      ...podcasts
        .listBegun(userId, MAX_CONTINUE)
        .map((episode) => ({ kind: 'episode' as const, episode })),
    ];
    const when = (item: SpokenContinue) =>
      (item.kind === 'book' ? item.book : item.episode).progress?.updatedAt ??
      '';
    return {
      continue: begun
        .sort((a, b) => when(b).localeCompare(when(a)))
        .slice(0, MAX_CONTINUE),
      newEpisodes: podcasts.listNewEpisodes(
        userId,
        new Date(Date.now() - NEW_FOR_DAYS * DAY_MS).toISOString(),
        MAX_NEW,
      ),
      podcasts: podcasts.listSubscribed(userId),
      books: audiobooks.listShelf(userId),
      folder: await this.shelf.describe(),
    };
  }

  searchPodcasts(words: string): Promise<PodcastSuggestion[]> {
    return this.ask((signal) => this.directory.search(words, signal));
  }

  searchFreeBooks(query: FreeAudiobookSearchQuery): Promise<FreeAudiobook[]> {
    const key = `${query.language}:${query.q.toLowerCase()}`;
    return this.freeBooks.get(key, () =>
      this.ask((signal) => searchLibrivox(this.web, query, signal)),
    );
  }

  /** Finds or adds a book from LibriVox. */
  async openFreeBook(identifier: string): Promise<string> {
    const { repos, config, log } = this.options;
    const known = repos.audiobooks.findId('librivox', identifier);
    if (known) return known;
    const { coverUrls, ...book } = await this.ask((signal) =>
      fetchLibrivoxBook(this.web, identifier, signal),
    );
    let coverArtPath: string | null = null;
    for (const url of coverUrls) {
      coverArtPath ??= await this.ask((signal) =>
        fetchCover(this.web, url, config.COVER_CACHE_DIR, signal),
      ).catch((err: unknown) => {
        log.warn({ err, identifier }, 'Audiobook cover failed');
        return null;
      });
    }
    return (
      repos.audiobooks.findId('librivox', identifier) ??
      repos.audiobooks.save('librivox', { ...book, coverArtPath })
    );
  }

  /** Pictures of search results, so browsers never ask the provider. */
  async fetchArt(url: string): Promise<{ bytes: Buffer; type: string }> {
    return this.ask(async (signal) => {
      const response = await this.web.open(url, {
        signal,
        remembersTarget: true,
        headers: { accept: 'image/*' },
      });
      await assertOk(response);
      const type = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!/^image\/(?:jpeg|png|webp|gif)\b/.test(type)) {
        await response.body?.cancel().catch(() => undefined);
        throw new UpstreamError('Das ist kein Bild.');
      }
      return { bytes: await readCapped(response, MAX_ART_BYTES), type };
    });
  }

  /** A provider that stays silent ends as a clear message, not as a hang. */
  private async ask<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const deadline = AbortSignal.timeout(ANSWER_TIMEOUT_MS);
    try {
      return await work(AbortSignal.any([this.closing.signal, deadline]));
    } catch (err) {
      if (!deadline.aborted) throw err;
      throw new UpstreamError('Der Anbieter antwortet gerade nicht.', {
        cause: err,
      });
    }
  }
}
