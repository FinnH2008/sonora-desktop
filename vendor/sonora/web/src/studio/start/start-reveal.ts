import {
  burstProgress,
  chance,
  easeInOut,
  easeOut,
  type IntroTiming,
  letterPoints,
  type Point,
  RINGS,
  span,
  tracePosition,
} from './start-model.js';

/** Mehr Bildpunkte sieht im Vorbeifliegen niemand. */
const MAX_PIXELS = 2_600_000;
const MAX_TRACES = 1500;
const TAU = Math.PI * 2;
/** Farbtöpfe: gleiche Farbe wird in einem Zug gezeichnet. */
const SHADES = 14;
const WIDTHS = 3;
const FONT = (size: number) =>
  `900 ${String(size)}px 'Inter Tight Variable', 'Inter Variable', system-ui, sans-serif`;

type Rgb = readonly [number, number, number];

/** Warm nach kalt, wie die Flächen im Menü. */
function palette(accent: string): Rgb[] {
  const found = /(\d+)\D+(\d+)\D+(\d+)/.exec(accent);
  const own: Rgb = found
    ? [Number(found[1]), Number(found[2]), Number(found[3])]
    : [255, 96, 60];
  return [[255, 190, 120], own, [190, 60, 190], [70, 90, 240]];
}

function shade(stops: Rgb[], at: number): Rgb {
  const p = Math.min(1, Math.max(0, at)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  const a = stops[i] ?? [255, 255, 255];
  const b = stops[i + 1] ?? a;
  const mix = (n: 0 | 1 | 2) => Math.round(a[n] + (b[n] - a[n]) * (p - i));
  return [mix(0), mix(1), mix(2)];
}

/** Zeichnet den Namen einmal heimlich und liest ab, wo Licht hingehört. */
function targetsFor(word: string, width: number, size: number): Point[] {
  const height = Math.ceil(size * 1.6);
  const off = document.createElement('canvas');
  off.width = width;
  off.height = height;
  const context = off.getContext('2d', { willReadFrequently: true });
  if (!context) return [];
  context.font = FONT(size);
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = '#fff';
  context.fillText(word, width / 2, height / 2);
  const { data } = context.getImageData(0, 0, width, height);
  return letterPoints(
    data,
    width,
    height,
    Math.max(3, Math.round(size / 26)),
    MAX_TRACES,
  ).map(({ x, y }) => ({ x, y: y - height / 2 }));
}

export interface Intro {
  /** Ein Bild zum Zeitpunkt `time`; `formAt` ist `null`, solange geladen wird. */
  draw: (time: number, formAt: number | null) => void;
}

export function createIntro(
  canvas: HTMLCanvasElement,
  options: {
    word: string;
    background: string;
    accent: string;
    timing: IntroTiming;
  },
): Intro | null {
  const context = canvas.getContext('2d');
  if (!context) return null;
  const { word, background, accent, timing } = options;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const ratio = Math.min(
    2,
    window.devicePixelRatio || 1,
    Math.sqrt(MAX_PIXELS / (width * height)),
  );
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);

  const center = { x: width / 2, y: height * 0.46 };
  const scale = Math.min(1.6, Math.max(0.8, Math.min(width, height) / 393));
  const size = Math.round(Math.min(width * 0.19, 128));
  const targets = targetsFor(word, width, size).map(({ x, y }) => ({
    x,
    y: y + center.y,
  }));
  const stops = palette(accent);
  const colors = Array.from({ length: SHADES }, (_, i) =>
    shade(stops, i / (SHADES - 1)).join(','),
  );
  const reach = Math.hypot(width, height) / 2 + 40;
  const lights = [
    { x: -0.28, y: -0.22, color: '255,90,54', alpha: 0.3 },
    { x: 0.33, y: 0.04, color: '139,47,201', alpha: 0.32 },
    { x: -0.08, y: 0.29, color: '23,70,209', alpha: 0.3 },
  ];

  const draw = (time: number, formAt: number | null) => {
    const leave =
      formAt === null ? Infinity : formAt + timing.form + timing.hold;
    const burst = burstProgress(time, formAt, timing);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.globalCompositeOperation = 'source-over';
    context.globalAlpha = 1;
    context.clearRect(0, 0, width, height);
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);

    const glow = easeOut(span(time, 0, 1)) * (1 - burst);
    const radius = Math.max(width, height) * 0.4;
    lights.forEach((light, i) => {
      const x = width * (0.5 + light.x) + Math.sin(time + i * 2) * 40;
      const y = height * (0.46 + light.y) + Math.cos(time * 0.8 + i) * 40;
      const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
      gradient.addColorStop(
        0,
        `rgba(${light.color},${String(light.alpha * glow)})`,
      );
      gradient.addColorStop(1, `rgba(${light.color},0)`);
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
    });

    // Das Loch, durch das man die App sieht.
    if (burst > 0) {
      context.globalCompositeOperation = 'destination-out';
      context.beginPath();
      context.arc(
        center.x,
        center.y,
        easeInOut(span(burst, 0.05, 1)) * (reach + height * 0.1),
        0,
        TAU,
      );
      context.fill();
    }

    context.globalCompositeOperation = 'lighter';
    context.lineCap = 'round';
    const paths = Array.from({ length: SHADES * WIDTHS }, () => new Path2D());
    targets.forEach((target, index) => {
      const input = {
        index,
        formAt,
        timing,
        target,
        center,
        scale,
        width,
      };
      const now = tracePosition({ ...input, time });
      const before = tracePosition({ ...input, time: time - 0.04 });
      const ring = (index % RINGS) / (RINGS - 1);
      const hue = ring + (target.x / width - ring) * now.formed;
      const color = Math.min(SHADES - 1, Math.max(0, Math.floor(hue * SHADES)));
      const path =
        paths[color * WIDTHS + Math.floor(chance(index + 2) * WIDTHS)];
      path?.moveTo(before.x, before.y);
      path?.lineTo(now.x + 0.01, now.y);
    });
    // Unter dem fertigen Namen treten die Spuren zurück.
    const solid =
      formAt === null
        ? 0
        : easeOut(
            span(time, formAt + timing.form * 0.9, formAt + timing.form * 1.3),
          ) *
          (1 - span(time, leave - 0.05, leave + 0.15));
    const alpha =
      easeOut(span(time, 0, 0.45)) * (1 - burst ** 2) * (1 - 0.65 * solid);
    paths.forEach((path, i) => {
      context.strokeStyle = `rgba(${colors[Math.floor(i / WIDTHS)] ?? '255,255,255'},${String(alpha)})`;
      context.lineWidth = (1.5 + (i % WIDTHS) * 0.6) * scale + burst * 2;
      context.stroke(path);
    });

    if (solid > 0 && formAt !== null) {
      context.globalCompositeOperation = 'source-over';
      const sweep = span(time, formAt + timing.form, leave + 0.05);
      const at = -100 + sweep * (width + 200);
      const shine = context.createLinearGradient(at - 70, 0, at + 70, 40);
      shine.addColorStop(0, '#f3efe8');
      shine.addColorStop(0.5, '#ffb08a');
      shine.addColorStop(1, '#f3efe8');
      context.globalAlpha = solid;
      context.shadowColor = 'rgba(255, 110, 90, 0.75)';
      context.shadowBlur = 26 * ratio;
      context.fillStyle = shine;
      context.font = FONT(size);
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(word, center.x, center.y);
      context.shadowBlur = 0;
    }
  };

  return { draw };
}
