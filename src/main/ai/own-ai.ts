import fs from 'node:fs';
import path from 'node:path';
import type { AiPlaylistsStatusResponse, AiQuestion } from '@sonora/core';
import {
  AI_MODEL_IDS,
  type AiDownload,
  type AiModelId,
  type AiPlace,
  type AiState,
  findAiModel,
  fitOf,
} from '../../shared/ai.js';
import { DesktopError } from '../errors.js';
import type { FetchLike } from '../server-link.js';
import { Llama, type LaunchLlama } from './llama.js';
import {
  downloadPinned,
  partialBytes,
  removeDownload,
} from './pinned-download.js';
import type { AiSources } from './sources.js';
import { unzip } from './unzip.js';

export interface AiChoice {
  place: AiPlace;
  model: AiModelId;
  /** Läuft ein Download, geht er beim nächsten Start weiter. */
  loading: AiModelId | null;
}

/** Startet die Engine; `null` steht für die Fassung, die Tests mitbringen. */
export type LaunchLlamaFrom = (program: string | null) => LaunchLlama;

const ENGINE_FILE = 'llama-server.exe';
/** So viel bleibt auf der Platte frei, damit Windows nicht klemmt. */
const RESERVE_BYTES = 1024 ** 3;
const REPORT_EVERY_MS = 300;

const exists = (file: string) =>
  fs.promises.access(file).then(
    () => true,
    () => false,
  );

