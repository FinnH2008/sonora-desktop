import type { Backup, BackupReason, BackupsResponse } from '@sonora/core';
import { dayLabel } from './admin-model.js';

/** Farbe des Kassettenetiketts: Woher ein Stand kommt, sieht man im Regal. */
const REASONS: Readonly<
  Record<BackupReason, { label: string; color: string }>
> = {
  nightly: { label: 'Aus der Nacht', color: '#e9e4d8' },
  manual: { label: 'Von dir', color: '#ffcf5c' },
  update: { label: 'Vor einem Update', color: '#ff8a5c' },
  restore: { label: 'Vor dem Zurückspielen', color: '#8fc7e8' },
  upload: { label: 'Hochgeladen', color: '#9fd8a8' },
};

export const reasonOf = (reason: BackupReason) => REASONS[reason];

const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  });

/** „Gestern, 04:00“ */
export function backupTime(iso: string, now: Date): string {
  return `${dayLabel(iso, now)}, ${clock(iso)}`;
}

export function formatSize(bytes: number): string {
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 999.5 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = value < 10 && unit > 0 ? 1 : 0;
  return `${value.toLocaleString('de-DE', { maximumFractionDigits: digits })} ${units[unit] ?? ''}`;
}

/** Mitten im Satz: „gestern, 04:00“ */
export function backupTimeInText(iso: string, now: Date): string {
  return backupTime(iso, now).replace(/^(Heute|Gestern)/, (day) =>
    day.toLowerCase(),
  );
}

/** Der Zeitraum, der nach dem Zurückspielen fehlt. */
export function missingSpan(iso: string, now: Date): string {
  const hours = Math.round((now.getTime() - Date.parse(iso)) / 3_600_000);
  if (hours <= 1) return 'in der letzten Stunde';
  if (hours < 36) return `in den letzten ${String(hours)} Stunden`;
  return `in den letzten ${String(Math.round(hours / 24))} Tagen`;
}

export interface DeckState {
  headline: string;
  detail: string;
}

/** Was auf dem Deck steht, solange nichts läuft. */
export function describeDeck(
  data: Pick<BackupsResponse, 'backups' | 'keepNights' | 'lastError'>,
  now: Date,
  isStandalone = false,
): DeckState {
  const [latest] = data.backups;
  // Ein Computer ist nachts meist aus, dann holt er es beim Öffnen nach.
  const nightly =
    data.keepNights === 0
      ? 'Nachts passiert nichts, weil BACKUP_KEEP auf 0 steht.'
      : `${isStandalone ? 'Jeden Tag' : 'Jede Nacht um vier'} kommt eine neue dazu, ${
          data.keepNights === 1
            ? 'die letzte bleibt'
            : `die letzten ${String(data.keepNights)} bleiben`
        }.`;
  if (data.lastError) {
    return { headline: 'Die letzte Sicherung fehlt', detail: data.lastError };
  }
  if (!latest) {
    return { headline: 'Noch nichts gesichert', detail: nightly };
  }
  const time = backupTimeInText(latest.createdAt, now).replace(
    /, (?=\d{2}:)/,
    ' um ',
  );
  return {
    headline: `Gesichert ${/^[hg]/.test(time) ? time : `am ${time}`}`,
    detail: nightly,
  };
}

/** Kurzzeile unter dem Namen einer Kassette. */
export function backupFacts(backup: Backup): string {
  return [
    formatSize(backup.sizeBytes),
    backup.version ? `Sonora ${backup.version}` : null,
  ]
    .filter(Boolean)
    .join(', ');
}
