import {
  type AiFit,
  type AiModel,
  type AiState,
  fitOf,
} from '../../shared/ai.js';

export function formatGigabytes(bytes: number): string {
  return `${(bytes / 1e9).toFixed(1).replace('.', ',')} GB`;
}

/** „noch etwa 6 Minuten“; anfangs weiß das noch niemand. */
export function describeRest(bytes: number, bytesPerSecond: number): string {
  if (bytesPerSecond < 1000) return 'gleich geht es los';
  const minutes = bytes / bytesPerSecond / 60;
  if (minutes < 1) return 'gleich fertig';
  if (minutes < 90) {
    const rounded = Math.round(minutes);
    return `noch etwa ${rounded === 1 ? 'eine Minute' : `${String(rounded)} Minuten`}`;
  }
  return `noch etwa ${String(Math.round(minutes / 60))} Stunden`;
}

const FIT: Record<AiFit, string> = {
  good: 'Passt gut zu diesem PC',
  tight: 'Geht, der Speicher wird aber knapp',
  no: 'Dafür hat dieser PC zu wenig Speicher',
};

export type TubeAction = 'load' | 'resume' | 'pause' | 'use' | 'none';

/** Was unter den Röhren steht. */
export interface Readout {
  title: string;
  text: string;
  facts: string[];
  action: TubeAction;
  canRemove: boolean;
  percent: number | null;
}

export function readoutFor(ai: AiState, model: AiModel): Readout {
  const { id, level, name, bytes } = model;
  const size = formatGigabytes(bytes);
  const fit = fitOf(model, ai.memoryBytes);
  const base: Readout = {
    title: level,
    text: model.text,
    facts: [name, size, FIT[fit]],
    action: fit === 'no' ? 'none' : 'load',
    canRemove: false,
    percent: null,
  };
  const { download } = ai;
  if (download?.model === id) {
    const { loaded, total, bytesPerSecond } = download;
    return {
      ...base,
      text: 'Das läuft im Hintergrund weiter. Nach einem Verbindungsabbruch wird später an derselben Stelle fortgesetzt.',
      facts: [
        name,
        `${formatGigabytes(loaded)} von ${formatGigabytes(total)}`,
        describeRest(total - loaded, bytesPerSecond),
      ],
      action: 'pause',
      percent: Math.floor((loaded / Math.max(1, total)) * 100),
    };
  }
  if (ai.installed.includes(id)) {
    const isInUse = ai.place === 'here' && ai.model === id;
    return {
      ...base,
      title: isInUse ? describeMind(ai) : level,
      facts: [name, size, isInUse ? 'Läuft nur auf diesem PC' : FIT[fit]],
      action: isInUse ? 'none' : 'use',
      canRemove: true,
    };
  }
  const begun = ai.begun[id];
  if (begun !== undefined && fit !== 'no') {
    return {
      ...base,
      facts: [name, `${String(Math.floor(begun * 100))} % sind schon da`],
      action: 'resume',
      canRemove: true,
    };
  }
  return base;
}

function describeMind({ mind }: AiState): string {
  switch (mind) {
    case 'waking':
      return 'Wird geladen';
    case 'awake':
      return 'Hellwach';
    case 'thinking':
      return 'Antwort wird berechnet';
    case 'asleep':
      return 'Bereit';
  }
}
