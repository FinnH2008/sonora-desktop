import {
  NotFoundError,
  type Podcast,
  type PodcastEpisode,
  type SpokenChapter,
  SpokenChapterSchema,
  type SpokenProgress,
} from '@sonora/core';
import { z } from 'zod';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import { generateId, nowIso } from './shared.js';

const ChaptersSchema = z.array(SpokenChapterSchema);
/** Feeds list everything ever published; nobody scrolls that far. */
const MAX_EPISODES = 2000;

export function parseChapters(raw: string): SpokenChapter[] {
  if (raw === '[]') return [];
  try {
    const parsed = ChaptersSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

interface PodcastRow {
  id: string;
  title: string;
  author: string | null;
  description: string | null;
  site_url: string | null;
  cover_art_path: string | null;
  last_error: string | null;
  is_subscribed: number;
  episode_count: number;
  latest_episode_at: string | null;
}

interface EpisodeRow {
  id: string;
  podcast_id: string;
  podcast_title: string;
  title: string;
  description: string | null;
  published_at: string;
  duration_sec: number | null;
  chapters_json: string;
  position_sec: number | null;
  is_finished: number | null;
  progress_at: string | null;
}

/** What Sonora needs to look at a feed again. */
export interface PodcastFeedState {
  id: string;
  feedUrl: string;
  etag: string | null;
  lastModified: string | null;
  imageUrl: string | null;
  coverArtPath: string | null;
}

export interface PodcastFeedInput {
  title: string;
  author: string | null;
  description: string | null;
  siteUrl: string | null;
  imageUrl: string | null;
  episodes: readonly PodcastEpisodeInput[];
}

export interface PodcastEpisodeInput {
  guid: string;
  title: string;
  description: string | null;
  audioUrl: string;
  mimeType: string | null;
  durationSec: number | null;
  publishedAt: string | null;
  chapters: readonly SpokenChapter[];
}

export interface EpisodeAudio {
  audioUrl: string;
  mimeType: string | null;
}

const PODCAST_COLUMNS = `
  p.id, p.title, p.author, p.description, p.site_url, p.cover_art_path,
  p.last_error,
  EXISTS (SELECT 1 FROM podcast_subscriptions s
          WHERE s.podcast_id = p.id AND s.user_id = @userId) AS is_subscribed,
  (SELECT COUNT(*) FROM podcast_episodes e
   WHERE e.podcast_id = p.id) AS episode_count,
  (SELECT MAX(published_at) FROM podcast_episodes e
   WHERE e.podcast_id = p.id) AS latest_episode_at`;

const EPISODE_SELECT = `
  SELECT e.id, e.podcast_id, p.title AS podcast_title, e.title, e.description,
         e.published_at, e.duration_sec, e.chapters_json,
         g.position_sec, g.is_finished, g.updated_at AS progress_at
  FROM podcast_episodes e
  JOIN podcasts p ON p.id = e.podcast_id
  LEFT JOIN podcast_progress g
    ON g.episode_id = e.id AND g.user_id = @userId`;

function toPodcast(row: PodcastRow): Podcast {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    description: row.description,
    siteUrl: row.site_url,
    hasCover: row.cover_art_path !== null,
    isSubscribed: row.is_subscribed === 1,
    episodeCount: row.episode_count,
    latestEpisodeAt: row.latest_episode_at,
    lastError: row.last_error,
  };
}

function toEpisode(row: EpisodeRow): PodcastEpisode {
  return {
    id: row.id,
    podcastId: row.podcast_id,
    podcastTitle: row.podcast_title,
    title: row.title,
    description: row.description,
    publishedAt: row.published_at,
    durationSec: row.duration_sec,
    chapters: parseChapters(row.chapters_json),
    progress:
      row.position_sec === null || row.progress_at === null
        ? null
        : {
            positionSec: row.position_sec,
            isFinished: row.is_finished === 1,
            updatedAt: row.progress_at,
          },
  };
}

export function createPodcastRepository(db: SqliteDatabase) {
  const stmtCache = createStatementCache(db);

  const saveFeed = db.transaction((id: string, feed: PodcastFeedInput) => {
    const now = nowIso();
    stmtCache
      .prepare(
        `UPDATE podcasts SET title = @title, author = @author,
           description = @description, site_url = @siteUrl,
           image_url = @imageUrl, last_error = NULL
         WHERE id = @id`,
      )
      .run({
        id,
        title: feed.title,
        author: feed.author,
        description: feed.description,
        siteUrl: feed.siteUrl,
        imageUrl: feed.imageUrl,
      });
    // Ein Datum, das der Feed nicht nennt, bleibt beim ersten Fund stehen.
    const upsert = stmtCache.prepare(
      `INSERT INTO podcast_episodes (
         id, podcast_id, guid, title, description, audio_url, mime_type,
         duration_sec, published_at, chapters_json
       ) VALUES (
         @id, @podcastId, @guid, @title, @description, @audioUrl, @mimeType,
         @durationSec, COALESCE(@publishedAt, @now), @chapters
       )
       ON CONFLICT (podcast_id, guid) DO UPDATE SET
         title = excluded.title, description = excluded.description,
         audio_url = excluded.audio_url, mime_type = excluded.mime_type,
         duration_sec = COALESCE(excluded.duration_sec, duration_sec),
         published_at = COALESCE(@publishedAt, published_at),
         chapters_json = excluded.chapters_json`,
    );
    for (const episode of feed.episodes.slice(0, MAX_EPISODES)) {
      upsert.run({
        id: generateId(),
        podcastId: id,
        guid: episode.guid,
        title: episode.title,
        description: episode.description,
        audioUrl: episode.audioUrl,
        mimeType: episode.mimeType,
        durationSec: episode.durationSec,
        publishedAt: episode.publishedAt,
        chapters: JSON.stringify(episode.chapters),
        now,
      });
    }
  });

  const podcasts = {
    findIdByFeedUrl(feedUrl: string): string | null {
      return (
        stmtCache
          .prepare<[string], { id: string }>(
            'SELECT id FROM podcasts WHERE feed_url = ?',
          )
          .get(feedUrl)?.id ?? null
      );
    },

    create(feedUrl: string, feed: PodcastFeedInput): string {
      const id = generateId();
      db.transaction(() => {
        stmtCache
          .prepare<[string, string, string, string]>(
            `INSERT INTO podcasts (id, feed_url, title, created_at)
             VALUES (?, ?, ?, ?)`,
          )
          .run(id, feedUrl, feed.title, nowIso());
        saveFeed(id, feed);
      })();
      return id;
    },

    saveFeed(id: string, feed: PodcastFeedInput): void {
      saveFeed(id, feed);
    },

    setCover(id: string, coverArtPath: string): void {
      stmtCache
        .prepare<[string, string]>(
          'UPDATE podcasts SET cover_art_path = ? WHERE id = ?',
        )
        .run(coverArtPath, id);
    },

    /** Notes a look at the feed; `error` is `null` when it worked. */
    markChecked(
      id: string,
      result: {
        error: string | null;
        etag?: string | null;
        lastModified?: string | null;
      },
    ): void {
      stmtCache
        .prepare(
          `UPDATE podcasts SET checked_at = @now, last_error = @error,
             etag = CASE WHEN @keepsTags THEN etag ELSE @etag END,
             last_modified = CASE WHEN @keepsTags THEN last_modified
                                  ELSE @lastModified END
           WHERE id = @id`,
        )
        .run({
          id,
          now: nowIso(),
          error: result.error,
          keepsTags: result.etag === undefined ? 1 : 0,
          etag: result.etag ?? null,
          lastModified: result.lastModified ?? null,
        });
    },

    getFeedState(id: string): PodcastFeedState {
      const row = stmtCache
        .prepare<
          [string],
          {
            feed_url: string;
            etag: string | null;
            last_modified: string | null;
            image_url: string | null;
            cover_art_path: string | null;
          }
        >('SELECT * FROM podcasts WHERE id = ?')
        .get(id);
      if (!row) throw new NotFoundError('Diesen Podcast gibt es nicht mehr.');
      return {
        id,
        feedUrl: row.feed_url,
        etag: row.etag,
        lastModified: row.last_modified,
        imageUrl: row.image_url,
        coverArtPath: row.cover_art_path,
      };
    },

    /** Podcasts someone follows whose last look is older than `before`. */
    listDue(before: string): string[] {
      return stmtCache
        .prepare<[string], { id: string }>(
          `SELECT id FROM podcasts p
           WHERE (checked_at IS NULL OR checked_at < ?)
             AND EXISTS (SELECT 1 FROM podcast_subscriptions s
                         WHERE s.podcast_id = p.id)
           ORDER BY checked_at IS NOT NULL, checked_at`,
        )
        .all(before)
        .map(({ id }) => id);
    },

    /** Forgets podcasts that were only looked at. */
    removeUnused(before: string): number {
      return stmtCache
        .prepare<[string]>(
          `DELETE FROM podcasts WHERE created_at < ?
             AND NOT EXISTS (SELECT 1 FROM podcast_subscriptions s
                             WHERE s.podcast_id = podcasts.id)
             AND NOT EXISTS (SELECT 1 FROM podcast_progress g
                             JOIN podcast_episodes e ON e.id = g.episode_id
                             WHERE e.podcast_id = podcasts.id)`,
        )
        .run(before).changes;
    },

    getForUser(id: string, userId: string): Podcast {
      const row = stmtCache
        .prepare<{ id: string; userId: string }, PodcastRow>(
          `SELECT ${PODCAST_COLUMNS} FROM podcasts p WHERE p.id = @id`,
        )
        .get({ id, userId });
      if (!row) throw new NotFoundError('Diesen Podcast gibt es nicht mehr.');
      return toPodcast(row);
    },

    listSubscribed(userId: string): Podcast[] {
      return stmtCache
        .prepare<{ userId: string }, PodcastRow>(
          `SELECT ${PODCAST_COLUMNS} FROM podcasts p
           JOIN podcast_subscriptions mine
             ON mine.podcast_id = p.id AND mine.user_id = @userId
           ORDER BY latest_episode_at DESC, p.title`,
        )
        .all({ userId })
        .map(toPodcast);
    },

    subscribe(id: string, userId: string): void {
      stmtCache
        .prepare<[string, string, string]>(
          `INSERT INTO podcast_subscriptions (user_id, podcast_id, created_at)
           VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .run(userId, id, nowIso());
    },

    unsubscribe(id: string, userId: string): void {
      stmtCache
        .prepare<[string, string]>(
          'DELETE FROM podcast_subscriptions WHERE user_id = ? AND podcast_id = ?',
        )
        .run(userId, id);
    },

    listEpisodes(
      podcastId: string,
      userId: string,
      page: { limit: number; offset: number },
    ): PodcastEpisode[] {
      return stmtCache
        .prepare<
          { podcastId: string; userId: string; limit: number; offset: number },
          EpisodeRow
        >(
          `${EPISODE_SELECT} WHERE e.podcast_id = @podcastId
           ORDER BY e.published_at DESC, e.rowid
           LIMIT @limit OFFSET @offset`,
        )
        .all({ podcastId, userId, ...page })
        .map(toEpisode);
    },

    /** Episodes nobody has begun yet, from podcasts this person follows. */
    listNewEpisodes(
      userId: string,
      since: string,
      limit: number,
    ): PodcastEpisode[] {
      return stmtCache
        .prepare<{ userId: string; since: string; limit: number }, EpisodeRow>(
          `${EPISODE_SELECT}
           JOIN podcast_subscriptions s
             ON s.podcast_id = e.podcast_id AND s.user_id = @userId
           WHERE e.published_at >= @since AND g.episode_id IS NULL
           ORDER BY e.published_at DESC LIMIT @limit`,
        )
        .all({ userId, since, limit })
        .map(toEpisode);
    },

    getEpisode(id: string, userId: string): PodcastEpisode {
      const row = stmtCache
        .prepare<{ id: string; userId: string }, EpisodeRow>(
          `${EPISODE_SELECT} WHERE e.id = @id`,
        )
        .get({ id, userId });
      if (!row) throw new NotFoundError('Diese Folge gibt es nicht mehr.');
      return toEpisode(row);
    },

    getEpisodeAudio(id: string): EpisodeAudio {
      const row = stmtCache
        .prepare<[string], { audio_url: string; mime_type: string | null }>(
          'SELECT audio_url, mime_type FROM podcast_episodes WHERE id = ?',
        )
        .get(id);
      if (!row) throw new NotFoundError('Diese Folge gibt es nicht mehr.');
      return { audioUrl: row.audio_url, mimeType: row.mime_type };
    },

    /** Begun and not finished, newest first. */
    listBegun(userId: string, limit: number): PodcastEpisode[] {
      return stmtCache
        .prepare<{ userId: string; limit: number }, EpisodeRow>(
          `${EPISODE_SELECT}
           WHERE g.is_finished = 0 AND g.position_sec > 0
           ORDER BY g.updated_at DESC LIMIT @limit`,
        )
        .all({ userId, limit })
        .map(toEpisode);
    },

    saveProgress(
      episodeId: string,
      userId: string,
      positionSec: number,
      isFinished: boolean,
    ): SpokenProgress {
      const updatedAt = nowIso();
      podcasts.getEpisodeAudio(episodeId);
      stmtCache
        .prepare<[string, string, number, number, string]>(
          `INSERT INTO podcast_progress
             (user_id, episode_id, position_sec, is_finished, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, episode_id) DO UPDATE SET
             position_sec = excluded.position_sec,
             is_finished = excluded.is_finished,
             updated_at = excluded.updated_at`,
        )
        .run(userId, episodeId, positionSec, isFinished ? 1 : 0, updatedAt);
      return { positionSec, isFinished, updatedAt };
    },
  };

  return podcasts;
}
