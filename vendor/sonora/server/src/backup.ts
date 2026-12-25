import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import {
  APP_VERSION,
  type Backup,
  type BackupJob,
  type BackupReason,
  type BackupsResponse,
  type EnvConfig,
  NotFoundError,
  SonoraError,
  ValidationError,
} from '@sonora/core';
import {
  checkDatabaseFile,
  copyDatabase,
  DEFAULT_MIGRATIONS_DIR,
  LAST_VERSION_SETTING,
  listMigrationFiles,
  readDatabaseState,
  type SqliteDatabase,
} from '@sonora/db';

/** Written by Sonora: time (UTC), reason and version are in the name. */
const OWN_NAME =
  /^sonora_(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})_(nightly|manual|update|restore|upload)_([\w.-]+)\.db\.gz$/;
/** Copied into the folder by hand. */
const ANY_NAME = /^[\p{L}\p{N}_][\p{L}\p{N} _.()-]*\.(?:db|db\.gz)$/u;
const SQLITE_MAGIC = 'SQLite format 3\0';
const NIGHTLY_HOUR = 4;
const FIRST_LOOK_MS = 2 * 60_000;
const LOOK_EVERY_MS = 10 * 60_000;
const RETRY_AFTER_ERROR_MS = 60 * 60_000;
/** Kept of each kind that nobody asked for by hand. */
const KEEP_UPDATES = 3;
const KEEP_RESTORES = 2;
/** Never fill the disk to the last byte: the live database needs room too. */
const RESERVE_BYTES = 256 * 1024 * 1024;

type Logger = {
  info: (obj: unknown, message: string) => void;
  warn: (obj: unknown, message: string) => void;
};

/** An older state on its way in; applied before the database is opened. */
const waitingFile = (databasePath: string) => `${databasePath}.restore`;

export function backupDirectory(config: EnvConfig): string {
  return path.resolve(
    config.BACKUP_DIR ||
      path.join(path.dirname(config.DATABASE_PATH), 'backups'),
  );
}

/**
 * Puts a state that `BackupService.prepareRestore` laid out in place of the
 * database. Runs at every start, so it also survives a crash in between.
 */
export function applyWaitingRestore(databasePath: string): boolean {
  if (databasePath === ':memory:') return false;
  const file = path.resolve(databasePath);
  const waiting = waitingFile(file);
  if (!fs.existsSync(waiting)) return false;
  // A write-ahead log of the old database would be replayed into the new one.
  fs.rmSync(`${file}-wal`, { force: true });
  fs.rmSync(`${file}-shm`, { force: true });
  fs.renameSync(waiting, file);
  return true;
}

/** The last time it was four in the morning, in the server's time zone. */
export function lastNight(now: Date): Date {
  const night = new Date(now);
  night.setHours(NIGHTLY_HOUR, 0, 0, 0);
  if (night > now) night.setDate(night.getDate() - 1);
  return night;
}

function parseName(id: string): Omit<Backup, 'sizeBytes'> | null {
  const match = OWN_NAME.exec(id);
  if (!match) return null;
  const [, day, hour, minute, second, reason, version] = match;
  const createdAt = `${String(day)}T${String(hour)}:${String(minute)}:${String(second)}.000Z`;
  if (Number.isNaN(Date.parse(createdAt))) return null;
  return {
    id,
    createdAt,
    reason: reason as BackupReason,
    version: version === 'unbekannt' ? null : (version ?? null),
  };
}

function buildName(
  createdAt: Date,
  reason: BackupReason,
  version: string | null,
): string {
  const [day, time = ''] = createdAt.toISOString().split('T');
  const safeVersion = (version ?? 'unbekannt').replace(/[^\w.-]/g, '');
  return `sonora_${String(day)}_${time.slice(0, 8).replaceAll(':', '-')}_${reason}_${safeVersion}.db.gz`;
}

function countBytes(onBytes: (total: number) => void): Transform {
  let total = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      total += chunk.length;
      try {
        onBytes(total);
        done(null, chunk);
      } catch (err) {
        done(err instanceof Error ? err : new SonoraError(String(err)));
      }
    },
  });
}

const busy = () =>
  new SonoraError(
    'Gerade läuft schon eine Sicherung.',
    'VALIDATION_ERROR',
    409,
  );

const tooFull = () =>
  new SonoraError(
    'Auf dem Datenträger ist zu wenig Platz für eine Sicherung.',
    'VALIDATION_ERROR',
    507,
  );

async function isGzip(file: string): Promise<boolean> {
  const handle = await fs.promises.open(file, 'r');
  try {
    const { buffer } = await handle.read(Buffer.alloc(16), 0, 16, 0);
    if (buffer.toString('latin1') === SQLITE_MAGIC) return false;
    if (buffer[0] === 0x1f && buffer[1] === 0x8b) return true;
    throw new ValidationError('Diese Datei ist keine Sicherung von Sonora.');
  } finally {
    await handle.close();
  }
}

