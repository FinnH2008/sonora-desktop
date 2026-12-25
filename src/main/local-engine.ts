import type {
  EngineCalls,
  EngineMessage,
  EngineOptions,
  EngineRequest,
  EngineStatus,
} from '../shared/engine.js';
import { DesktopError } from './errors.js';
import type { FetchLike } from './server-link.js';

export interface EngineProcess {
  post: (message: EngineRequest) => void;
  kill: () => void;
}

/** Seite und Tabellen findet nur, wer die App ausgepackt hat. */
export type LaunchOptions = Omit<EngineOptions, 'guestPage' | 'migrations'>;

export type LaunchEngine = (
  options: LaunchOptions,
  onMessage: (message: EngineMessage) => void,
  onExit: () => void,
) => EngineProcess;

interface Address {
  origin: string;
  token: string;
}

type ReturnValue<K extends keyof EngineCalls> = Awaited<
  ReturnType<EngineCalls[K]>
>;

interface Waiting {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

const RESTART_AFTER_MS = 1000;
/** Nach so vielen Fehlstarts fragt die App, statt weiter zu probieren. */
const MAX_RESTARTS = 5;
const CLOSE_PATIENCE_MS = 3500;

const NOTHING: EngineStatus = {
  local: {
    folders: [],
    scan: { running: true, done: 0, total: 0, lastAt: null },
    broken: false,
  },
  collections: [],
  storage: { usedBytes: 0, trackCount: 0 },
};

function broken(message: string): DesktopError {
  return new DesktopError('ENGINE_DOWN', message, 503);
}

/** Der Sonora-Kern in der App: startet ihn, spricht mit ihm, fängt ihn auf. */
export class LocalEngine {
  status = NOTHING;
  private process: EngineProcess;
  private address!: Promise<Address>;
  private setAddress: (address: Address) => void = () => undefined;
  private failAddress: (error: Error) => void = () => undefined;
  private readonly waiting = new Map<number, Waiting>();
  private nextId = 1;
  private restarts = 0;
  private isRestartWanted = false;
  private isRunning = false;
  private restartTimer: NodeJS.Timeout | null = null;
  private onClosed: (() => void) | null = null;

  constructor(
    private readonly launch: LaunchEngine,
    private readonly fetchImpl: FetchLike,
    private readonly options: LaunchOptions & {
      onChange: () => void;
      onReady: () => void;
    },
  ) {
    this.expectAddress();
    this.process = this.start();
  }

  async request(path: string, init: RequestInit): Promise<Response> {
    const { origin, token } = await this.address;
    const headers = new Headers(init.headers);
    headers.set('x-sonora-session', token);
    try {
      return await this.fetchImpl(`${origin}${path}`, {
        ...init,
        headers,
        credentials: 'omit',
      });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw broken('Sonora startet gerade neu. Versuch es gleich noch einmal.');
    }
  }

  async albumTracks(albumId: string): Promise<unknown[]> {
    const response = await this.request(
      `/api/v1/albums/${encodeURIComponent(albumId)}`,
      {},
    );
    const { tracks } = (await response.json()) as { tracks?: unknown[] };
    return tracks ?? [];
  }

  async call<K extends keyof EngineCalls>(
    name: K,
    argument?: Parameters<EngineCalls[K]>[0],
  ): Promise<ReturnValue<K>> {
    await this.address;
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<ReturnValue<K>>((resolve, reject) => {
      this.waiting.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.process.post({ type: 'call', id, name, argument });
    });
  }

  close(): Promise<void> {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.failAddress(broken('Sonora ist beendet.'));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.process.kill();
        resolve();
      }, CLOSE_PATIENCE_MS);
      this.onClosed = () => {
        clearTimeout(timer);
        resolve();
      };
      this.process.post({ type: 'close' });
    });
  }

  /** Noch ein Versuch, nachdem die App aufgegeben hat. */
  retry(): void {
    if (!this.status.local.broken) return;
    this.restarts = 0;
    this.expectAddress();
    this.setBroken(false);
    this.process = this.start();
  }

  private setBroken(broken: boolean): void {
    this.status = {
      ...this.status,
      local: { ...this.status.local, broken },
    };
    this.options.onChange();
  }

  /** Wer nach dem Kern fragt, wartet ab hier auf den nächsten Start. */
  private expectAddress(): void {
    this.isRunning = false;
    this.address = new Promise((resolve, reject) => {
      this.setAddress = resolve;
      this.failAddress = reject;
    });
    this.address.catch(() => undefined);
  }

  private start(): EngineProcess {
    const { directory, userName, folders } = this.options;
    return this.launch(
      { directory, userName, folders },
      (message) => {
        this.receive(message);
      },
      () => {
        this.stopped();
      },
    );
  }

  private receive(message: EngineMessage): void {
    switch (message.type) {
      case 'ready':
        this.isRunning = true;
        this.setAddress(message);
        this.options.onReady();
        this.options.onChange();
        return;
      case 'restarting':
        this.isRestartWanted = true;
        this.expectAddress();
        return;
      case 'status':
        this.status = message.status;
        this.options.onChange();
        return;
      default: {
        const waiting = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        if (message.type === 'answer') waiting?.resolve(message.value);
        else {
          waiting?.reject(
            new DesktopError('ENGINE_REFUSED', message.message, 400),
          );
        }
      }
    }
  }

  private stopped(): void {
    const error = broken('Sonora startet gerade neu.');
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
    if (this.onClosed) {
      this.onClosed();
      return;
    }
    if (this.isRestartWanted) {
      this.isRestartWanted = false;
      this.process = this.start();
      return;
    }
    if (this.isRunning) this.expectAddress();
    if (this.restarts >= MAX_RESTARTS) {
      this.failAddress(broken('Sonora konnte deine Musik nicht öffnen.'));
      this.setBroken(true);
      return;
    }
    this.restarts += 1;
    this.restartTimer = setTimeout(() => {
      this.process = this.start();
    }, RESTART_AFTER_MS);
  }
}
