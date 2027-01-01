import { describe, expect, it } from 'vitest';
import { readServerJob } from '../src/shell/server-job.js';

describe('Auftrag des Servers in der Titelleiste', () => {
  it('zeigt das Einlesen ohne Prozentzahl', () => {
    expect(readServerJob({ scanRunning: true })).toEqual({
      label: 'Liest Musik ein',
      share: null,
    });
  });

  it('rechnet den Anteil eines Auftrags aus', () => {
    expect(
      readServerJob({
        scanRunning: false,
        progress: { kind: 'covers', done: 5, total: 20 },
      }),
    ).toEqual({ label: 'Sucht Cover', share: 0.25 });
  });

  it('bleibt still, wenn nichts läuft oder die Antwort nicht passt', () => {
    expect(readServerJob({ scanRunning: false, progress: null })).toBeNull();
    expect(readServerJob('kaputt')).toBeNull();
    expect(readServerJob(null)).toBeNull();
  });
});
