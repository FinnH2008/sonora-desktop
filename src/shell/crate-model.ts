/** Lage einer Hülle in der Kiste; `offset` ist ihr Abstand zur vorderen. */
export interface SleevePose {
  y: number;
  z: number;
  rotateX: number;
  opacity: number;
  brightness: number;
}

/** So viele Hüllen sind hinter der vorderen zu sehen. */
export const VISIBLE_BEHIND = 9;
export const VISIBLE_AHEAD = 2;

/** So weit schaut die vordere Hülle heraus, als Anteil ihrer Kante. */
const LIFT = 0.13;

const mix = (from: number, to: number, t: number) => from + (to - from) * t;

/**
 * Wie in einer Plattenkiste: Die gewählte Hülle ist herausgezogen, dahinter
 * lehnen die nächsten, und schon geblätterte kippen nach vorn weg.
 * `size` ist die Kantenlänge einer Hülle.
 */
export function sleevePose(offset: number, size: number): SleevePose {
  if (offset < 0) {
    const t = Math.min(1, -offset);
    return {
      y: mix(-size * LIFT, size * 0.12, t),
      z: mix(60, 150, t),
      rotateX: mix(-3, -86, t),
      opacity: t < 0.55 ? 1 : mix(1, 0, (t - 0.55) / 0.45),
      brightness: mix(1, 0.5, t),
    };
  }
  const near = Math.min(1, offset);
  const deep = Math.max(0, offset - 1);
  return {
    y:
      mix(-size * LIFT, -size * 0.27, near) -
      size * 0.5 * (1 - Math.exp(-deep / 5)),
    z: mix(60, -40, near) - deep * 58,
    rotateX: mix(-3, 9, near),
    opacity: Math.max(0, Math.min(1, VISIBLE_BEHIND - offset)),
    brightness: Math.max(0.24, mix(1, 0.62, near) - deep * 0.055),
  };
}

/** Bleibt beim Blättern in der Kiste. */
export function clampIndex(index: number, count: number): number {
  return Math.max(0, Math.min(count - 1, index));
}

/** Wie viele Hüllen ein Zug mit der Maus weiterblättert. */
export function panSteps(offset: { x: number; y: number }): number {
  const main = Math.abs(offset.y) >= Math.abs(offset.x) ? offset.y : offset.x;
  return Math.trunc(-main / 56) || 0;
}
