import {
  type Audiobook,
  type AudiobookDetail,
  type AudiobookSource,
  AudiobookSourceSchema,
  NotFoundError,
  type SpokenChapter,
  type SpokenProgress,
} from '@sonora/core';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import { parseChapters } from './podcast-repos.js';
import { generateId, nowIso } from './shared.js';

interface BookRow {
  id: string;
  source: string;
  title: string;
  author: string | null;
  narrator: string | null;
  description: string | null;
  year: number | null;
  duration_sec: number;
  cover_art_path: string | null;
  chapters_json: string;
  chapter_count: number;
  created_at: string;
  on_shelf: number;
  position_sec: number | null;
  is_finished: number | null;
  progress_at: string | null;
}

export interface AudiobookInput {
  sourceKey: string;
  title: string;
  author: string | null;
  narrator: string | null;
  description: string | null;
  year: number | null;
  coverArtPath: string | null;
  signature: string | null;
  chapters: readonly SpokenChapter[];
  parts: readonly { location: string; durationSec: number }[];
}

export interface KnownAudiobook {
  id: string;
  sourceKey: string;
  signature: string | null;
  title: string;
  author: string | null;
  durationSec: number;
  isAvailable: boolean;
}

export interface AudiobookPartFile {
  source: AudiobookSource;
  location: string;
}

const BOOK_SELECT = `
  SELECT b.*, h.book_id IS NOT NULL AS on_shelf,
         g.position_sec, g.is_finished, g.updated_at AS progress_at
  FROM audiobooks b
  LEFT JOIN audiobook_shelf h ON h.book_id = b.id AND h.user_id = @userId
  LEFT JOIN audiobook_progress g ON g.book_id = b.id AND g.user_id = @userId`;

