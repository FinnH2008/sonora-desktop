import { revealFrame } from './start-model.js';

/** Mehr Bildpunkte sieht im Vorbeifliegen niemand. */
const MAX_PIXELS = 2_600_000;
/** Ruckelt es kurz, dauert die Bewegung länger, statt zu springen. */
const MAX_FRAME_MS = 34;
const HALO_PX = [18, 12, 7, 3.5] as const;
const DISC = '#0c0b0c';
const TAU = Math.PI * 2;
/** Lichtreflexe der Platte: Lage (Anteil einer Umdrehung) und Helligkeit. */
const SHEEN = [
  [0, 0],
  [0.05, 0],
  [0.11, 0.13],
  [0.18, 0],
  [0.53, 0],
  [0.61, 0.09],
  [0.69, 0],
  [1, 0],
] as const;

export interface RevealColors {
  background: string;
  accent: string;
  /** Von außen nach innen. */
  grooves: string[];
}

/** Dieselbe Farbe, ganz durchsichtig. Der Browser liefert immer `rgb(…)`. */
function cleared(color: string): string {
  return color.replace('rgb(', 'rgba(').replace(')', ', 0)');
}

/** Rille als Kreis, oder angezupft als stehende Welle. */
function tracePath(
  context: CanvasRenderingContext2D,
  radius: number,
  wobble: number,
  waves: number,
): void {
  context.beginPath();
  if (Math.abs(wobble) < 0.25) {
    context.arc(0, 0, radius, 0, TAU);
    return;
  }
  const points = 120;
  for (let i = 0; i <= points; i += 1) {
    const angle = (i / points) * TAU;
    const at = radius + wobble * Math.cos(waves * angle);
    const x = Math.cos(angle) * at;
    const y = Math.sin(angle) * at;
    if (i === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  }
  context.closePath();
}

function strokeGlow(
  context: CanvasRenderingContext2D,
  color: string,
  alpha: number,
  width: number,
): void {
  context.strokeStyle = color;
  context.globalAlpha = alpha * 0.12;
  for (const halo of HALO_PX) {
    context.lineWidth = width + halo;
    context.stroke();
  }
  context.globalAlpha = alpha;
  context.lineWidth = width;
  context.stroke();
}

/**
 * Zeichnet die Platte auf die Leinwand, öffnet sie in der Mitte und lässt sie
 * am Betrachter vorbeiziehen. Durch das Loch sieht man die App dahinter.
 */
export function playReveal(
  canvas: HTMLCanvasElement,
  colors: RevealColors,
  radius: number,
  durationMs: number,
  onFrame: (elapsedMs: number) => void,
): Promise<void> {
  const context = canvas.getContext('2d');
  if (!context) return Promise.resolve();
  const width = window.innerWidth;
  const height = window.innerHeight;
  const scale = Math.min(
    2,
    window.devicePixelRatio || 1,
    Math.sqrt(MAX_PIXELS / (width * height)),
  );
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const reach = Math.hypot(width, height) / 2;

  const draw = (elapsedMs: number) => {
    const frame = revealFrame(elapsedMs / durationMs, radius, reach);
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    context.fillStyle = colors.background;
    context.fillRect(0, 0, width, height);
    context.translate(width / 2, height / 2);

    // Der Schein hinter der Platte verlischt beim Abheben.
    const dimmed = Math.max(0, 1 - elapsedMs / (durationMs * 0.6));
    if (dimmed > 0) {
      const halo = frame.disc * 1.65;
      const light = context.createRadialGradient(
        0,
        0,
        frame.disc * 0.8,
        0,
        0,
        halo,
      );
      light.addColorStop(0, colors.accent);
      light.addColorStop(1, cleared(colors.accent));
      context.globalAlpha = 0.24 * dimmed * Math.min(1, elapsedMs / 200);
      context.fillStyle = light;
      context.fillRect(-halo, -halo, halo * 2, halo * 2);
      context.globalAlpha = 1;
    }

    context.fillStyle = DISC;
    context.beginPath();
    context.arc(0, 0, Math.min(frame.disc, reach + 2), 0, TAU);
    context.fill();

    const seconds = elapsedMs / 1000;
    // Ältere Browser kennen den Verlauf nicht, dort bleibt die Platte matt.
    if ('createConicGradient' in context) {
      // Die Platte dreht sich beim Durchflug weiter, der Glanz wandert mit.
      const sheen = context.createConicGradient(
        (20 / 360 - 0.25) * TAU + seconds * 1.1,
        0,
        0,
      );
      for (const [at, alpha] of SHEEN) {
        sheen.addColorStop(at, `rgba(255, 255, 255, ${String(alpha)})`);
      }
      context.fillStyle = sheen;
      context.fill();
    }
    context.strokeStyle = '#fff';
    context.globalAlpha = 0.07;
    for (const ridge of frame.ridges) {
      if (ridge > reach) continue;
      context.lineWidth = Math.min(3, 0.5 + ridge / 240);
      context.beginPath();
      context.arc(0, 0, ridge, 0, TAU);
      context.stroke();
    }

    frame.grooves.forEach((groove, index) => {
      if (groove.radius - 24 > reach) return;
      const swing = frame.wobble * Math.cos(TAU * (7 + index) * seconds);
      tracePath(context, groove.radius, swing, 3 + index);
      strokeGlow(
        context,
        colors.grooves[index] ?? colors.accent,
        groove.alpha,
        Math.min(5, 1.6 + groove.radius / 260),
      );
    });

    context.fillStyle = colors.accent;
    context.beginPath();
    context.arc(0, 0, frame.label, 0, TAU);
    strokeGlow(context, colors.accent, 1, 1);
    context.fill();
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'destination-out';
    context.beginPath();
    context.arc(0, 0, frame.hole, 0, TAU);
    context.fill();
  };

  draw(0);
  onFrame(0);
  return new Promise((resolve) => {
    let elapsed = 0;
    let last: number | null = null;
    const tick = (time: number) => {
      elapsed += last === null ? 0 : Math.min(MAX_FRAME_MS, time - last);
      last = time;
      if (elapsed >= durationMs) {
        resolve();
        return;
      }
      draw(elapsed);
      onFrame(elapsed);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
