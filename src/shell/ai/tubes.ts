import type { AiMind, AiModelId } from '../../shared/ai.js';

export interface TubeShape {
  /** Der Glaskolben, mit der kleinen Spitze oben. */
  glass: string;
  /** Anodenbleche: x, y, Breite, Höhe. */
  plates: readonly (readonly [number, number, number, number])[];
  /** Halbe Breite des Sockels. */
  half: number;
  /** Halbe Breite des Kolbens an der dicksten Stelle. */
  belly: number;
  top: number;
}

/** Hier endet das Glas und steckt im Sockel. */
export const TUBE_FOOT = 194;

/** Vier Bauformen, wie sie wirklich in Radios und Verstärkern stecken. */
export const TUBE_SHAPES: Record<AiModelId, TubeShape> = {
  'qwen-4b': {
    glass:
      'M41 194 V104 C41 90 50 88 56 84 Q59 81 60 74 Q61 81 64 84 C70 88 79 90 79 104 V194 Z',
    plates: [[50, 114, 20, 58]],
    half: 19,
    belly: 19,
    top: 74,
  },
  'gemma-e2b': {
    glass:
      'M35 194 V86 C35 68 47 64 55 59 Q59 56 60 47 Q61 56 65 59 C73 64 85 68 85 86 V194 Z',
    plates: [[45, 98, 30, 70]],
    half: 25,
    belly: 25,
    top: 47,
  },
  'gemma-e4b': {
    glass:
      'M29 194 V64 C29 44 44 40 54 34 Q59 31 60 21 Q61 31 66 34 C76 40 91 44 91 64 V194 Z',
    plates: [
      [38, 78, 19, 88],
      [63, 78, 19, 88],
    ],
    half: 31,
    belly: 31,
    top: 21,
  },
  'gemma-12b': {
    glass:
      'M36 194 V172 C36 158 17 146 17 116 C17 84 38 78 41 56 C43 38 50 30 56 22 Q59 18 60 8 Q61 18 64 22 C70 30 77 38 79 56 C82 78 103 84 103 116 C103 146 84 158 84 172 V194 Z',
    plates: [
      [31, 88, 27, 60],
      [62, 88, 27, 60],
    ],
    half: 24,
    belly: 43,
    top: 8,
  },
};

/** `cold`: steckt, ist aber aus. `ghost`: noch gar nicht geladen. */
export type TubeGlow = 'ghost' | 'cold' | AiMind;

/** Wie hell der Faden glüht, von 0 bis 1. */
export const TUBE_HEAT: Record<TubeGlow, number> = {
  ghost: 0,
  cold: 0,
  asleep: 0.45,
  waking: 0.8,
  awake: 1,
  thinking: 1,
};

/** Welche Kante das Licht der Nachbarröhre fängt und wie stark. */
export interface RimLight {
  side: 'left' | 'right';
  strength: number;
}

/** Licht wird mit dem Abstand schnell schwächer. */
export function rimLightFor(
  index: number,
  litIndex: number,
  heat: number,
): RimLight | null {
  const distance = Math.abs(index - litIndex);
  if (litIndex < 0 || distance === 0 || heat === 0) return null;
  return {
    side: litIndex < index ? 'left' : 'right',
    strength: heat / distance ** 1.6,
  };
}
