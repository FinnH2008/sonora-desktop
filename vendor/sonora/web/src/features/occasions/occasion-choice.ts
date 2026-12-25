import type { OccasionId } from '@sonora/core';
import { useState } from 'react';

const STORAGE_KEY = 'sonora_occasion_mixes';

export interface OccasionChoice {
  /** Die wievielte Mischung des Tages. */
  mix: number;
  onlyMatches: boolean;
}

function dayKey(date: Date): string {
  return `${String(date.getFullYear())}-${String(date.getMonth() + 1)}-${String(date.getDate())}`;
}

function readAll(): Record<string, unknown> {
  try {
    const raw: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? '{}',
    );
    return typeof raw === 'object' && raw !== null ? { ...raw } : {};
  } catch {
    return {};
  }
}

/** Die Auswahl bleibt, die Zählung der Mischungen beginnt jeden Tag neu. */
export function readOccasionChoice(id: OccasionId, now: Date): OccasionChoice {
  const saved = readAll()[id];
  if (typeof saved !== 'object' || saved === null) {
    return { mix: 0, onlyMatches: false };
  }
  const { mix, day, onlyMatches } = saved as Record<string, unknown>;
  return {
    mix:
      day === dayKey(now) &&
      typeof mix === 'number' &&
      Number.isInteger(mix) &&
      mix >= 0 &&
      mix <= 9999
        ? mix
        : 0,
    onlyMatches: onlyMatches === true,
  };
}

export function writeOccasionChoice(
  id: OccasionId,
  choice: OccasionChoice,
  now: Date,
): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...readAll(), [id]: { ...choice, day: dayKey(now) } }),
    );
  } catch {
    // Ohne Speicher gilt die Auswahl, solange die Seite offen ist.
  }
}

export function useOccasionChoice(
  id: OccasionId,
): [OccasionChoice, (next: Partial<OccasionChoice>) => void] {
  const [choice, setChoice] = useState(() =>
    readOccasionChoice(id, new Date()),
  );
  return [
    choice,
    (next) => {
      const merged = { ...choice, ...next };
      writeOccasionChoice(id, merged, new Date());
      setChoice(merged);
    },
  ];
}