export interface BackupServiceOptions {
  config: EnvConfig;
  db: SqliteDatabase;
  migrationsDir?: string | undefined;
  logger?: Logger;
  /** Starts Sonora again; without it nothing can be brought back. */
  restart?: (() => void) | undefined;
  now?: () => Date;
}

/** Copies of the database: made at night, before updates and on request. */
export class BackupService {
  readonly directory: string;
  private readonly bootId = randomUUID();
  private readonly databasePath: string;
  private readonly migrationsDir: string;
  private readonly now: () => Date;
  private readonly abort = new AbortController();
  private logger: Logger | null;
  private job: BackupJob | null = null;
  private running: Promise<unknown> | null = null;
  private lastError: string | null = null;
  private retryAt = 0;
  private timers: NodeJS.Timeout[] = [];

  constructor(private readonly options: BackupServiceOptions) {
    this.directory = backupDirectory(options.config);
    this.databasePath = path.resolve(options.config.DATABASE_PATH);
    this.migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
    this.now = options.now ?? (() => new Date());
    this.logger = options.logger ?? null;
  }

  /** Nothing to copy from, nothing to put in place. */
  get isAvailable(): boolean {
    return this.options.config.DATABASE_PATH !== ':memory:';
  }

  /** The server's log exists only after the first backup may be due. */
  start(logger: Logger): void {
    this.logger = logger;
    if (this.lastError) {
      logger.warn({ reason: this.lastError }, 'Backup before update failed');
    }
    if (!this.isAvailable) return;
    void this.sweep().catch((err: unknown) => {
      logger.warn({ err }, 'Could not clear unfinished backups');
    });
    if (this.options.config.BACKUP_KEEP === 0) return;
    const look = () => {
      void this.saveIfDue();
    };
    this.timers = [
      setTimeout(look, FIRST_LOOK_MS),
      setInterval(look, LOOK_EVERY_MS),
    ];
    for (const timer of this.timers) timer.unref();
  }

  async close(): Promise<void> {
    for (const timer of this.timers) clearTimeout(timer);
    this.timers = [];
    this.abort.abort();
    await this.running?.catch(() => undefined);
  }

  async status(): Promise<BackupsResponse> {
    return {
      bootId: this.bootId,
      directory: this.directory,
      freeBytes: await this.readFreeBytes(),
      keepNights: this.options.config.BACKUP_KEEP,
      canRestore: this.isAvailable && this.options.restart !== undefined,
      lastError: this.lastError,
      job: this.job,
      backups: await this.list(),
    };
  }

