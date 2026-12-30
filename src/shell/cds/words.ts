import {
  type BurnerState,
  type Disc,
  type DiscFormat,
  type DiscPlan,
  type DiscTrack,
  type DriveView,
  SECTORS_PER_SECOND,
  trackSize,
} from '../../shared/disc.js';
import { formatTracks } from '../format.js';

const DAY = new Intl.DateTimeFormat('de', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const SHORT_DAY = new Intl.DateTimeFormat('de', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

export function isBurntBefore(disc: Disc): boolean {
  return disc.burns.length > 0;
}

export function shortDay(iso: string | undefined): string | null {
  return iso ? SHORT_DAY.format(new Date(iso)) : null;
}

export function describeMinutes(tracks: readonly DiscTrack[]): string {
  const minutes = Math.round(
    tracks.reduce((sum, { durationMs }) => sum + durationMs, 0) / 60_000,
  );
  return minutes === 1 ? '1 Minute' : `${String(minutes)} Minuten`;
}

export function describeDisc(plan: DiscPlan): string {
  return `${formatTracks(plan.tracks.length)}, ${describeMinutes(plan.tracks)}, ${plan.format === 'mp3' ? 'MP3-CD' : 'Audio-CD'}`;
}

/** Wann und wie oft eine CD gebrannt wurde, in einem Satz. */
export function describeBurns({ burns }: Disc): string {
  const last = burns.at(-1);
  if (!last) return 'Noch nicht gebrannt';
  const day = DAY.format(new Date(last));
  if (burns.length === 1) return `Gebrannt am ${day}`;
  return burns.length === 2
    ? `Zweimal gebrannt, zuletzt am ${day}`
    : `${String(burns.length)} Mal gebrannt, zuletzt am ${day}`;
}

/** Wie voll eine CD wird, in Worten und als Anteil. */
export function describeFill(
  tracks: readonly DiscTrack[],
  format: DiscFormat,
  capacity: number,
): { share: number; used: string; free: string } {
  const size = tracks.reduce((sum, track) => sum + trackSize(track, format), 0);
  const unit = format === 'mp3' ? 1_000_000 : SECTORS_PER_SECOND * 60;
  const name = format === 'mp3' ? 'MB' : 'Minuten';
  const free = Math.max(0, Math.floor((capacity - size) / unit));
  return {
    share: size / capacity,
    used: `${String(Math.ceil(size / unit))} von ${String(Math.round(capacity / unit))} ${name}`,
    free:
      free === 0
        ? 'randvoll'
        : `noch ${String(free)} ${free === 1 && format === 'audio' ? 'Minute' : name} frei`,
  };
}

/** Das Laufwerk, um das es gerade geht: am liebsten eins mit Rohling. */
export function pickDrive(burner: BurnerState): DriveView | null {
  const drives = burner.drives ?? [];
  const wishes = ['blank', 'rewritable', 'busy', 'used', 'other', 'empty'];
  return (
    [...drives].sort(
      (a, b) => wishes.indexOf(a.disc) - wishes.indexOf(b.disc),
    )[0] ?? null
  );
}

export interface DriveWords {
  title: string;
  hint: string;
}

/** Was der Brenner zu Titelnamen auf Audio-CDs sagt. */
function describeNames(names: boolean | null | undefined): string {
  if (names === true) return ', Titelnamen gehen';
  if (names === false) return ', leider ohne Titelnamen';
  return '';
}

export function describeDrive(
  burner: BurnerState,
  drive: DriveView | null,
): DriveWords {
  if (!burner.isSupported) {
    return {
      title: 'Brennen geht nur unter Windows',
      hint: 'Hüllen drucken und CDs planen kannst du trotzdem.',
    };
  }
  if (burner.drives === null) {
    return { title: 'Ich suche deinen Brenner', hint: 'Einen Moment.' };
  }
  if (!drive) {
    return {
      title: 'Kein CD-Brenner gefunden',
      hint: 'Ein Brenner am USB-Anschluss reicht völlig.',
    };
  }
  switch (drive.disc) {
    case 'blank':
      return {
        title: 'Rohling liegt bereit',
        hint: `Platz für ${String(Math.floor(drive.sectors / SECTORS_PER_SECOND / 60))} Minuten${describeNames(drive.names)}`,
      };
    case 'rewritable':
      return {
        title: 'CD-RW ist nicht leer',
        hint: 'Ich leere sie vorher.',
      };
    case 'used':
      return {
        title: 'CD ist schon voll',
        hint: 'Leg einen Rohling ein.',
      };
    case 'other':
      return {
        title: 'Das ist keine CD',
        hint: 'Leg eine CD-R oder CD-RW ein.',
      };
    case 'busy':
      return { title: 'Laufwerk liest die CD', hint: drive.name };
    case 'empty':
      return { title: 'Leg einen Rohling ein', hint: drive.name };
  }
}

/** Restzeit aus dem bisherigen Tempo; anfangs lieber gar keine. */
export function estimateRest(
  from: number,
  progress: number,
  elapsedMs: number,
): string | null {
  const done = progress - from;
  if (done < 0.03 || elapsedMs < 8000) return null;
  const minutes = ((elapsedMs / done) * (1 - progress)) / 60_000;
  if (minutes < 0.6) return 'gleich fertig';
  const rounded = Math.round(minutes);
  return rounded <= 1
    ? 'noch etwa eine Minute'
    : `noch etwa ${String(rounded)} Minuten`;
}

/** Merkt sich, ob nach dem Brennen geprüft werden soll. */
export const VERIFY_KEY = 'sonora.cd.verify';
