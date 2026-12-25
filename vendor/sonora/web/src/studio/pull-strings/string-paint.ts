import { mixHex } from '../filter-worlds.js';
import { STRING_POINTS } from './string-model.js';

/** Nachbilder machen aus schnellen Schwingungen ein weiches Flirren. */
export const TRAILS = [
  { delay: 0.034, alpha: 0.16 },
  { delay: 0.017, alpha: 0.34 },
  { delay: 0, alpha: 1 },
] as const;
/** Übereinandergelegt ergeben die Breiten einen weichen Schein. */
const HALO_PX = [17, 12.5, 8.5, 5.5, 3] as const;

export interface StringPalette {
  /** Farbe jeder Saite, von oben nach unten. */
  strings: string[];
  core: string;
  isDark: boolean;
}

/** Die Farben kommen aus dem Hintergrund der App. */
export function readPalette(shell: Element): StringPalette {
  const style = getComputedStyle(shell);
  const root = getComputedStyle(document.documentElement);
  const accent = style.getPropertyValue('--st-accent').trim();
  const isDark = shell.getAttribute('data-theme') !== 'light';
  const bright = isDark ? '#ffffff' : '#3a3238';
  const first = mixHex(
    root.getPropertyValue('--st-aura-a').trim(),
    bright,
    0.42,
  );
  const last = mixHex(
    root.getPropertyValue('--st-aura-b').trim(),
    bright,
    0.42,
  );
  return {
    strings: [
      first,
      mixHex(first, accent, 0.55),
      accent,
      mixHex(accent, last, 0.45),
      last,
    ],
    core: isDark ? '#ffffff' : '#141416',
    isDark,
  };
}

export function withAlpha(hex: string, alpha: number): string {
  const value = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
  return `${hex}${value.toString(16).padStart(2, '0')}`;
}

/** Zeichnet eine Saite quer über die ganze Breite. */
export function strokeString(
  context: CanvasRenderingContext2D,
  shape: Float64Array,
  look: {
    /** Ruhelage in Pixeln. */
    base: number;
    width: number;
    color: string;
    core: string;
    gauge: number;
    alpha: number;
    /** 0–1: Wie stark sie leuchtet. */
    glow: number;
    flash: number;
    hasHalo: boolean;
  },
): void {
  const { base, width, color, core, gauge, alpha, glow, flash } = look;
  const step = width / (STRING_POINTS - 1);
  const path = new Path2D();
  shape.forEach((height, point) => {
    // Über die Ränder hinaus, damit die Enden nie zu sehen sind.
    const x =
      point === 0 ? -4 : point === STRING_POINTS - 1 ? width + 4 : point * step;
    if (point === 0) path.moveTo(x, base + height);
    else path.lineTo(x, base + height);
  });
  if (look.hasHalo) {
    context.strokeStyle = withAlpha(
      color,
      alpha * (0.035 + 0.06 * glow + 0.1 * flash),
    );
    for (const spread of HALO_PX) {
      context.lineWidth = gauge + spread;
      context.stroke(path);
    }
  }
  context.strokeStyle = withAlpha(
    mixHex(color, core, 0.22 + 0.4 * flash),
    alpha * (0.45 + 0.55 * glow),
  );
  context.lineWidth = gauge;
  context.stroke(path);
}
