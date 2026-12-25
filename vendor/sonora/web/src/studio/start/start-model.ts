/** Maße der Platte als Anteil ihres Radius. `start.css` nutzt dieselben. */
export const GROOVE_RADII = [0.9, 0.78, 0.66, 0.54, 0.43] as const;
export const LABEL_RADIUS = 0.32;
const RIDGE_RADII = Array.from(
  { length: 16 },
  (_, index) => 0.37 + index * 0.039,
);
const SPINDLE_RADIUS = 0.045;
const OPEN_RADIUS = 0.285;

/** Bis hierhin öffnet sich das Label wie eine Blende. */
const IRIS_END = 0.36;
/** Ab hier fliegt man hindurch. */
const FLIGHT_START = 0.2;

export interface StartState {
  /** Weiß die App schon, wer da ist? */
  isSessionKnown: boolean;
  /** Ist der Programmteil der ersten Ansicht da? */
  isViewReady: boolean;
  /** Erste Abfragen: fertige und alle. */
  settled: number;
  total: number;
}

/** So viele der fünf Rillen leuchten schon. */
export function litGrooves({
  isSessionKnown,
  isViewReady,
  settled,
  total,
}: StartState): number {
  if (!isSessionKnown) return 1;
  if (!isViewReady) return 2;
  if (settled >= total) return 5;
  return settled * 2 >= total ? 4 : 3;
}

export interface RevealFrame {
  /** Radien in Pixeln. */
  hole: number;
  /** Außenkante des Labels, am Ende nur noch eine schmale Lichtkante. */
  label: number;
  disc: number;
  /** Feine, unbeleuchtete Rillen. */
  ridges: number[];
  grooves: { radius: number; alpha: number }[];
  /** Ausschlag der angezupften Rillen in Pixeln. */
  wobble: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function easeOut(value: number): number {
  return 1 - (1 - value) ** 3;
}

/**
 * Die Platte zum Zeitpunkt `progress` (0–1) der Enthüllung. Gleichmäßiges
 * Näherkommen heißt: Die Größe wächst je Zeitstück um denselben Faktor.
 * Äußere Rillen ziehen früher vorbei als innere, daraus entsteht die Tiefe.
 */
export function revealFrame(
  progress: number,
  radius: number,
  /** Strecke von der Mitte bis in die Bildschirmecke. */
  reach: number,
): RevealFrame {
  const t = clamp01(progress);
  const iris = easeOut(clamp01(t / IRIS_END));
  const flight = clamp01((t - FLIGHT_START) / (1 - FLIGHT_START)) ** 1.6;
  const zoom = Math.max(1, (reach * 1.06) / (OPEN_RADIUS * radius));
  const scaleAt = (depth: number) => zoom ** (flight * (1 + depth));
  const hole =
    radius *
    (SPINDLE_RADIUS + (OPEN_RADIUS - SPINDLE_RADIUS) * iris) *
    scaleAt(0);
  const label = radius * LABEL_RADIUS * (1 - iris) + hole * iris;
  return {
    hole,
    label: Math.max(label, hole + 2.5),
    disc: radius * scaleAt(0.75),
    ridges: RIDGE_RADII.map((ridge) => radius * ridge * scaleAt(ridge * 0.6)),
    grooves: GROOVE_RADII.map((groove, index) => ({
      radius: radius * groove * scaleAt(0.1 * (GROOVE_RADII.length - index)),
      alpha: clamp01(t / 0.12),
    })),
    wobble: radius * 0.05 * Math.exp(-t * 6) * clamp01(t / 0.03),
  };
}
