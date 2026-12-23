import { describe, expect, it } from 'vitest';
import { type CollectionView, SILENCE } from '../src/shared/state.js';
import { panSteps, sleevePose } from '../src/shell/crate-model.js';
import { shelfEnds, wheelShift } from '../src/shell/useShelf.js';
import { armAngle, playerProgress } from '../src/shell/player-time.js';
import {
  collectionHash,
  describeCollection,
  formatBytes,
  overallProgress,
} from '../src/shell/format.js';

const view = (patch: Partial<CollectionView> = {}): CollectionView => ({
  kind: 'album',
  id: 'a/1',
  title: 'Album',
  subtitle: 'Wer',
  coverId: null,
  albumId: 'a/1',
  total: 4,
  done: 4,
  failed: 0,
  progress: 1,
  bytes: 12_400_000,
  ...patch,
});
const online = {
  connection: 'online' as const,
  transfer: { waiting: 0, paused: false, problem: null },
};

describe('Koffer', () => {
  it('beschreibt den Stand in einem Satz', () => {
    expect(describeCollection(view(), online)).toBe('4 Titel, 12 MB');
    expect(describeCollection(view({ done: 1 }), online)).toBe(
      '1 von 4 Titel, wird geladen',
    );
    expect(
      describeCollection(view({ done: 1 }), { ...online, connection: 'lost' }),
    ).toContain('weiter geht es mit Verbindung');
    expect(describeCollection(view({ done: 3, failed: 1 }), online)).toContain(
      '1 Titel fehlt',
    );
  });

  it('zählt nur, was gerade lädt', () => {
    expect(overallProgress([view()])).toBeNull();
    expect(
      overallProgress([view(), view({ done: 1, progress: 0.5 })]),
    ).toBeCloseTo(0.5);
  });

  it('findet die Seite in der Oberfläche', () => {
    expect(collectionHash(view())).toBe('#/albums/a%2F1');
    expect(collectionHash(view({ kind: 'playlist', id: 'p1' }))).toBe(
      '#/playlists/p1',
    );
  });

  it('schreibt Größen deutsch', () => {
    expect(formatBytes(1_450_000_000)).toBe('1,5 GB');
  });

  it('lässt Hüllen ohne Sprung blättern', () => {
    for (const edge of [0, 1]) {
      const before = sleevePose(edge - 0.001, 300);
      const after = sleevePose(edge + 0.001, 300);
      expect(Math.abs(before.y - after.y)).toBeLessThan(2);
      expect(Math.abs(before.z - after.z)).toBeLessThan(2);
      expect(Math.abs(before.rotateX - after.rotateX)).toBeLessThan(2);
    }
    expect(sleevePose(5, 300).z).toBeLessThan(sleevePose(2, 300).z);
    expect(sleevePose(-1, 300).opacity).toBeCloseTo(0);
  });
});

it('blättert im Koffer mit, während man zieht', () => {
  expect(panSteps({ x: 3, y: -20 })).toBe(0);
  expect(panSteps({ x: 10, y: -120 })).toBe(2);
  expect(panSteps({ x: 60, y: 5 })).toBe(-1);
});

describe('Zeit des Titels', () => {
  const song = {
    ...SILENCE,
    title: 'Lied',
    playing: true,
    position: 50,
    duration: 200,
    at: 1000,
  };

  it('läuft zwischen zwei Meldungen weiter', () => {
    expect(playerProgress(song, 1000)).toBe(0.25);
    expect(playerProgress(song, 51_000)).toBe(0.5);
    expect(playerProgress(song, 9_999_999)).toBe(1);
    expect(playerProgress({ ...song, playing: false }, 51_000)).toBe(0.25);
    expect(playerProgress({ ...song, duration: null }, 1000)).toBeNull();
  });

  it('führt den Tonarm von außen nach innen', () => {
    expect(armAngle(SILENCE, 0)).toBeLessThan(0);
    expect(armAngle(song, 1000)).toBeLessThan(armAngle(song, 100_000));
  });
});

describe('Lautsprecher-Regal', () => {
  const turn = { deltaX: 0, deltaY: 0, deltaMode: 0 };

  it('macht aus dem Mausrad eine Bewegung zur Seite', () => {
    expect(wheelShift({ ...turn, deltaY: 100 })).toBe(100);
    expect(wheelShift({ ...turn, deltaX: -40, deltaY: 3 })).toBe(-40);
    expect(wheelShift({ ...turn, deltaY: 3, deltaMode: 1 })).toBe(102);
  });

  it('weiß, auf welcher Seite noch Lautsprecher stehen', () => {
    const row = { scrollLeft: 0, scrollWidth: 1800, clientWidth: 1000 };
    expect(shelfEnds(row)).toEqual({ left: false, right: true });
    expect(shelfEnds({ ...row, scrollLeft: 400 })).toEqual({
      left: true,
      right: true,
    });
    expect(shelfEnds({ ...row, scrollLeft: 800 }).right).toBe(false);
    expect(shelfEnds({ ...row, scrollWidth: 1000 })).toEqual({
      left: false,
      right: false,
    });
  });
});
