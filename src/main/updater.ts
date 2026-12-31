import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { UpdateState } from '../shared/state.js';
import type { FetchLike } from './server-link.js';

export const UPDATE_FEED =
  'https://api.github.com/repos/FinnH2008/sonora-desktop/releases/latest';

/** `setup`: installiert. `portable`: eine einzelne Datei. */
export type InstallKind = 'setup' | 'portable';

const FIRST_LOOK_MS = 15_000;
const LOOK_EVERY_MS = 6 * 60 * 60_000;
const ASSET_NAME: Record<InstallKind, RegExp> = {
  setup: /^Sonora-Setup-.*\.exe$/,
  portable: /^Sonora-Tragbar-.*\.exe$/,
};

interface Offer {
  version: string;
  notes: string;
  url: string;
  size: number;
  sha256: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** `true`, wenn `next` neuer ist. Vorabfassungen wie 1.2.0-beta zählen nicht. */
export function isNewer(next: string, current: string): boolean {
  const parse = (version: string) =>
    /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
  const [a, b] = [parse(next), parse(current)];
  if (!a || !b) return false;
  for (const [index, part] of a.entries()) {
    const other = b[index] ?? 0;
    if (part !== other) return part > other;
  }
  return false;
}

/** Liest die Antwort von GitHub. Ohne Prüfsumme wird nichts angenommen. */
export function readOffer(release: unknown, kind: InstallKind): Offer | null {
  if (!isRecord(release) || typeof release.tag_name !== 'string') return null;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  for (const asset of assets as unknown[]) {
    if (!isRecord(asset) || typeof asset.name !== 'string') continue;
    if (!ASSET_NAME[kind].test(asset.name) || asset.state !== 'uploaded') {
      continue;
    }
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(String(asset.digest))?.[1];
    if (!sha256 || typeof asset.browser_download_url !== 'string') return null;
    return {
      version: release.tag_name.replace(/^v/i, ''),
      notes: typeof release.body === 'string' ? release.body : '',
      url: asset.browser_download_url,
      size: Number(asset.size) || 0,
      sha256,
    };
  }
  return null;
}

/** Die Punkte aus dem Änderungstext, ohne Auszeichnung. */
export function readNotes(markdown: string): string[] {
  return markdown
    .split(/\r?\n/)
    .flatMap((line) => /^[-*] +(.+)/.exec(line)?.[1] ?? [])
    .map((line) =>
      line.replace(/\*\*|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'),
    )
    .slice(0, 8);
}

/** Holt neue Fassungen im Hintergrund und hält sie zum Einspielen bereit. */
export class Updater {
  state: UpdateState = {
    status: 'idle',
    version: null,
    progress: 0,
    notes: [],
    problem: null,
    checkedAt: null,
  };
  private file: string | null = null;
  private looking: Promise<void> | null = null;
  private readonly timers: NodeJS.Timeout[] = [];
  private readonly abort = new AbortController();

  constructor(
    private readonly options: {
      version: string;
      kind: InstallKind;
      directory: string;
      feed: string;
      fetch: FetchLike;
      isAutomatic: () => boolean;
      onChange: () => void;
      /** So lange bleibt die Suche mindestens zu sehen. */
      showForMs?: number;
    },
  ) {}

  start(): void {
    const look = () => {
      if (this.options.isAutomatic()) void this.look();
    };
    this.timers.push(
      setTimeout(look, FIRST_LOOK_MS),
      setInterval(look, LOOK_EVERY_MS),
    );
    for (const timer of this.timers) timer.unref();
  }

  close(): void {
    for (const timer of this.timers) clearTimeout(timer);
    this.abort.abort();
  }

  /** Die fertig geladene und geprüfte Datei. */
  get readyFile(): string | null {
    return this.state.status === 'ready' ? this.file : null;
  }

  look(): Promise<void> {
    this.looking ??= this.lookOnce().finally(() => {
      this.looking = null;
    });
    return this.looking;
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.options.onChange();
  }

  private async lookOnce(): Promise<void> {
    const { feed, kind, version, directory } = this.options;
    const before = this.state;
    if (before.status !== 'ready') {
      this.set({ status: 'checking', problem: null });
    }
    const seen = new Promise<void>((resolve) => {
      setTimeout(resolve, this.options.showForMs ?? 0);
    });
    try {
      const response = await this.options.fetch(feed, {
        headers: { accept: 'application/vnd.github+json' },
        credentials: 'omit',
        signal: AbortSignal.any([
          this.abort.signal,
          AbortSignal.timeout(20_000),
        ]),
      });
      if (!response.ok) throw new TypeError(String(response.status));
      const offer = readOffer(await response.json(), kind);
      await seen;
      this.set({ checkedAt: Date.now() });
      if (!offer || !isNewer(offer.version, version)) {
        await fs.promises.rm(directory, { recursive: true, force: true });
        this.file = null;
        this.set({ status: 'current', version: null });
        return;
      }
      if (before.status === 'ready' && before.version === offer.version) return;
      const file = path.join(directory, `${offer.version}-${kind}.exe`);
      this.set({
        status: 'loading',
        version: offer.version,
        progress: 0,
        notes: readNotes(offer.notes),
      });
      await this.load(offer, file);
      this.file = file;
      this.set({ status: 'ready', progress: 1 });
    } catch (error) {
      if (this.abort.signal.aborted) return;
      console.warn('Kein Update möglich:', error);
      await seen;
      // Eine fertige Fassung bleibt gültig, auch wenn GitHub gerade schweigt.
      if (before.status === 'ready') {
        this.set(before);
        return;
      }
      this.set({
        status: 'failed',
        problem:
          error instanceof ChecksumError
            ? 'Die geladene Datei war beschädigt. Sonora versucht es später noch einmal.'
            : 'GitHub ist gerade nicht erreichbar.',
      });
    }
  }

  private async load(offer: Offer, file: string): Promise<void> {
    if ((await hashFile(file)) === offer.sha256) return;
    const { directory } = this.options;
    await fs.promises.rm(directory, { recursive: true, force: true });
    await fs.promises.mkdir(directory, { recursive: true });
    const response = await this.options.fetch(offer.url, {
      credentials: 'omit',
      signal: this.abort.signal,
    });
    if (!response.ok || !response.body) {
      throw new TypeError(String(response.status));
    }
    const partial = `${file}.teil`;
    const target = await fs.promises.open(partial, 'w');
    const hash = createHash('sha256');
    let loaded = 0;
    let shown = 0;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value);
        await target.write(value);
        loaded += value.byteLength;
        const progress = Math.min(1, loaded / Math.max(1, offer.size));
        if (progress - shown >= 0.01) {
          shown = progress;
          this.set({ progress });
        }
      }
    } finally {
      await target.close();
    }
    if (hash.digest('hex') !== offer.sha256) {
      await fs.promises.rm(partial, { force: true });
      throw new ChecksumError('Prüfsumme stimmt nicht');
    }
    await fs.promises.rename(partial, file);
  }
}

