import { describe, expect, it } from 'vitest';
import type { AiState } from '../src/shared/ai.js';
import { findAiModel } from '../src/shared/ai.js';
import { rimLightFor } from '../src/shell/ai/tubes.js';
import { describeRest, readoutFor } from '../src/shell/ai/words.js';

const GB = 2 ** 30;
const state = (change: Partial<AiState> = {}): AiState => ({
  place: 'here',
  model: 'gemma-e2b',
  memoryBytes: 16 * GB,
  installed: [],
  begun: {},
  download: null,
  mind: 'asleep',
  problem: null,
  ...change,
});
const recommended = findAiModel('gemma-e2b');

describe('Was unter den Röhren steht', () => {
  it('lädt, was es noch nicht gibt', () => {
    expect(readoutFor(state(), recommended)).toMatchObject({
      title: 'Empfohlen',
      facts: ['Gemma 4 E2B', '2,8 GB', 'Passt gut zu diesem PC'],
      action: 'load',
      canRemove: false,
    });
  });

  it('bietet nichts an, wofür der Speicher fehlt', () => {
    const readout = readoutFor(
      state({ memoryBytes: 8 * GB, begun: { 'gemma-12b': 0.4 } }),
      findAiModel('gemma-12b'),
    );
    expect(readout.action).toBe('none');
    expect(readout.facts).toContain('Dafür hat dieser PC zu wenig Speicher');
  });

  it('zählt beim Laden mit und macht nach einer Pause weiter', () => {
    const loading = readoutFor(
      state({
        download: {
          model: 'gemma-e2b',
          loaded: 1_000_000_000,
          total: 2_800_000_000,
          bytesPerSecond: 10_000_000,
        },
      }),
      recommended,
    );
    expect(loading).toMatchObject({ action: 'pause', percent: 35 });
    expect(loading.facts).toEqual([
      'Gemma 4 E2B',
      '1,0 GB von 2,8 GB',
      'noch etwa 3 Minuten',
    ]);
    expect(
      readoutFor(state({ begun: { 'gemma-e2b': 0.357 } }), recommended),
    ).toMatchObject({
      action: 'resume',
      canRemove: true,
      facts: ['Gemma 4 E2B', '35 % sind schon da'],
    });
  });

  it('sagt, was die KI gerade tut, aber nur, wenn sie hier denkt', () => {
    const installed = { installed: ['gemma-e2b' as const] };
    expect(
      readoutFor(state({ ...installed, mind: 'thinking' }), recommended),
    ).toMatchObject({
      title: 'Antwort wird berechnet',
      action: 'none',
      canRemove: true,
    });
    expect(
      readoutFor(state({ ...installed, place: 'server' }), recommended),
    ).toMatchObject({ title: 'Empfohlen', action: 'use' });
  });

  it('schätzt die Zeit in ganzen Worten', () => {
    expect(describeRest(5e9, 0)).toBe('gleich geht es los');
    expect(describeRest(1e6, 1e6)).toBe('gleich fertig');
    expect(describeRest(7e7, 1e6)).toBe('noch etwa eine Minute');
    expect(describeRest(7e9, 5e5)).toBe('noch etwa 4 Stunden');
  });
});

describe('Licht auf den Nachbarröhren', () => {
  it('kommt von der richtigen Seite und wird mit dem Abstand schwächer', () => {
    const near = rimLightFor(2, 1, 1);
    const far = rimLightFor(3, 1, 1);
    expect(near?.side).toBe('left');
    expect(rimLightFor(0, 1, 1)?.side).toBe('right');
    expect(far?.strength).toBeLessThan((near?.strength ?? 0) / 2);
  });

  it('fehlt, wenn nichts glüht', () => {
    expect(rimLightFor(1, 1, 1)).toBeNull();
    expect(rimLightFor(1, -1, 1)).toBeNull();
    expect(rimLightFor(1, 2, 0)).toBeNull();
  });
});
