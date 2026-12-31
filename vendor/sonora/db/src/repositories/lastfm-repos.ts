import { createStatementCache, type SqliteDatabase } from '../index.js';
import { generateId, nowIso } from './shared.js';

export interface LastfmAccount {
  userId: string;
  sessionKey: string | null;
  username: string | null;
  pendingToken: string | null;
  enabled: boolean;
  lastScrobbledAt: string | null;
  lastError: string | null;
}

export interface LastfmJob {
  id: string;
  userId: string;
  listenedAtSec: number;
  payload: Record<string, string>;
  attemptCount: number;
}

interface AccountRow {
  user_id: string;
  session_key: string | null;
  username: string | null;
  pending_token: string | null;
  enabled: number;
  last_scrobbled_at: string | null;
  last_error: string | null;
}

interface JobRow {
  id: string;
  user_id: string;
  listened_at_sec: number;
  payload_json: string;
  attempt_count: number;
}

function toPayload(json: string): Record<string, string> {
  const value: unknown = JSON.parse(json);
  if (typeof value !== 'object' || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === 'string',
    ),
  );
}

export function createLastfmRepository(db: SqliteDatabase) {
  const statements = createStatementCache(db);

  const get = (userId: string): LastfmAccount => {
    const row = statements
      .prepare<[string], AccountRow>(
        'SELECT * FROM user_lastfm WHERE user_id = ?',
      )
      .get(userId);
    return {
      userId,
      sessionKey: row?.session_key ?? null,
      username: row?.username ?? null,
      pendingToken: row?.pending_token ?? null,
      enabled: row ? row.enabled === 1 : true,
      lastScrobbledAt: row?.last_scrobbled_at ?? null,
      lastError: row?.last_error ?? null,
    };
  };

  return {
    get,

    /** Ändert nur die genannten Felder. */
    save(
      userId: string,
      changes: Partial<Omit<LastfmAccount, 'userId'>>,
    ): void {
      const next = { ...get(userId), ...changes };
      statements
        .prepare(
          `INSERT INTO user_lastfm (
             user_id, session_key, username, pending_token, enabled,
             last_scrobbled_at, last_error, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             session_key = excluded.session_key,
             username = excluded.username,
             pending_token = excluded.pending_token,
             enabled = excluded.enabled,
             last_scrobbled_at = excluded.last_scrobbled_at,
             last_error = excluded.last_error,
             updated_at = excluded.updated_at`,
        )
        .run(
          userId,
          next.sessionKey,
          next.username,
          next.pendingToken,
          next.enabled ? 1 : 0,
          next.lastScrobbledAt,
          next.lastError,
          nowIso(),
        );
    },

    /** Trennt die Verbindung samt wartender Titel. */
    remove(userId: string): void {
      db.transaction(() => {
        statements
          .prepare('DELETE FROM user_lastfm WHERE user_id = ?')
          .run(userId);
        statements
          .prepare('DELETE FROM lastfm_queue WHERE user_id = ?')
          .run(userId);
      })();
    },

    enqueue(
      userId: string,
      listenedAtSec: number,
      payload: Record<string, string>,
    ): void {
      statements
        .prepare(
          `INSERT INTO lastfm_queue
             (id, user_id, listened_at_sec, payload_json, next_attempt_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(
          generateId(),
          userId,
          listenedAtSec,
          JSON.stringify(payload),
          nowIso(),
        );
    },

    listDue(userId: string | null, limit = 25): LastfmJob[] {
      return statements
        .prepare<[string | null, string | null, string, number], JobRow>(
          `SELECT q.id, q.user_id, q.listened_at_sec, q.payload_json, q.attempt_count
           FROM lastfm_queue q
           JOIN user_lastfm a ON a.user_id = q.user_id
           WHERE (? IS NULL OR q.user_id = ?)
             AND q.status = 'pending'
             AND q.next_attempt_at <= ?
             AND a.session_key IS NOT NULL
             AND a.enabled = 1
           ORDER BY q.listened_at_sec
           LIMIT ?`,
        )
        .all(userId, userId, nowIso(), limit)
        .map((row) => ({
          id: row.id,
          userId: row.user_id,
          listenedAtSec: row.listened_at_sec,
          payload: toPayload(row.payload_json),
          attemptCount: row.attempt_count,
        }));
    },

    markSent(id: string): void {
      statements
        .prepare(
          `UPDATE lastfm_queue SET status = 'sent', last_error = NULL WHERE id = ?`,
        )
        .run(id);
    },

    /** Nach dem letzten Versuch oder einem endgültigen Fehler: `failed`. */
    markError(id: string, error: string, retryAt: string | null): void {
      statements
        .prepare(
          `UPDATE lastfm_queue
           SET attempt_count = attempt_count + 1,
               last_error = ?,
               status = CASE WHEN ? IS NULL THEN 'failed' ELSE 'pending' END,
               next_attempt_at = COALESCE(?, next_attempt_at)
           WHERE id = ?`,
        )
        .run(error, retryAt, retryAt, id);
    },

    counts(userId: string): { pending: number; sent: number; failed: number } {
      const counts = { pending: 0, sent: 0, failed: 0 };
      for (const row of statements
        .prepare<
          [string],
          { status: 'pending' | 'sent' | 'failed'; amount: number }
        >(
          `SELECT status, COUNT(*) AS amount FROM lastfm_queue
           WHERE user_id = ? GROUP BY status`,
        )
        .all(userId)) {
        counts[row.status] = row.amount;
      }
      return counts;
    },
  };
}
