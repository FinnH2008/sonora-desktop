/** So weit muss die Seite nachgeben, bis sie beim Loslassen neu lädt. */
export const PULL_ARM_PX = 84;
/** So weit bleibt sie offen, während geladen wird. */
export const PULL_HOLD_PX = 76;
export const STRING_COUNT = 5;
/** Obertöne je Saite. Mehr machen den Knick nur noch spitzer. */
const MODES = 12;
/** Stützpunkte je Saite. */
export const STRING_POINTS = 48;

/** Der Weg wird zäher, je weiter man zieht. */
export function pullDistance(fingerPx: number): number {
  if (!Number.isFinite(fingerPx) || fingerPx <= 0) return 0;
  return 150 * (1 - Math.exp(-fingerPx / 170));
}

/** sin(nπx) für alle Obertöne und Stützpunkte. */
const SHAPES = Array.from({ length: MODES }, (_, mode) =>
  Float64Array.from({ length: STRING_POINTS }, (_, point) =>
    Math.sin((Math.PI * (mode + 1) * point) / (STRING_POINTS - 1)),
  ),
);

/**
 * Obertöne einer Saite, die an der Stelle `at` (0–1) um `height` ausgelenkt
 * ist: die Fourier-Reihe des Dreiecks, das der Finger zieht.
 */
export function pluckModes(at: number, height: number): Float64Array {
  const p = Math.min(0.9, Math.max(0.1, at));
  return Float64Array.from({ length: MODES }, (_, index) => {
    const n = index + 1;
    return (
      (2 * height * Math.sin(n * Math.PI * p)) /
      (n * n * Math.PI * Math.PI * p * (1 - p))
    );
  });
}

export interface Vibration {
  modes: Float64Array;
  /** Losgelassen beginnt die Saite ausgelenkt, angeschlagen in Ruhe. */
  kind: 'released' | 'struck';
  startedAt: number;
  hz: number;
}

/** Nach dieser Zeit ist nichts mehr zu sehen. */
const RINGS_FOR_SEC = 2.4;

export function isRinging(vibration: Vibration, now: number): boolean {
  return now - vibration.startedAt < RINGS_FOR_SEC;
}

/**
 * Addiert eine Schwingung zur Form der Saite. Hohe Obertöne verklingen zuerst,
 * so wird aus dem Knick bald eine runde Welle.
 */
export function addVibration(
  out: Float64Array,
  { modes, kind, startedAt, hz }: Vibration,
  now: number,
): void {
  const time = now - startedAt;
  if (time < 0) {
    if (kind === 'released') addShape(out, modes, () => 1);
    return;
  }
  addShape(out, modes, (n) => {
    const phase = 2 * Math.PI * hz * n * time;
    const swing = kind === 'released' ? Math.cos(phase) : Math.sin(phase);
    return swing * Math.exp(-time * (1.9 + 0.32 * n * n));
  });
}

export function addShape(
  out: Float64Array,
  modes: Float64Array,
  gain: (mode: number) => number,
): void {
  modes.forEach((amplitude, index) => {
    const shape = SHAPES[index];
    const factor = amplitude * gain(index + 1);
    if (!shape || Math.abs(factor) < 0.01) return;
    for (let i = 0; i < out.length; i += 1) {
      out[i] = (out[i] ?? 0) + factor * (shape[i] ?? 0);
    }
  });
}

/**
 * Lage einer Saite als Anteil des Wegs: `edge` an den Bildschirmrändern, `peak`
 * unter dem Finger. Die unterste liegt immer genau auf der Seite.
 */
export function stringPlace(
  index: number,
  /** 0 = vom Finger gespannt, 1 = gleichmäßig verteilt. */
  spread: number,
): { edge: number; peak: number } {
  const pulled = 0.04 + 0.07 * index;
  const rested = (index + 1) / (STRING_COUNT + 1);
  return {
    edge: pulled + (rested - pulled) * spread,
    peak: (index + 1.6) / (STRING_COUNT + 0.6),
  };
}

export interface SpringState {
  position: number;
  velocity: number;
}

/** Ein Schritt einer leicht nachschwingenden Feder. */
export function stepSpring(
  { position, velocity }: SpringState,
  target: number,
  seconds: number,
): SpringState {
  // Kleine Schritte bleiben auch nach einem Ruckler stabil.
  const steps = Math.max(1, Math.ceil(seconds / 0.008));
  const dt = seconds / steps;
  let next = { position, velocity };
  for (let i = 0; i < steps; i += 1) {
    const speed =
      next.velocity +
      ((target - next.position) * 240 - next.velocity * 23) * dt;
    next = { position: next.position + speed * dt, velocity: speed };
  }
  return next;
}
