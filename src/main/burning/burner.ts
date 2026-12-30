import type { DriveView } from '../../shared/disc.js';
import { DesktopError } from '../errors.js';

/** Eine Zeile vom Helfer, der Windows zum Brennen bringt. */
export type BurnerMessage =
  | { type: 'drives'; drives: DriveView[]; problem?: BurnerProblem }
  | { type: 'progress'; step: BurnStep; done: number }
  | { type: 'done'; hasPauses: boolean; hasText?: boolean; toc?: unknown }
  | { type: 'failed'; problem: BurnerProblem };

export type BurnStep = 'prepare' | 'write' | 'finish' | 'erase' | 'read';

export interface BurnerProblem {
  code: string;
  message: string;
}

export type BurnerOrder =
  | {
      do: 'sound';
      drive: string;
      pcm: string;
      /** Länge jedes Titels in Sektoren. */
      tracks: number[];
      text: string;
      speed: number;
    }
  | { do: 'files'; drive: string; folder: string; label: string }
  | { do: 'erase' | 'eject'; drive: string }
  /** Ohne Laufwerk: das erste mit einer Ton-CD. */
  | { do: 'toc'; drive?: string }
  | {
      do: 'rip';
      drive: string;
      start: number;
      sectors: number;
      file: string;
      careful: boolean;
    }
  | { do: 'cancel' };

export interface BurnerProcess {
  send: (order: BurnerOrder) => void;
  /** Der Helfer beendet noch, was er gerade tut, und geht dann. */
  end: () => void;
}

export type LaunchBurner = (
  onMessage: (message: BurnerMessage) => void,
  onExit: () => void,
) => BurnerProcess;

const BROKEN = 'Die CD ließ sich nicht brennen. Oft hilft ein neuer Rohling.';

/** Die häufigsten Meldungen von Windows, in einem Satz mit Ausweg. */
const PROBLEMS: Record<string, string> = {
  cancelled: 'Abgebrochen.',
  C0AA0202: 'Im Laufwerk liegt keine CD mehr.',
  C0AA0203: 'Mit dieser CD kann das Laufwerk nichts anfangen.',
  C0AA0204: 'Die CD liegt verkehrt herum im Laufwerk.',
  C0AA0205: 'Das Laufwerk läuft noch an. Versuch es gleich noch einmal.',
  C0AA0206: 'Das Laufwerk läuft noch an. Versuch es gleich noch einmal.',
  C0AA0207: 'Das Laufwerk läuft noch an. Versuch es gleich noch einmal.',
  C0AA0209: 'Diese CD ist schreibgeschützt.',
  C0AA020D: 'Das Laufwerk antwortet nicht. Ist es noch angeschlossen?',
  C0AA0210:
    'Ein anderes Programm benutzt gerade das Laufwerk. Schließ es und versuch es noch einmal.',
  C0AA0404: 'Die Musik passt nicht auf diesen Rohling.',
  C0AA0405: 'Diese CD ist nicht leer.',
  C0AA0406: 'Mit dieser CD kann das Laufwerk nichts anfangen.',
  C0AA0607: 'Dafür braucht es eine leere CD-R oder CD-RW.',
  'no-audio':
    'Ich finde keine Musik-CD. Leg eine ein und versuch es noch einmal.',
  unreadable:
    'Diese CD lässt sich nicht sauber lesen. Mach sie vorsichtig sauber. Ist sie kopiergeschützt, darf und kann Sonora sie nicht kopieren.',
  unstable:
    'Eine Stelle liest sich jedes Mal anders. Mach die CD vorsichtig sauber und versuch es noch einmal.',
  '80070005':
    'Windows lässt die App nicht an das Laufwerk. Schließ andere Brennprogramme und versuch es noch einmal.',
  '80070015': 'Das Laufwerk ist noch nicht bereit.',
};

export function explain({ code }: BurnerProblem): DesktopError {
  return new DesktopError(
    code === 'cancelled' ? 'CANCELLED' : 'BURN_FAILED',
    PROBLEMS[code] ?? BROKEN,
  );
}

interface Done {
  hasPauses: boolean;
  hasText?: boolean;
  toc?: unknown;
}

interface Task {
  onProgress: (step: BurnStep, done: number) => void;
  resolve: (result: Done) => void;
  reject: (error: Error) => void;
}

/** Hält den Helfer am Laufen, solange jemand hinschaut oder etwas brennt. */
export class Burner {
  drives: DriveView[] | null = null;
  private process: BurnerProcess | null = null;
  private task: Task | null = null;
  private isWatched = false;

  constructor(
    private readonly launch: LaunchBurner,
    private readonly onChange: () => void,
  ) {}

  /** Meldet Laufwerke und Rohlinge, sobald sich dort etwas tut. */
  watch(isWatched: boolean): void {
    this.isWatched = isWatched;
    if (isWatched) this.start();
    else this.rest();
  }

  run(
    order: BurnerOrder,
    onProgress: Task['onProgress'] = () => undefined,
  ): Promise<Done> {
    if (this.task) {
      throw new DesktopError('BUSY', 'Das Laufwerk ist gerade beschäftigt.');
    }
    return new Promise((resolve, reject) => {
      this.task = { onProgress, resolve, reject };
      this.start().send(order);
    });
  }

  cancel(): void {
    this.process?.send({ do: 'cancel' });
  }

  close(): void {
    this.isWatched = false;
    this.process?.end();
    this.process = null;
  }

  private start(): BurnerProcess {
    if (this.process) return this.process;
    const started = this.launch(
      (message) => {
        if (this.process === started) this.receive(message);
      },
      () => {
        if (this.process === started) this.stopped();
      },
    );
    this.process = started;
    return started;
  }

  private receive(message: BurnerMessage): void {
    switch (message.type) {
      case 'drives':
        this.drives = message.drives;
        this.onChange();
        return;
      case 'progress':
        this.task?.onProgress(message.step, message.done);
        return;
      case 'done':
        this.settle((task) => {
          task.resolve(message);
        });
        return;
      case 'failed':
        console.error('Brennen:', message.problem);
        this.settle((task) => {
          task.reject(explain(message.problem));
        });
    }
  }

  private settle(finish: (task: Task) => void): void {
    const { task } = this;
    this.task = null;
    if (task) finish(task);
    this.rest();
  }

  /** Schaut niemand zu, muss auch niemand nach dem Laufwerk sehen. */
  private rest(): void {
    if (this.isWatched || this.task || !this.process) return;
    this.process.end();
    this.process = null;
    this.drives = null;
  }

  private stopped(): void {
    this.process = null;
    this.drives = [];
    this.settle((task) => {
      task.reject(new DesktopError('BURN_FAILED', BROKEN));
    });
    this.onChange();
  }
}