  /** Newest first. Reads the folder, so files copied in by hand show up. */
  async list(): Promise<Backup[]> {
    let names: string[];
    try {
      names = await fs.promises.readdir(this.directory);
    } catch {
      return [];
    }
    const found = await Promise.all(
      names
        .filter((name) => ANY_NAME.test(name))
        .map(async (name): Promise<Backup | null> => {
          const stat = await fs.promises
            .lstat(path.join(this.directory, name))
            .catch(() => null);
          if (!stat?.isFile()) return null;
          return {
            ...(parseName(name) ?? {
              id: name,
              createdAt: stat.mtime.toISOString(),
              reason: 'upload' as const,
              version: null,
            }),
            sizeBytes: stat.size,
          };
        }),
    );
    return found
      .filter((backup): backup is Backup => backup !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** Path of a listed backup; anything else in the folder stays out of reach. */
  async locate(id: string): Promise<string> {
    const backup = (await this.list()).find((entry) => entry.id === id);
    if (!backup) throw new NotFoundError('Diese Sicherung gibt es nicht mehr.');
    return path.join(this.directory, backup.id);
  }

  async remove(id: string): Promise<void> {
    await fs.promises.unlink(await this.locate(id));
  }

  assertIdle(): void {
    if (this.job) throw busy();
  }

  save(
    reason: BackupReason,
    version: string | null = APP_VERSION,
  ): Promise<void> {
    return this.exclusively('save', async () => {
      await this.write(reason, version, (done) => {
        this.report(done);
      });
      await this.prune();
    });
  }

  /**
   * Before new migrations or a new version touch the data. An older Sonora
   * cannot read what a newer one changed, so this is the way back.
   */
  async saveBeforeUpdate(): Promise<void> {
    if (!this.isAvailable) return;
    const { db } = this.options;
    const state = readDatabaseState(db);
    if (state.isNew) return;
    const known = new Set(state.applied);
    const hasNewTables = listMigrationFiles(this.migrationsDir).some(
      (name) => !known.has(name),
    );
    if (!hasNewTables && state.lastVersion === APP_VERSION) return;
    try {
      await this.save('update', state.lastVersion);
    } catch (err) {
      // Sonora still starts: migrations roll back on their own if they fail.
      this.noteFailure(err);
    }
  }

  rememberVersion(): void {
    this.options.db
      .prepare<[string, string, string]>(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json, updated_at = excluded.updated_at
         WHERE value_json <> excluded.value_json`,
      )
      .run(
        LAST_VERSION_SETTING,
        JSON.stringify(APP_VERSION),
        new Date().toISOString(),
      );
  }

  /** Once per night; a night the server slept through is made up for. */
  async saveIfDue(): Promise<boolean> {
    const now = this.now();
    if (this.job || now.getTime() < this.retryAt) return false;
    const last = (await this.list()).find(({ reason }) => reason === 'nightly');
    if (last && new Date(last.createdAt) >= lastNight(now)) return false;
    try {
      await this.save('nightly');
      this.logger?.info({ directory: this.directory }, 'Nightly backup made');
      return true;
    } catch (err) {
      if (this.abort.signal.aborted) return false;
      this.retryAt = now.getTime() + RETRY_AFTER_ERROR_MS;
      this.noteFailure(err);
      this.logger?.warn({ err }, 'Nightly backup failed');
      return false;
    }
  }

  /** Accepts a downloaded backup or a plain `sonora.db`. */
  receive(source: Readable, originalName = ''): Promise<Backup> {
    return this.exclusively('upload', async () => {
      const incoming = this.temporary('hochgeladen');
      const plain = this.temporary('entpackt');
      const packed = this.temporary('gepackt');
      await fs.promises.mkdir(this.directory, { recursive: true });
      const free = await this.readFreeBytes();
      try {
        await pipeline(
          source,
          countBytes((total) => {
            if (free !== null && total > free - RESERVE_BYTES) throw tooFull();
          }),
          fs.createWriteStream(incoming, { mode: 0o600 }),
          { signal: this.abort.signal },
        );
        this.report(0.4);
        const wasPacked = await isGzip(incoming);
        if (wasPacked) await this.unpack(incoming, plain);
        const { lastVersion } = checkDatabaseFile(wasPacked ? plain : incoming);
        this.report(0.7);
        if (!wasPacked) await this.pack(incoming, packed, () => undefined);
        const origin = parseName(path.basename(originalName));
        const file = this.freePath(
          origin ? new Date(origin.createdAt) : this.now(),
          'upload',
          lastVersion ?? origin?.version ?? null,
        );
        await fs.promises.rename(wasPacked ? incoming : packed, file);
        const { size } = await fs.promises.stat(file);
        const parsed = parseName(path.basename(file));
        if (!parsed) throw new SonoraError(`Unlesbarer Name: ${file}`);
        return { ...parsed, sizeBytes: size };
      } finally {
        await this.discard(incoming, plain, packed);
      }
    });
  }

  /**
   * Checks an older state and lays it next to the database. The present one is
   * saved first, so this step can be taken back as well. `restart` swaps them.
   */
  async prepareRestore(id: string): Promise<void> {
    if (!this.isAvailable || !this.options.restart) {
      throw new ValidationError(
        'Hier lässt sich keine Sicherung zurückspielen.',
      );
    }
    const file = await this.locate(id);
    await this.exclusively('restore', async () => {
      const waiting = waitingFile(this.databasePath);
      const plain = `${waiting}.neu`;
      try {
        if (await isGzip(file)) await this.unpack(file, plain);
        else await fs.promises.copyFile(file, plain);
        this.report(0.3);
        const { applied } = checkDatabaseFile(plain);
        const known = new Set(listMigrationFiles(this.migrationsDir));
        if (applied.some((name) => !known.has(name))) {
          throw new ValidationError(
            'Diese Sicherung stammt aus einer neueren Version von Sonora. Aktualisiere zuerst den Server.',
          );
        }
        this.report(0.4);
        await this.write('restore', APP_VERSION, (done) => {
          this.report(0.4 + done * 0.6);
        });
        await fs.promises.rename(plain, waiting);
        await this.prune();
      } finally {
        await this.discard(plain);
      }
    });
  }

  restart(): void {
    this.options.restart?.();
  }

  private async write(
    reason: BackupReason,
    version: string | null,
    onProgress: (done: number) => void,
  ): Promise<void> {
    const copy = this.temporary('kopie');
    const packed = this.temporary('gepackt');
    const { size } = await fs.promises.stat(this.databasePath);
    await fs.promises.mkdir(this.directory, { recursive: true });
    const free = await this.readFreeBytes();
    // The copy and its packed twin exist side by side for a moment.
    if (free !== null && free < size * 2 + RESERVE_BYTES) throw tooFull();
    const createdAt = this.now();
    try {
      await copyDatabase(this.options.db, copy, (done) => {
        this.abort.signal.throwIfAborted();
        onProgress(done * 0.5);
      });
      await this.pack(copy, packed, (done) => {
        onProgress(0.5 + done * 0.5);
      });
      await fs.promises.rename(
        packed,
        this.freePath(createdAt, reason, version),
      );
    } finally {
      await this.discard(copy, packed);
    }
    this.lastError = null;
  }

  /** Names count in seconds; two in the same one must not replace each other. */
  private freePath(
    createdAt: Date,
    reason: BackupReason,
    version: string | null,
  ): string {
    const time = new Date(createdAt);
    for (;;) {
      const file = path.join(this.directory, buildName(time, reason, version));
      if (!fs.existsSync(file)) return file;
      time.setSeconds(time.getSeconds() + 1);
    }
  }

  private async exclusively<T>(
    kind: BackupJob['kind'],
    work: () => Promise<T>,
  ): Promise<T> {
    if (!this.isAvailable) {
      throw new ValidationError('Ohne Datenbankdatei gibt es keine Sicherung.');
    }
    this.assertIdle();
    this.abort.signal.throwIfAborted();
    this.job = { kind, progress: 0 };
    const running = work();
    this.running = running;
    try {
      return await running;
    } finally {
      this.job = null;
      this.running = null;
    }
  }

  private report(progress: number): void {
    if (this.job) {
      this.job = { ...this.job, progress: Math.min(1, Math.max(0, progress)) };
    }
  }

  /** Shown in the app, because nobody reads the log of a failed night. */
  noteFailure(err: unknown): void {
    this.lastError =
      err instanceof SonoraError
        ? err.message
        : 'Die Sicherung ist fehlgeschlagen. Näheres steht im Protokoll des Servers.';
  }

  private async pack(
    from: string,
    to: string,
    onProgress: (done: number) => void,
  ): Promise<void> {
    const { size } = await fs.promises.stat(from);
    await pipeline(
      fs.createReadStream(from, { highWaterMark: 1024 * 1024 }),
      countBytes((total) => {
        onProgress(size > 0 ? total / size : 1);
      }),
      zlib.createGzip({ level: 5 }),
      fs.createWriteStream(to, { mode: 0o600 }),
      { signal: this.abort.signal },
    );
  }

  private async unpack(from: string, to: string): Promise<void> {
    const free = await this.readFreeBytes(path.dirname(to));
    try {
      await pipeline(
        fs.createReadStream(from),
        zlib.createGunzip(),
        countBytes((total) => {
          if (free !== null && total > free - RESERVE_BYTES) throw tooFull();
        }),
        fs.createWriteStream(to, { mode: 0o600 }),
        { signal: this.abort.signal },
      );
    } catch (err) {
      if (err instanceof SonoraError || this.abort.signal.aborted) throw err;
      throw new ValidationError('Diese Sicherung ist beschädigt.', {
        cause: err,
      });
    }
  }

  private temporary(name: string): string {
    return path.join(this.directory, `.sonora-${name}.tmp`);
  }

  private async discard(...files: string[]): Promise<void> {
    await Promise.all(
      files
        .flatMap((file) => [
          file,
          `${file}-journal`,
          `${file}-wal`,
          `${file}-shm`,
        ])
        .map((file) => fs.promises.rm(file, { force: true })),
    );
  }

  /** Files a crash left behind. */
  private async sweep(): Promise<void> {
    if (this.job) return;
    const names = await fs.promises
      .readdir(this.directory)
      .catch(() => [] as string[]);
    await this.discard(
      ...names
        .filter((name) => /^\.sonora-[a-z]+\.tmp$/.test(name))
        .map((name) => path.join(this.directory, name)),
    );
  }

  private async prune(): Promise<void> {
    const keep: Partial<Record<BackupReason, number>> = {
      nightly: Math.max(1, this.options.config.BACKUP_KEEP),
      update: KEEP_UPDATES,
      restore: KEEP_RESTORES,
    };
    const seen = new Map<BackupReason, number>();
    for (const { id, reason } of await this.list()) {
      const limit = keep[reason];
      const count = (seen.get(reason) ?? 0) + 1;
      seen.set(reason, count);
      if (limit !== undefined && count > limit && OWN_NAME.test(id)) {
        await fs.promises.rm(path.join(this.directory, id), { force: true });
      }
    }
  }

  private async readFreeBytes(
    directory = this.directory,
  ): Promise<number | null> {
    if (!this.isAvailable) return null;
    try {
      const { bavail, bsize } = await fs.promises
        .statfs(directory)
        .catch(() => fs.promises.statfs(path.dirname(this.databasePath)));
      return bavail * bsize;
    } catch {
      return null;
    }
  }
}
