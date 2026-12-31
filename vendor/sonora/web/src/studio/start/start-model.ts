/**
 * Die Rechnung hinter dem Auftakt „Name aus Licht“: Lichtspuren kreisen in
 * Ringen, schnellen zum Namen zusammen und fliegen am Betrachter vorbei.
 */

export const RINGS = 7;

/** Abschnitte in Sekunden. Gekreist wird, bis alles geladen ist. */
export interface IntroTiming {
  /** So lange wird mindestens gekreist. */
  gather: number;
  /** Von den Ringen zum Namen. */
  form: number;
  /** Der Name steht. */
  hold: number;
  /** Hinaus und in die App. */
  burst: number;
}

export const FULL_TIMING: IntroTiming = {
  gather: 1.25,
  form: 0.9,
  hold: 0.55,
  burst: 0.95,
};

/** Beim Neuladen im selben Fenster. */
export const QUICK_TIMING: IntroTiming = {
  gather: 0,
  form: 0.55,
  hold: 0.1,
  burst: 0.6,
};

export interface Point {
  x: number;
  y: number;
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function span(time: number, from: number, to: number): number {
  return clamp01((time - from) / (to - from));
}

export function easeOut(value: number): number {
  return 1 - (1 - value) ** 3;
}

export function easeInOut(value: number): number {
  return value < 0.5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;
}

/** Fester Zufall: dieselbe Spur fliegt immer gleich. */
export function chance(seed: number): number {
  const wave = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return wave - Math.floor(wave);
}

export interface Trace extends Point {
  /** 0 noch im Ring, 1 im Namen angekommen. */
  formed: number;
  /** 0 noch da, 1 vorbeigeflogen. */
  gone: number;
}

export interface TraceInput {
  index: number;
  /** Sekunden seit Beginn. */
  time: number;
  /** Wann die Spuren zum Namen aufbrechen; `null`, solange noch geladen wird. */
  formAt: number | null;
  timing: IntroTiming;
  target: Point;
  center: Point;
  /** Größe der Ringe, 1 entspricht einem Handy. */
  scale: number;
  width: number;
}

/** Wie weit der Flug in die App ist (0–1); beim Kreisen noch gar nicht. */
export function burstProgress(
  time: number,
  formAt: number | null,
  timing: IntroTiming,
): number {
  if (formAt === null) return 0;
  const leave = formAt + timing.form + timing.hold;
  return span(time, leave, leave + timing.burst);
}

/** Wo eine Lichtspur in diesem Augenblick ist. */
export function tracePosition({
  index,
  time,
  formAt,
  timing,
  target,
  center,
  scale,
  width,
}: TraceInput): Trace {
  const ring = index % RINGS;
  const gathered = easeOut(
    span(time, chance(index + 3) * 0.35, 1.05 + chance(index + 3) * 0.3),
  );
  const angle =
    chance(index) * Math.PI * 2 +
    time * (1.5 - ring * 0.13) * (ring % 2 ? 1 : -1) +
    (1 - gathered) * 3;
  // Die Ringe schlagen wie Klang aus.
  const beat =
    1 +
    0.13 * Math.sin(time * 11 - ring * 0.9) * span(time, 0.8, 1.2) +
    0.09 * Math.sin(angle * 9 + time * 6) * span(time, 0.9, 1.3);
  const radius = (42 + ring * 21) * scale * beat * (1 + (1 - gathered) * 4.5);
  let x = center.x + Math.cos(angle) * radius;
  let y = center.y + Math.sin(angle) * radius;
  if (formAt === null) return { x, y, formed: 0, gone: 0 };

  // Von links nach rechts kommen die Buchstaben an.
  const delay = clamp01(target.x / width) * timing.form * 0.3;
  const formed = easeInOut(
    span(time, formAt + delay, formAt + delay + timing.form * 0.7),
  );
  const arc = Math.sin(formed * Math.PI) * scale;
  x += (target.x - x) * formed + arc * (chance(index + 5) - 0.5) * 90;
  y += (target.y - y) * formed + arc * (chance(index + 6) - 0.5) * 130;

  const leave = formAt + timing.form + timing.hold;
  const gone = span(
    time,
    leave + chance(index + 7) * 0.12 * timing.burst,
    leave + timing.burst,
  );
  const zoom = 1 + gone ** 3 * 11;
  return {
    x: center.x + (x - center.x) * zoom,
    y: center.y + (y - center.y) * zoom,
    formed,
    gone,
  };
}

/**
 * Punkte, auf denen die Schrift liegt, aus den Bilddaten (RGBA) einer
 * gezeichneten Zeile. Höchstens `limit`, gleichmäßig ausgedünnt.
 */
export function letterPoints(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  step: number,
  limit: number,
): Point[] {
  const points: Point[] = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) > 128) points.push({ x, y });
    }
  }
  if (points.length <= limit) return points;
  const stride = points.length / limit;
  return Array.from(
    { length: limit },
    (_, index) => points[Math.floor(index * stride)] ?? { x: 0, y: 0 },
  );
}
