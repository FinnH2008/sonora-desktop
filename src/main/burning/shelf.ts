import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type Disc, type DiscPlan, isSameMusic } from '../../shared/disc.js';

/** Unter dieser Adresse liefert die App die Bilder im Regal aus. */
export const SHELF_COVERS = '/__desktop/cds/cover/';

/**
 * Das Regal mit allen CDs. Titel und Bilder liegen hier selbst, damit eine CD
 * auch dann noch aussieht wie sie, wenn ihre Musik umgezogen ist.
 */
export class DiscShelf {
  revision = 0;
  private discs: Disc[] = [];
  private readonly file: string;
  private readonly coverDirectory: string;

  constructor(directory: string) {
    this.file = path.join(directory, 'regal.json');
    this.coverDirectory = path.join(directory, 'cover');
    fs.mkdirSync(this.coverDirectory, { recursive: true });
    if (!fs.existsSync(this.file)) return;
    try {
      this.discs = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Disc[];
    } catch {
      // Beschädigt: Das Regal beginnt leer, die Datei bleibt zum Retten da.
      fs.renameSync(this.file, `${this.file}.kaputt`);
    }
  }

  get count(): number {
    return this.discs.length;
  }

  /** Die jüngste zuerst. */
  list(): Disc[] {
    return this.discs;
  }

  find(id: string | null): Disc | undefined {
    return this.discs.find((disc) => disc.id === id);
  }

  /**
   * Stellt eine CD ins Regal. Was einmal gebrannt ist, bleibt, wie es ist: Mit
   * anderer Musik wird daraus eine neue CD.
   */
  put(plan: DiscPlan, home: string): Disc {
    const before = this.find(plan.id);
    const isSame =
      before && (before.burns.length === 0 || isSameMusic(before, plan));
    const disc: Disc = isSame
      ? { ...before, ...plan, id: before.id, home }
      : {
          ...plan,
          id: randomUUID(),
          home,
          createdAt: new Date().toISOString(),
          burns: [],
        };
    this.save(
      isSame
        ? this.discs.map((entry) => (entry === before ? disc : entry))
        : [disc, ...this.discs],
    );
    return disc;
  }

  markBurnt(id: string): void {
    this.save(
      this.discs.map((disc) =>
        disc.id === id
          ? { ...disc, burns: [...disc.burns, new Date().toISOString()] }
          : disc,
      ),
    );
  }

  remove(id: string): void {
    this.save(this.discs.filter((disc) => disc.id !== id));
    const used = new Set(
      this.discs.flatMap(({ tracks }) => tracks.map(({ cover }) => cover)),
    );
    for (const name of fs.readdirSync(this.coverDirectory)) {
      if (used.has(`${SHELF_COVERS}${name}`)) continue;
      fs.rmSync(path.join(this.coverDirectory, name), { force: true });
    }
  }

  coverFile(name: string): string | null {
    return /^[0-9a-f]+\.(?:jpg|png|webp)$/.test(name)
      ? path.join(this.coverDirectory, name)
      : null;
  }

  private save(discs: Disc[]): void {
    this.discs = discs;
    this.revision += 1;
    const temporary = `${this.file}.neu`;
    fs.writeFileSync(temporary, JSON.stringify(discs));
    fs.renameSync(temporary, this.file);
  }
}
