import path from 'node:path';
import {
  type AudiobookFolder,
  type EnvConfig,
  ValidationError,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import { scanAudiobookFolder } from '@sonora/scanner';
import {
  assertAllowedMediaDirectoryPath,
  checkDirectoryAccessAsync,
} from '../library-sync.js';
import type { SpokenLogger } from './podcasts.js';

export const AUDIOBOOK_FOLDER_SETTING_KEY = 'spoken.audiobook_folder';
/** Coming back to the shelf looks for new books, but not every few seconds. */
const LOOK_AGAIN_MS = 2 * 60_000;

/** The folder an admin picked in the app, else the one from the environment. */
export function resolveAudiobookFolder(
  repos: SonoraRepositories,
  config: Pick<EnvConfig, 'AUDIOBOOKS_ROOT'>,
): string {
  try {
    const { value } = repos.settings.getSetting(AUDIOBOOK_FOLDER_SETTING_KEY);
    if (typeof value === 'string' && value) return value;
  } catch {
    // Nichts ausgewählt.
  }
  return path.resolve(config.AUDIOBOOKS_ROOT);
}

const contains = (parent: string, child: string) => {
  const relative = path.relative(parent, child);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
};

/** Keeps the shelf in line with the audiobook folder. */
export class AudiobookShelf {
  private readonly closing = new AbortController();
  private running: Promise<void> | null = null;
  private isDirty = false;
  /** Another folder was picked since the last look. */
  private isNewFolder = false;
  private lastScanAt = 0;
  private isReadable = false;

  constructor(
    private readonly options: {
      config: EnvConfig;
      repos: SonoraRepositories;
      log: SpokenLogger;
      /** Music that lay in the folder has to go, or may come back. */
      onFolderChanged: (libraryIds: readonly string[]) => void;
    },
  ) {}

  close(): Promise<void> {
    this.closing.abort();
    return this.running ?? Promise.resolve();
  }

  get folder(): string {
    return resolveAudiobookFolder(this.options.repos, this.options.config);
  }

  async describe(): Promise<AudiobookFolder> {
    if (!this.running) {
      const access = await checkDirectoryAccessAsync(this.folder);
      this.isReadable = access.readable;
    }
    return {
      path: this.folder,
      isReadable: this.isReadable,
      isScanning: this.running !== null,
      bookCount: this.options.repos.audiobooks.countFromFolder(),
    };
  }

  lookAgainSoon(): void {
    if (Date.now() - this.lastScanAt > LOOK_AGAIN_MS) void this.scan();
  }

  /** Reads the folder; a wish while reading starts one more round after it. */
  scan(): Promise<void> {
    if (this.closing.signal.aborted) return Promise.resolve();
    if (this.running) {
      this.isDirty = true;
      return this.running;
    }
    this.running = this.readFolder().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async readFolder(): Promise<void> {
    const { repos, config, log } = this.options;
    do {
      const { isNewFolder } = this;
      this.isDirty = false;
      this.isNewFolder = false;
      this.lastScanAt = Date.now();
      try {
        const { isReadable } = await scanAudiobookFolder(repos, this.folder, {
          coverCacheDir: config.COVER_CACHE_DIR,
          signal: this.closing.signal,
        });
        this.isReadable = isReadable;
        // An unplugged drive comes back, a folder nobody wants any more does not.
        if (!isReadable && isNewFolder) {
          repos.audiobooks.setAvailable(
            repos.audiobooks.listKnown('folder').map(({ id }) => id),
            false,
          );
        }
      } catch (err) {
        if (this.closing.signal.aborted) return;
        log.warn({ err }, 'Reading the audiobook folder failed');
      }
    } while (this.isDirty && !this.closing.signal.aborted);
  }

  /** `null` returns to the folder from the environment. */
  async setFolder(folder: string | null, userId: string): Promise<void> {
    const { repos } = this.options;
    const before = this.folder;
    if (folder === null) {
      repos.settings.deleteSetting(AUDIOBOOK_FOLDER_SETTING_KEY);
    } else {
      repos.settings.setSetting(
        AUDIOBOOK_FOLDER_SETTING_KEY,
        await this.assertUsable(folder),
        userId,
      );
    }
    if (this.folder === before) return;
    this.isNewFolder = true;
    void this.scan();
    this.options.onFolderChanged(
      repos.libraries
        .listEnabledLibraries()
        .filter(
          ({ rootPath }) =>
            contains(rootPath, before) || contains(rootPath, this.folder),
        )
        .map(({ id }) => id),
    );
  }

  private async assertUsable(folder: string): Promise<string> {
    if (!path.isAbsolute(folder)) {
      throw new ValidationError('Gib den ganzen Pfad an, mit / am Anfang.');
    }
    const resolved = path.resolve(folder);
    assertAllowedMediaDirectoryPath(resolved);
    const access = await checkDirectoryAccessAsync(resolved);
    if (!access.readable) {
      throw new ValidationError(
        `Den Ordner ${resolved} gibt es nicht, oder Sonora darf ihn nicht lesen.`,
      );
    }
    const real = access.canonicalPath ?? resolved;
    assertAllowedMediaDirectoryPath(real);
    for (const { rootPath } of this.options.repos.libraries.listLibraries()) {
      const library = await checkDirectoryAccessAsync(rootPath);
      if (contains(real, library.canonicalPath ?? path.resolve(rootPath))) {
        throw new ValidationError(
          'Darin liegt deine Musik. Wähle einen Ordner nur für Hörbücher.',
        );
      }
    }
    return resolved;
  }
}
