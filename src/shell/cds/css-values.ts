import type { MotionStyle, MotionValue } from 'motion/react';

/** Eigene CSS-Variablen für bewegte Elemente; React kennt ihre Namen nicht. */
export function cssValues(
  values: Record<`--${string}`, string | number | MotionValue<number>>,
): MotionStyle {
  return values as MotionStyle;
}