function toBook(row: BookRow): Audiobook {
  const source = AudiobookSourceSchema.parse(row.source);
  return {
    id: row.id,
    source,
    title: row.title,
    author: row.author,
    narrator: row.narrator,
    description: row.description,
    year: row.year,
    durationSec: row.duration_sec,
    chapterCount: row.chapter_count,
    hasCover: row.cover_art_path !== null,
    isOnShelf: source === 'folder' || row.on_shelf === 1,
    addedAt: row.created_at,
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

export function createAudiobookRepository(db: SqliteDatabase) {
  const stmtCache = createStatementCache(db);

  const save = db.transaction(
    (source: AudiobookSource, input: AudiobookInput, knownId?: string) => {
      const id = knownId ?? generateId();
      stmtCache
        .prepare(
          `INSERT INTO audiobooks (
             id, source, source_key, title, author, narrator, description,
             year, duration_sec, cover_art_path, chapters_json, chapter_count,
             signature, is_available, created_at
           ) VALUES (
             @id, @source, @sourceKey, @title, @author, @narrator, @description,
             @year, @durationSec, @coverArtPath, @chapters, @chapterCount,
             @signature, 1, @now
           )
           ON CONFLICT (id) DO UPDATE SET
             source_key = excluded.source_key, title = excluded.title,
             author = excluded.author, narrator = excluded.narrator,
             description = excluded.description, year = excluded.year,
             duration_sec = excluded.duration_sec,
             cover_art_path = excluded.cover_art_path,
             chapters_json = excluded.chapters_json,
             chapter_count = excluded.chapter_count,
             signature = excluded.signature, is_available = 1`,
        )
        .run({
          id,
          source,
          sourceKey: input.sourceKey,
          title: input.title,
          author: input.author,
          narrator: input.narrator,
          description: input.description,
          year: input.year,
          durationSec: input.parts.reduce(
            (sum, part) => sum + part.durationSec,
            0,
          ),
          coverArtPath: input.coverArtPath,
          chapters: JSON.stringify(input.chapters),
          chapterCount: input.chapters.length,
          signature: input.signature,
          now: nowIso(),
        });
      stmtCache
        .prepare<[string]>('DELETE FROM audiobook_parts WHERE book_id = ?')
        .run(id);
      const insertPart = stmtCache.prepare<[string, number, string, number]>(
        `INSERT INTO audiobook_parts (book_id, position, location, duration_sec)
         VALUES (?, ?, ?, ?)`,
      );
      input.parts.forEach(({ location, durationSec }, index) => {
        insertPart.run(id, index, location, durationSec);
      });
      return id;
    },
  );

  const audiobooks = {
    /** With `knownId` the book keeps its identity and everyone's place in it. */
    save(
      source: AudiobookSource,
      input: AudiobookInput,
      knownId?: string,
    ): string {
      return save(source, input, knownId);
    },

    findId(source: AudiobookSource, sourceKey: string): string | null {
      return (
        stmtCache
          .prepare<[string, string], { id: string }>(
            'SELECT id FROM audiobooks WHERE source = ? AND source_key = ?',
          )
          .get(source, sourceKey)?.id ?? null
      );
    },

    listKnown(source: AudiobookSource): KnownAudiobook[] {
      return stmtCache
        .prepare<
          [string],
          {
            id: string;
            source_key: string;
            signature: string | null;
            title: string;
            author: string | null;
            duration_sec: number;
            is_available: number;
          }
        >('SELECT * FROM audiobooks WHERE source = ?')
        .all(source)
        .map((row) => ({
          id: row.id,
          sourceKey: row.source_key,
          signature: row.signature,
          title: row.title,
          author: row.author,
          durationSec: row.duration_sec,
          isAvailable: row.is_available === 1,
        }));
    },

    setAvailable(ids: readonly string[], isAvailable: boolean): void {
      const update = stmtCache.prepare<[number, string]>(
        'UPDATE audiobooks SET is_available = ? WHERE id = ?',
      );
      db.transaction(() => {
        for (const id of ids) update.run(isAvailable ? 1 : 0, id);
      })();
    },

    countFromFolder(): number {
      return (
        stmtCache
          .prepare<[], { count: number }>(
            `SELECT COUNT(*) AS count FROM audiobooks
             WHERE source = 'folder' AND is_available = 1`,
          )
          .get()?.count ?? 0
      );
    },

    getForUser(id: string, userId: string): AudiobookDetail {
      const row = stmtCache
        .prepare<{ id: string; userId: string }, BookRow>(
          `${BOOK_SELECT} WHERE b.id = @id AND b.is_available = 1`,
        )
        .get({ id, userId });
      if (!row) throw new NotFoundError('Dieses Hörbuch gibt es nicht mehr.');
      let startSec = 0;
      const parts = stmtCache
        .prepare<[string], { position: number; duration_sec: number }>(
          `SELECT position, duration_sec FROM audiobook_parts
           WHERE book_id = ? ORDER BY position`,
        )
        .all(id)
        .map(({ position, duration_sec }) => {
          const part = { index: position, startSec, durationSec: duration_sec };
          startSec += duration_sec;
          return part;
        });
      return {
        ...toBook(row),
        parts,
        chapters: parseChapters(row.chapters_json),
      };
    },

    /** Everything on this person's shelf, sorted by author and title. */
    listShelf(userId: string): Audiobook[] {
      return stmtCache
        .prepare<{ userId: string }, BookRow>(
          `${BOOK_SELECT}
           WHERE b.is_available = 1
             AND (b.source = 'folder' OR h.book_id IS NOT NULL)
           ORDER BY COALESCE(b.author, b.title) COLLATE NOCASE,
                    b.title COLLATE NOCASE`,
        )
        .all({ userId })
        .map(toBook);
    },

    listBegun(userId: string, limit: number): Audiobook[] {
      return stmtCache
        .prepare<{ userId: string; limit: number }, BookRow>(
          `${BOOK_SELECT}
           WHERE b.is_available = 1 AND g.is_finished = 0 AND g.position_sec > 0
           ORDER BY g.updated_at DESC LIMIT @limit`,
        )
        .all({ userId, limit })
        .map(toBook);
    },

    putOnShelf(id: string, userId: string): void {
      stmtCache
        .prepare<[string, string, string]>(
          `INSERT INTO audiobook_shelf (user_id, book_id, created_at)
           VALUES (?, ?, ?) ON CONFLICT DO NOTHING`,
        )
        .run(userId, id, nowIso());
    },

    takeFromShelf(id: string, userId: string): void {
      stmtCache
        .prepare<[string, string]>(
          'DELETE FROM audiobook_shelf WHERE user_id = ? AND book_id = ?',
        )
        .run(userId, id);
    },

    getPart(bookId: string, position: number): AudiobookPartFile {
      const row = stmtCache
        .prepare<[string, number], { source: string; location: string }>(
          `SELECT b.source, p.location FROM audiobook_parts p
           JOIN audiobooks b ON b.id = p.book_id AND b.is_available = 1
           WHERE p.book_id = ? AND p.position = ?`,
        )
        .get(bookId, position);
      if (!row) throw new NotFoundError('Dieses Hörbuch gibt es nicht mehr.');
      return {
        source: AudiobookSourceSchema.parse(row.source),
        location: row.location,
      };
    },

    getCover(id: string): string | null {
      return (
        stmtCache
          .prepare<[string], { cover_art_path: string | null }>(
            'SELECT cover_art_path FROM audiobooks WHERE id = ?',
          )
          .get(id)?.cover_art_path ?? null
      );
    },

    /** Forgets books from LibriVox that were only looked at. */
    removeUnused(before: string): number {
      return stmtCache
        .prepare<[string]>(
          `DELETE FROM audiobooks
           WHERE source = 'librivox' AND created_at < ?
             AND NOT EXISTS (SELECT 1 FROM audiobook_shelf h
                             WHERE h.book_id = audiobooks.id)
             AND NOT EXISTS (SELECT 1 FROM audiobook_progress g
                             WHERE g.book_id = audiobooks.id)`,
        )
        .run(before).changes;
    },

    saveProgress(
      bookId: string,
      userId: string,
      positionSec: number,
      isFinished: boolean,
    ): SpokenProgress {
      const updatedAt = nowIso();
      audiobooks.getForUser(bookId, userId);
      stmtCache
        .prepare<[string, string, number, number, string]>(
          `INSERT INTO audiobook_progress
             (user_id, book_id, position_sec, is_finished, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, book_id) DO UPDATE SET
             position_sec = excluded.position_sec,
             is_finished = excluded.is_finished,
             updated_at = excluded.updated_at`,
        )
        .run(userId, bookId, positionSec, isFinished ? 1 : 0, updatedAt);
      return { positionSec, isFinished, updatedAt };
    },
  };

  return audiobooks;
}
