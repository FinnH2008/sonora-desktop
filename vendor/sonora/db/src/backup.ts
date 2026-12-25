import fs from 'node:fs';
import Database from 'better-sqlite3';
import { DatabaseError, ValidationError } from '@sonora/core';
import type { SqliteDatabase } from './index.js';

/** Setting that remembers which Sonora last ran on this database. */
export const LAST_VERSION_SETTING = 'system.last_version';

/** Small enough that music requests get their turn between two steps. */
const PAGES_PER_STEP = 200;

/**
 * Copies the live database with SQLite's online backup. The server keeps
 * reading and writing meanwhile. An error thrown by `onProgress` stops it.
 */
export async function copyDatabase(
  db: SqliteDatabase,
  target: string,
  onProgress: (done: number) => void,
): Promise<void> {
  await db.backup(target, {
    progress: ({ totalPages, remainingPages }) => {
      onProgress(totalPages > 0 ? 1 - remainingPages / totalPages : 0);
      return PAGES_PER_STEP;
    },
  });
}

export interface DatabaseState {
  /** Nothing has ever been stored here. */
  isNew: boolean;
  applied: string[];
  lastVersion: string | null;
}

/** What is in a database before migrations touch it. */
export function readDatabaseState(db: SqliteDatabase): DatabaseState {
  const tables = new Set(
    db
      .prepare<[], { name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )
      .all()
      .map(({ name }) => name),
  );
  if (!tables.has('_migrations') || !tables.has('settings')) {
    return { isNew: true, applied: [], lastVersion: null };
  }
  const applied = db
    .prepare<[], { name: string }>('SELECT name FROM _migrations ORDER BY id')
    .all()
    .map(({ name }) => name);
  const row = db
    .prepare<[string], { value_json: string }>(
      'SELECT value_json FROM settings WHERE key = ?',
    )
    .get(LAST_VERSION_SETTING);
  const version: unknown = row ? JSON.parse(row.value_json) : null;
  return {
    isNew: applied.length === 0,
    applied,
    lastVersion: typeof version === 'string' ? version : null,
  };
}

/** Names of all migrations this Sonora ships. */
export function listMigrationFiles(migrationsDir: string): string[] {
  return fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));
}

/**
 * Opens a copied database file, checks every page and folds a leftover
 * write-ahead log into it, so the single file is all there is to move.
 */
export function checkDatabaseFile(file: string): DatabaseState {
  let db: SqliteDatabase;
  try {
    db = new Database(file);
  } catch (err) {
    throw new DatabaseError('Failed to open the copied database', {
      cause: err,
    });
  }
  try {
    const rows = db.pragma('quick_check(1)') as { quick_check?: string }[];
    if (rows[0]?.quick_check !== 'ok') {
      throw new ValidationError('Diese Sicherung ist beschädigt.');
    }
    db.pragma('journal_mode = DELETE');
    const state = readDatabaseState(db);
    if (state.isNew) {
      throw new ValidationError('In dieser Datei steckt keine Sonora-Daten.');
    }
    return state;
  } catch (err) {
    if (err instanceof ValidationError) throw err;
    throw new ValidationError(
      'Diese Datei ist keine lesbare Sicherung von Sonora.',
      { cause: err },
    );
  } finally {
    db.close();
  }
}