class ChecksumError extends Error {}

async function hashFile(file: string): Promise<string | null> {
  try {
    const hash = createHash('sha256');
    for await (const part of fs.createReadStream(file)) {
      hash.update(part as Buffer);
    }
    return hash.digest('hex');
  } catch {
    return null;
  }
}

const OLD_SUFFIX = '.alt';

/**
 * Spielt eine geladene Fassung ein. Läuft als Letztes, bevor die App geht: Der
 * Installer wartet von selbst, bis sie beendet ist.
 */
export function installUpdate(options: {
  kind: InstallKind;
  file: string;
  /** Die tragbare Datei, die der Mensch startet. */
  portableFile: string | null;
  restart: boolean;
  launch: (file: string, args: string[]) => void;
}): void {
  const { kind, file, portableFile, restart, launch } = options;
  if (kind === 'setup') {
    launch(file, ['/S', '--updated', ...(restart ? ['--force-run'] : [])]);
    return;
  }
  if (!portableFile) return;
  // Eine laufende Datei lässt sich nicht überschreiben, aber umbenennen.
  const old = `${portableFile}${OLD_SUFFIX}`;
  fs.rmSync(old, { force: true });
  fs.renameSync(portableFile, old);
  try {
    fs.copyFileSync(file, portableFile);
  } catch (error) {
    fs.rmSync(portableFile, { force: true });
    fs.renameSync(old, portableFile);
    throw error;
  }
  if (restart) launch(portableFile, []);
}

/** Räumt die Vorgängerin einer tragbaren Fassung weg. */
export function removeOldPortable(portableFile: string): void {
  fs.rm(`${portableFile}${OLD_SUFFIX}`, { force: true }, () => undefined);
}
