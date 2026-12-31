import { describe, expect, it } from 'vitest';
import {
  type BurnerState,
  type Disc,
  type DiscInDrive,
  type DiscTrack,
  discCapacity,
  USUAL_SECTORS,
} from '../src/shared/disc.js';
import {
  DATA_END,
  DATA_START,
  layOutRings,
  radiusAt,
  ringAt,
  shareAt,
} from '../src/shell/cds/disc-geometry.js';
import {
  casePose,
  clampPlace,
  findDiscs,
  visibleBeside,
} from '../src/shell/cds/shelf-model.js';
import {
  layOutMosaic,
  layOutTracks,
  titleSize,
} from '../src/shell/cds/sleeve-model.js';
import {
  describeBurns,
  describeDisc,
  describeDrive,
  describeFill,
  estimateRest,
  pickDrive,
} from '../src/shell/cds/words.js';

function track(index: number, minutes = 4): DiscTrack {
  return {
    id: `t${String(index)}`,
    title: `Titel ${String(index)}`,
    artist: 'Die Übung',
    album: 'Erstes Album',
    durationMs: minutes * 60_000,
    mp3Bytes: minutes * 1_920_000,
    cover: null,
  };
}

function disc(id: string, change: Partial<Disc> = {}): Disc {
  return {
    id,
    title: `CD ${id}`,
    subtitle: '',
    format: 'audio',
    style: 'mosaic',
    isLevelled: true,
    tracks: [track(1), track(2)],
    home: 'lokal',
    createdAt: '2026-12-01T10:00:00.000Z',
    burns: [],
    ...change,
  };
}

describe('Die Ringe auf der Scheibe', () => {
  it('füllt die Fläche von innen nach außen', () => {
    expect(radiusAt(0)).toBe(DATA_START);
    expect(radiusAt(1)).toBeCloseTo(DATA_END);
    expect(shareAt(radiusAt(0.37))).toBeCloseTo(0.37);
    // Gleich lange Titel werden außen schmaler, weil dort mehr Platz ist.
    const rings = layOutRings(
      [track(1), track(2), track(3)],
      'audio',
      discCapacity('audio', USUAL_SECTORS),
      () => '#ff0000',
    );
    const widths = rings.map(({ from, to }) => to - from);
    expect(widths[0]).toBeGreaterThan(widths[1] ?? 0);
    expect(widths[1]).toBeGreaterThan(widths[2] ?? 0);
    expect(ringAt(rings, DATA_START + 0.1)).toBe(0);
    expect(ringAt(rings, DATA_END - 0.1)).toBe(-1);
  });
});

describe('Das CD-Regal', () => {
  it('zieht nur die ausgewählte Hülle heraus', () => {
    expect(casePose(0)).toMatchObject({ x: 0 });
    expect(casePose(0).turn).toBeLessThan(20);
    expect(casePose(3).turn).toBe(90);
    expect(casePose(-3).x).toBeCloseTo(-casePose(3).x);
    // Rücken stehen dicht an dicht, aber nie ineinander.
    expect(casePose(3).x - casePose(2).x).toBeGreaterThan(10.4);
  });

  it('bleibt in den Grenzen und zeichnet nur, was man sieht', () => {
    expect(clampPlace(-4, 10)).toBe(0);
    expect(clampPlace(40, 10)).toBe(9);
    expect(visibleBeside(1400, 3)).toBeLessThan(30);
    expect(visibleBeside(100, 3)).toBe(8);
  });

  it('sucht auch in den Titeln', () => {
    const discs = [
      disc('1', { title: 'Roadtrip' }),
      disc('2', { tracks: [{ ...track(1), title: 'Über den Wolken' }] }),
    ];
    expect(findDiscs(discs, 'road').map(({ id }) => id)).toEqual(['1']);
    expect(findDiscs(discs, 'WOLKEN über').map(({ id }) => id)).toEqual(['2']);
    expect(findDiscs(discs, '  ')).toHaveLength(2);
  });
});

describe('Die Hülle', () => {
  it('füllt das Mosaik lückenlos', () => {
    for (let count = 1; count <= 40; count += 1) {
      const { tiles, grid } = layOutMosaic(count);
      const area = tiles.reduce((sum, { span }) => sum + span * span, 0);
      expect(area).toBe(grid * grid);
    }
  });

  it('bricht kein Wort um und lässt die Liste nie überlaufen', () => {
    expect(titleSize('Sommer am See', 40, 104)).toBeLessThan(27);
    expect(titleSize('Donaudampfschifffahrt', 40, 104)).toBeLessThan(10);
    expect(layOutTracks(12).columns).toBe(1);
    expect(layOutTracks(40).columns).toBeGreaterThan(1);
    expect(layOutTracks(400).shown).toBeLessThan(400);
  });
});

describe('Die Worte am Brenntisch', () => {
  const burner = (kinds: DiscInDrive[] | null): BurnerState => ({
    isSupported: true,
    drives:
      kinds?.map((kind, index) => ({
        id: String(index),
        name: 'Brenner',
        letter: 'E:',
        disc: kind,
        sectors: kind === 'blank' ? USUAL_SECTORS : 0,
      })) ?? null,
    job: null,
    shelf: { count: 0, revision: 0 },
  });

  it('nimmt das Laufwerk mit dem Rohling', () => {
    expect(pickDrive(burner(['empty', 'blank']))?.id).toBe('1');
    expect(pickDrive(burner([]))).toBeNull();
    expect(describeDrive(burner(null), null).title).toMatch(/gesucht/);
    expect(describeDrive(burner([]), null).hint).toMatch(/USB/);
  });

  it('sagt, wie voll die CD wird', () => {
    const capacity = discCapacity('audio', USUAL_SECTORS);
    const { used, free, share } = describeFill(
      [track(1, 50)],
      'audio',
      capacity,
    );
    expect(used).toBe('50 von 80 Minuten');
    expect(free).toMatch(/^noch \d\d Minuten frei$/);
    expect(share).toBeGreaterThan(0.6);
    expect(describeFill([track(1, 78.5)], 'audio', capacity).free).toBe(
      'noch 1 Minute frei',
    );
  });

  it('zählt, wie oft gebrannt wurde', () => {
    const day = '2026-12-20T10:00:00.000Z';
    expect(describeBurns(disc('1'))).toBe('Noch nicht gebrannt');
    expect(describeBurns(disc('1', { burns: [day] }))).toBe(
      'Gebrannt am 20. Dezember 2026',
    );
    expect(describeBurns(disc('1', { burns: [day, day, day] }))).toMatch(
      /^3 Mal/,
    );
    expect(describeDisc(disc('1'))).toBe('2 Titel, 8 Minuten, Audio-CD');
  });

  it('schätzt die Restzeit erst, wenn sie stimmt', () => {
    expect(estimateRest(0, 0.01, 60_000)).toBeNull();
    expect(estimateRest(0, 0.5, 120_000)).toBe('noch etwa 2 Minuten');
    // Wer später dazukommt, bekommt dieselbe Antwort.
    expect(estimateRest(0.4, 0.5, 24_000)).toBe('noch etwa 2 Minuten');
    expect(estimateRest(0, 0.98, 100_000)).toBe('gleich fertig');
  });
});
