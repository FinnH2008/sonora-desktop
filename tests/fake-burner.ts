import fs from 'node:fs';
import type {
  BurnerMessage,
  BurnerOrder,
  LaunchBurner,
} from '../src/main/burning/burner.js';
import type { DiscInDrive } from '../src/shared/disc.js';

/** Ein Laufwerk im Speicher. Was gebrannt wird, bleibt zum Nachsehen da. */
export class FakeBurner {
  disc: DiscInDrive = 'blank';
  sectors = 359_849;
  isRunning = false;
  /** Antwortet mit diesem Fehler statt zu brennen. */
  failure: string | null = null;
  /** Hält das Brennen an, bis `finish` gerufen wird. */
  isSlow = false;
  readonly orders: BurnerOrder[] = [];
  readonly sounds: Buffer[] = [];
  readonly folders: Record<string, Buffer>[] = [];
  readonly texts: Buffer[] = [];
  private tell: (message: BurnerMessage) => void = () => undefined;

  readonly launch: LaunchBurner = (onMessage, onExit) => {
    this.isRunning = true;
    this.tell = onMessage;
    queueMicrotask(() => {
      this.report();
    });
    return {
      send: (order) => {
        this.orders.push(order);
        setImmediate(() => {
          this.carry(order);
        });
      },
      end: () => {
        this.isRunning = false;
        onExit();
      },
    };
  };

  insert(disc: DiscInDrive): void {
    this.disc = disc;
    this.report();
  }

  finish(): void {
    this.isSlow = false;
    this.tell({ type: 'progress', step: 'finish', done: 1 });
    this.disc = 'used';
    this.tell({ type: 'done', hasPauses: false });
    this.report();
  }

  private report(): void {
    this.tell({
      type: 'drives',
      drives: [
        {
          id: 'd1',
          name: 'Probebrenner',
          letter: 'E:',
          disc: this.disc,
          sectors: this.disc === 'blank' ? this.sectors : 0,
        },
      ],
    });
  }

  private carry(order: BurnerOrder): void {
    if (order.do === 'cancel' || this.failure) {
      this.tell({
        type: 'failed',
        problem: { code: this.failure ?? 'cancelled', message: '' },
      });
      return;
    }
    if (order.do !== 'sound' && order.do !== 'files') {
      this.disc = order.do === 'eject' ? 'empty' : 'blank';
      this.tell({ type: 'done', hasPauses: false });
      this.report();
      return;
    }
    if (order.do === 'sound') {
      this.sounds.push(fs.readFileSync(order.pcm));
      this.texts.push(fs.readFileSync(order.text));
    } else {
      this.folders.push(
        Object.fromEntries(
          fs
            .readdirSync(order.folder)
            .sort()
            .map((name) => [name, fs.readFileSync(`${order.folder}/${name}`)]),
        ),
      );
    }
    this.tell({ type: 'progress', step: 'prepare', done: 0 });
    this.tell({ type: 'progress', step: 'write', done: 0.5 });
    if (!this.isSlow) this.finish();
  }
}
