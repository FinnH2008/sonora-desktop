import {
  backup,
  DatabaseSync,
  type SQLInputValue,
  type StatementSync,
} from 'node:sqlite';

/**
 * Ersetzt `better-sqlite3` im Sonora-Kern durch die Datenbank, die Electron
 * schon mitbringt. So braucht die App kein übersetztes Modul, das zu jeder
 * Electron-Fassung neu passen muss. Nachgebaut ist nur, was der Kern benutzt.
 */

type Row = Record<string, unknown>;
type Transaction<A extends unknown[], R> = (...args: A) => R;

export class Statement {
  constructor(private readonly inner: StatementSync) {
    inner.setAllowUnknownNamedParameters(true);
  }

  run(...params: unknown[]) {
    return this.inner.run(...bind(params));
  }

  get(...params: unknown[]): Row | undefined {
    return this.inner.get(...bind(params));
  }

  all(...params: unknown[]): Row[] {
    return this.inner.all(...bind(params));
  }

  iterate(...params: unknown[]) {
    return this.inner.iterate(...bind(params));
  }
}

/** Listen gelten wie einzelne Werte. */
function bind(params: unknown[]): SQLInputValue[] {
  return params.flat() as SQLInputValue[];
}

export default class Database {
  private readonly inner: DatabaseSync;
  private depth = 0;

  constructor(file: string) {
    this.inner = new DatabaseSync(file);
  }

  get open(): boolean {
    return this.inner.isOpen;
  }

  get inTransaction(): boolean {
    return this.inner.isTransaction;
  }

  prepare(sql: string): Statement {
    return new Statement(this.inner.prepare(sql));
  }

  exec(sql: string): this {
    this.inner.exec(sql);
    return this;
  }

  pragma(command: string, options?: { simple?: boolean }): unknown {
    const rows = this.inner.prepare(`PRAGMA ${command}`).all();
    return options?.simple ? Object.values(rows[0] ?? {})[0] : rows;
  }

  /**
   * Kopiert die Datenbank im laufenden Betrieb. `progress` sagt, wie viele
   * Seiten als Nächstes dran sind; wirft es, bricht die Kopie ab.
   */
  async backup(
    target: string,
    options?: {
      progress?: (info: {
        totalPages: number;
        remainingPages: number;
      }) => number;
    },
  ): Promise<{ totalPages: number; remainingPages: number }> {
    const { progress } = options ?? {};
    let totalPages = 0;
    // Hier steht die Schrittweite fest, bevor es losgeht.
    const rate = progress?.({ totalPages: 0, remainingPages: 0 }) ?? 100;
    await backup(this.inner, target, {
      rate,
      progress: (info) => {
        totalPages = info.totalPages;
        progress?.(info);
      },
    });
    return { totalPages, remainingPages: 0 };
  }

  /** Innen verschachtelt wird daraus ein Sicherungspunkt. */
  transaction<A extends unknown[], R>(
    work: Transaction<A, R>,
  ): Transaction<A, R> {
    return (...args) => {
      const point = `t${String(this.depth)}`;
      const nested = this.inner.isTransaction;
      this.inner.exec(nested ? `SAVEPOINT ${point}` : 'BEGIN');
      this.depth += 1;
      try {
        const result = work(...args);
        this.inner.exec(nested ? `RELEASE ${point}` : 'COMMIT');
        return result;
      } catch (error) {
        // Manche Fehler rollen von selbst zurück.
        if (this.inner.isTransaction) {
          this.inner.exec(
            nested ? `ROLLBACK TO ${point}; RELEASE ${point}` : 'ROLLBACK',
          );
        }
        throw error;
      } finally {
        this.depth -= 1;
      }
    };
  }

  close(): this {
    if (this.inner.isOpen) this.inner.close();
    return this;
  }
}