function formatGigabytes(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB`;
}

/** Die KI auf diesem Rechner: Modelle laden, starten und fragen. */
export class OwnAi {
  private readonly llama: Llama;
  private installed: AiModelId[] = [];
  private begun: AiState['begun'] = {};
  private download: AiDownload | null = null;
  private abort: AbortController | null = null;
  private problem: string | null = null;
  private isClosed = false;
  private isEngineGone = false;
  /** Was auf der Platte liegt, ist gelesen. */
  readonly ready: Promise<void>;

  constructor(
    private readonly options: {
      directory: string;
      sources: AiSources;
      memoryBytes: number;
      fetch: FetchLike;
      /** Bringt ein Test seine eigene Engine mit, lädt die App keine. */
      hasOwnEngine: boolean;
      /** Ordner mit der C++-Laufzeit, die neben die Engine gehört. */
      runtime: string | null;
      launch: LaunchLlamaFrom;
      read: () => AiChoice;
      write: (choice: Partial<AiChoice>) => void;
      onChange: () => void;
    },
  ) {
    this.llama = new Llama({
      launch: (args, key, onExit) =>
        options.launch(options.hasOwnEngine ? null : this.engineProgram)(
          args,
          key,
          onExit,
        ),
      fetch: options.fetch,
      onChange: options.onChange,
    });
    this.ready = this.look().then(() => {
      const { loading, place, model } = options.read();
      // Nach einem Update der App fehlt manchmal nur die neue Engine.
      const wanted =
        loading ?? (place === 'here' && this.isEngineGone ? model : null);
      if (wanted) void this.load(wanted);
    });
  }

  get state(): AiState {
    const { place, model } = this.options.read();
    return {
      place,
      model,
      memoryBytes: this.options.memoryBytes,
      installed: this.installed,
      begun: this.begun,
      download: this.download,
      mind: this.llama.mind,
      problem: this.problem,
    };
  }

  /** Beantwortet dieser Rechner die Fragen? */
  get isHere(): boolean {
    return this.options.read().place === 'here';
  }

  /** Was die Oberfläche statt der Auskunft des Servers sieht. */
  get status(): Omit<AiPlaylistsStatusResponse, 'wish'> {
    const { model } = this.options.read();
    const { download, installed, problem } = this;
    const isLoading = download?.model === model;
    return {
      enabled: isLoading || installed.includes(model),
      provider: 'openai_compatible',
      model: `${findAiModel(model).name} auf diesem PC`,
      download: isLoading
        ? { percent: Math.floor((download.loaded / download.total) * 100) }
        : null,
      problem,
    };
  }

  choosePlace(place: AiPlace): void {
    this.problem = null;
    this.options.write({ place });
    if (place === 'server') this.llama.rest();
    this.options.onChange();
  }

  /** Nimmt ein Modell und holt es, falls es noch fehlt. */
  async use(id: AiModelId): Promise<void> {
    await this.ready;
    if (fitOf(findAiModel(id), this.options.memoryBytes) === 'no') {
      throw new DesktopError(
        'AI_TOO_BIG',
        'Dafür hat dieser PC zu wenig Arbeitsspeicher. Nimm ein kleineres Modell.',
      );
    }
    this.options.write({ place: 'here' });
    if (this.installed.includes(id)) {
      this.problem = null;
      this.options.write({ model: id });
      this.options.onChange();
      void this.wake().catch(() => undefined);
      return;
    }
    void this.load(id);
  }

  pause(): void {
    this.options.write({ loading: null });
    this.abort?.abort();
  }

  async remove(id: AiModelId): Promise<void> {
    if (this.download?.model === id) this.pause();
    const { model } = this.options.read();
    if (model === id) this.llama.rest();
    await removeDownload(this.modelFile(id));
    await this.look();
    const [next] = this.installed;
    if (model === id && next) this.options.write({ model: next });
    this.problem = null;
    this.options.onChange();
  }

  /** Holt das Modell in den Speicher, damit ein Wunsch nicht darauf wartet. */
  async wake(): Promise<void> {
    const { model } = this.options.read();
    if (!this.installed.includes(model)) return;
    await this.guard(() => this.llama.wake(this.modelFile(model)));
  }

  /** Wirft, solange hier noch niemand antworten kann. */
  assertReady(): void {
    const { model } = this.options.read();
    if (this.installed.includes(model)) return;
    throw new DesktopError(
      'AI_MISSING',
      this.download
        ? 'Die KI wird noch geladen. Danach ist sie verfügbar.'
        : 'Auf diesem PC liegt noch keine KI. Such dir in den Einstellungen eine aus.',
      409,
    );
  }

  ask(question: AiQuestion, signal: AbortSignal): Promise<string> {
    this.assertReady();
    const { model } = this.options.read();
    return this.guard(() =>
      this.llama.ask(this.modelFile(model), question, signal),
    );
  }

  close(): void {
    this.isClosed = true;
    this.abort?.abort();
    this.llama.close();
  }

  private get engineDirectory(): string {
    return path.join(this.options.directory, 'engine');
  }

  private get engineProgram(): string {
    const { version } = this.options.sources.engine;
    return path.join(this.engineDirectory, version, ENGINE_FILE);
  }

  private modelFile(id: AiModelId): string {
    return path.join(this.options.directory, 'models', `${id}.gguf`);
  }

  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      const result = await work();
      if (this.problem) {
        this.problem = null;
        this.options.onChange();
      }
      return result;
    } catch (error) {
      if (error instanceof DesktopError) this.problem = error.message;
      this.options.onChange();
      throw error;
    }
  }

  private async look(): Promise<void> {
    const hasEngine =
      this.options.hasOwnEngine || (await exists(this.engineProgram));
    const installed: AiModelId[] = [];
    const begun: AiState['begun'] = {};
    this.isEngineGone = false;
    for (const id of AI_MODEL_IDS) {
      const { bytes } = this.options.sources.models[id];
      if (await exists(this.modelFile(id))) {
        if (hasEngine) installed.push(id);
        else begun[id] = 0.99;
        this.isEngineGone ||= !hasEngine;
        continue;
      }
      const part = await partialBytes(this.modelFile(id));
      if (part > 0) begun[id] = Math.min(0.99, part / bytes);
    }
    this.installed = installed;
    this.begun = begun;
    this.options.onChange();
  }

  private async load(id: AiModelId): Promise<void> {
    if (this.download?.model === id) return;
    this.abort?.abort();
    const { sources } = this.options;
    const abort = new AbortController();
    this.abort = abort;
    this.problem = null;
    // Bis das neue Modell da ist, antwortet das alte weiter.
    const isReplacing = this.installed.includes(this.options.read().model);
    this.options.write({ loading: id, ...(isReplacing ? {} : { model: id }) });
    const { bytes } = sources.models[id];
    this.download = { model: id, loaded: 0, total: bytes, bytesPerSecond: 0 };
    this.options.onChange();
    const engine =
      this.options.hasOwnEngine || (await exists(this.engineProgram))
        ? null
        : sources.engine;
    const total = bytes + (engine?.bytes ?? 0);
    const report = this.reporter(id, total);
    try {
      await this.checkSpace(id, total);
      if (engine) {
        await this.loadEngine(abort.signal, report);
      }
      const base = engine?.bytes ?? 0;
      if (!(await exists(this.modelFile(id)))) {
        await downloadPinned(sources.models[id], this.modelFile(id), {
          fetch: this.options.fetch,
          signal: abort.signal,
          onProgress: (loaded, received) => {
            report(base + loaded, received);
          },
        });
      }
      this.options.write({ loading: null, model: id });
    } catch (error) {
      if (!abort.signal.aborted) {
        console.warn('Die KI ließ sich nicht laden:', error);
        this.problem =
          error instanceof DesktopError
            ? error.message
            : 'Das Laden hat nicht geklappt. Versuch es noch einmal.';
        this.options.write({ loading: null });
      }
    } finally {
      if (this.abort === abort && !this.isClosed) {
        await this.look();
        // Inzwischen kann schon das nächste Modell laden.
        if (this.abort === abort) {
          this.abort = null;
          this.download = null;
          this.options.onChange();
        }
      }
    }
    if (this.isHere && this.installed.includes(id)) {
      void this.wake().catch(() => undefined);
    }
  }

  /** Zählt mit und meldet nicht öfter, als jemand hinschauen kann. */
  private reporter(
    model: AiModelId,
    total: number,
  ): (loaded: number, received: number) => void {
    let shownAt = 0;
    let recent = 0;
    let bytesPerSecond = 0;
    return (loaded, received) => {
      recent += received;
      const now = Date.now();
      const passed = now - shownAt;
      if (passed < REPORT_EVERY_MS) return;
      if (shownAt > 0) {
        const speed = (recent * 1000) / passed;
        bytesPerSecond =
          bytesPerSecond === 0 ? speed : bytesPerSecond * 0.85 + speed * 0.15;
      }
      shownAt = now;
      recent = 0;
      this.download = { model, loaded, total, bytesPerSecond };
      this.options.onChange();
    };
  }

  private async checkSpace(id: AiModelId, total: number): Promise<void> {
    await fs.promises.mkdir(this.options.directory, { recursive: true });
    const { bavail, bsize } = await fs.promises.statfs(this.options.directory);
    const missing =
      total +
      RESERVE_BYTES -
      (await partialBytes(this.modelFile(id))) -
      bavail * bsize;
    if (missing <= 0) return;
    throw new DesktopError(
      'DISK_FULL',
      `Auf der Festplatte fehlen dafür noch ${formatGigabytes(missing)}.`,
    );
  }

  private async loadEngine(
    signal: AbortSignal,
    onProgress: (loaded: number, received: number) => void,
  ): Promise<void> {
    const { engine } = this.options.sources;
    const archive = path.join(this.options.directory, `${engine.version}.zip`);
    await downloadPinned(engine, archive, {
      fetch: this.options.fetch,
      signal,
      onProgress,
    });
    const fresh = path.join(this.options.directory, 'engine.neu');
    await fs.promises.rm(fresh, { recursive: true, force: true });
    const { runtime } = this.options;
    const added = runtime ? await fs.promises.readdir(runtime) : [];
    // Die übrigen Programme im Paket braucht Sonora nicht.
    await unzip(
      archive,
      fresh,
      (name) =>
        !added.includes(name) &&
        (!name.endsWith('.exe') || name.endsWith(ENGINE_FILE)),
    );
    if (runtime) {
      for (const name of added) {
        await fs.promises.copyFile(
          path.join(runtime, name),
          path.join(fresh, name),
        );
      }
    }
    await fs.promises.rm(this.engineDirectory, {
      recursive: true,
      force: true,
      maxRetries: 3,
    });
    await fs.promises.mkdir(this.engineDirectory, { recursive: true });
    await fs.promises.rename(
      fresh,
      path.join(this.engineDirectory, engine.version),
    );
    await fs.promises.rm(archive, { force: true });
  }
}
