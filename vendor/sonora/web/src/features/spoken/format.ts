import type { SpokenProgress } from '@sonora/core';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY_MS = 86_400_000;

/** „4 Std. 12 Min.“, für alles, was man nicht auf die Sekunde wissen will. */
export function roughDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 45) return 'unter 1 Min.';
  const minutes = Math.max(1, Math.round(seconds / MINUTE));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${String(rest)} Min.`;
  return rest === 0
    ? `${String(hours)} Std.`
    : `${String(hours)} Std. ${String(rest)} Min.`;
}

/** „1:02:09“ oder „4:07“. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(whole / HOUR);
  const minutes = Math.floor((whole % HOUR) / MINUTE);
  const rest = String(whole % MINUTE).padStart(2, '0');
  return hours > 0
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${rest}`
    : `${String(minutes)}:${rest}`;
}

const startOfDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** „Heute“, „Gestern“, „Dienstag“, „3. Dez.“ oder „3. Dez. 2024“. */
export function friendlyDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const days = Math.round((startOfDay(now) - startOfDay(date)) / DAY_MS);
  if (days === 0) return 'Heute';
  if (days === 1) return 'Gestern';
  if (days > 1 && days < 7) {
    return new Intl.DateTimeFormat('de', { weekday: 'long' }).format(date);
  }
  return new Intl.DateTimeFormat('de', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date);
}

/** Anteil des Gehörten, 0 bis 1. */
export function heardShare(
  progress: SpokenProgress | null,
  durationSec: number | null,
): number {
  if (!progress) return 0;
  if (progress.isFinished) return 1;
  if (!durationSec) return 0;
  return Math.min(1, Math.max(0, progress.positionSec / durationSec));
}

/** „noch 42 Min.“, „Zu Ende gehört“ oder die ganze Länge. */
export function remainingLabel(
  progress: SpokenProgress | null,
  durationSec: number | null,
): string {
  if (progress?.isFinished) return 'Zu Ende gehört';
  if (!durationSec) return '';
  return progress && progress.positionSec > 0
    ? `noch ${roughDuration(Math.max(1, durationSec - progress.positionSec))}`
    : roughDuration(durationSec);
}

export const rateLabel = (rate: number): string =>
  `${rate.toLocaleString('de', { maximumFractionDigits: 2 })}×`;

export const plural = (count: number, one: string, many: string): string =>
  `${count.toLocaleString('de')} ${count === 1 ? one : many}`;
