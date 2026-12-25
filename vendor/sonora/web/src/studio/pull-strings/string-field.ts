import { mixHex } from '../filter-worlds.js';
import {
  addShape,
  addVibration,
  isRinging,
  pluckModes,
  PULL_ARM_PX,
  PULL_HOLD_PX,
  type SpringState,
  stepSpring,
  STRING_COUNT,
  STRING_POINTS,
  stringPlace,
  type Vibration,
} from './string-model.js';

/** Platz unter der Kopfleiste für Saiten und Ausschläge. */
const FIELD_PX = 190;
/** Pause zwischen zwei Akkorden beim Laden. */
const CHORD_SEC = 1.15;
/** Nachbilder machen aus schnellen Schwingungen ein weiches Flirren. */
const TRAILS = [
  { delay: 0.034, alpha: 0.16 },
  { delay: 0.017, alpha: 0.34 },
  { delay: 0, alpha: 1 },
] as const;
/** Übereinandergelegt ergeben die Breiten einen weichen Schein. */
const HALO_PX = [17, 12.5, 8.5, 5.5, 3] as const;
const PLUCK_PLACES = [0.3, 0.64, 0.42, 0.72, 0.52] as const;

type Phase = 'idle' | 'pulled' | 'loading' | 'returning';

interface Palette {
  /** Farbe jeder Saite, von oben nach unten. */
  strings: string[];
  core: string;
  isDark: boolean;
}

function readPalette(shell: Element): Palette {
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

function withAlpha(hex: string, alpha: number): string {
  const value = Math.round(Math.min(1, Math.max(0, alpha)) * 255);
  return `${hex}${value.toString(16).padStart(2, '0')}`;
}

/**
 * Fünf Saiten zwischen Kopfleiste und Seite. Der Finger spannt sie, beim
 * Loslassen schwingen sie aus, und beim Laden spielen sie Akkorde. Gezeichnet
 * wird nur, solange sich etwas bewegt.
 */
export class StringField {
  private readonly context: CanvasRenderingContext2D | null;
  private phase: Phase = 'idle';
  private offset: SpringState = { position: 0, velocity: 0 };
  private spread = 0;
  private finger = 0.5;
  private fingerTarget = 0.5;
  /** Blitzt kurz auf, wenn die Saiten gespannt sind. */
  private flash = 0;
  private vibrations: Vibration[][] = [];
  private nextChordAt = 0;
  private isUpStroke = false;
  private palette: Palette | null = null;
  private frame = 0;
  private lastTime = 0;
  private width = 0;
  private top = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly page: HTMLElement,
    private readonly isCalm: boolean,
  ) {
    this.context = canvas.getContext('2d');
  }

  get isBusy(): boolean {
    return this.phase === 'loading';
  }

  /** Unterkante der Kopfleiste: Dort sind die Saiten eingehängt. */
  grab(top: number): void {
    this.top = top;
    this.width = window.innerWidth;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.width * scale);
    this.canvas.height = Math.round((top + FIELD_PX) * scale);
    this.canvas.style.height = `${String(top + FIELD_PX)}px`;
    this.context?.setTransform(scale, 0, 0, scale, 0, 0);
    this.palette = readPalette(this.page.closest('[data-theme]') ?? this.page);
    this.vibrations = Array.from({ length: STRING_COUNT }, () => []);
    this.phase = 'pulled';
    this.spread = 0;
    this.page.style.willChange = 'translate';
    this.run();
  }

  /** Meldet, ob die Saiten gerade eben gespannt genug sind. */
  pull(distance: number, fingerX: number): boolean {
    const wasArmed = this.offset.position >= PULL_ARM_PX;
    this.offset = { position: distance, velocity: 0 };
    this.fingerTarget = fingerX / Math.max(1, this.width);
    if (wasArmed || distance < PULL_ARM_PX) return false;
    this.flash = 1;
    return true;
  }

  /** Lässt los: `true`, wenn jetzt geladen werden soll. */
  release(): boolean {
    const isArmed = this.offset.position >= PULL_ARM_PX;
    const now = performance.now() / 1000;
    if (!this.isCalm) {
      this.vibrations.forEach((list, index) => {
        list.push({
          modes: pluckModes(this.finger, this.bendOf(index)),
          kind: 'released',
          startedAt: now,
          hz: this.pitch(index),
        });
      });
    }
    this.phase = isArmed ? 'loading' : 'returning';
    this.nextChordAt = now + 0.75;
    return isArmed;
  }

  /** Fertig geladen: ein letzter Akkord, und die Seite federt zurück. */
  finish(): void {
    if (this.phase !== 'loading') return;
    this.strum(performance.now() / 1000, 17, 0.028);
    this.phase = 'returning';
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.settle();
  }

  private bendOf(index: number): number {
    const { edge, peak } = stringPlace(index, this.spread);
    return this.offset.position * (peak - edge);
  }

  private pitch(index: number): number {
    return 6.2 + index * 0.9;
  }

  private strum(at: number, height: number, stepSec: number): void {
    if (this.isCalm) return;
    this.isUpStroke = !this.isUpStroke;
    this.vibrations.forEach((list, index) => {
      const order = this.isUpStroke ? STRING_COUNT - 1 - index : index;
      list.push({
        modes: pluckModes(PLUCK_PLACES[index] ?? 0.5, height),
        kind: 'struck',
        startedAt: at + order * stepSec,
        hz: this.pitch(index),
      });
    });
  }

  private run(): void {
    if (this.frame !== 0) return;
    this.lastTime = performance.now();
    const tick = (time: number) => {
      const seconds = Math.min(0.05, Math.max(0, time - this.lastTime) / 1000);
      this.lastTime = time;
      this.advance(seconds);
      if (this.phase === 'idle') {
        this.frame = 0;
        return;
      }
      this.draw(time / 1000);
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  private advance(seconds: number): void {
    const now = performance.now() / 1000;
    this.flash = Math.max(0, this.flash - seconds * 2.6);
    const ease = 1 - Math.exp(-seconds * 22);
    this.finger += (this.fingerTarget - this.finger) * ease;
    if (this.phase !== 'pulled') {
      const target = this.phase === 'loading' ? PULL_HOLD_PX : 0;
      this.offset = this.isCalm
        ? { position: target, velocity: 0 }
        : stepSpring(this.offset, target, seconds);
      this.spread += (1 - this.spread) * (1 - Math.exp(-seconds * 11));
    }
    if (this.phase === 'loading' && now >= this.nextChordAt) {
      this.strum(now, 11, 0.075);
      this.nextChordAt = now + CHORD_SEC;
    }
    this.vibrations = this.vibrations.map((list) =>
      list.filter((vibration) => isRinging(vibration, now)),
    );
    const { position, velocity } = this.offset;
    if (
      this.phase === 'returning' &&
      Math.abs(position) < 0.3 &&
      Math.abs(velocity) < 6
    ) {
      this.settle();
      return;
    }
    this.page.style.translate = `0 ${position.toFixed(2)}px`;
  }

  private settle(): void {
    this.phase = 'idle';
    this.offset = { position: 0, velocity: 0 };
    this.page.style.translate = '';
    this.page.style.willChange = '';
    this.context?.clearRect(0, 0, this.width, this.top + FIELD_PX);
  }

  private draw(now: number): void {
    const { context, palette, width, top } = this;
    if (!context || !palette) return;
    context.clearRect(0, 0, width, top + FIELD_PX);
    const offset = Math.max(0, this.offset.position);
    const visible = Math.min(1, offset / 24);
    if (visible <= 0) return;
    const charge = Math.min(1, offset / PULL_ARM_PX);
    const glow =
      this.phase === 'pulled' ? charge * charge : Math.min(1, 0.55 + charge);
    context.lineCap = 'round';
    context.lineJoin = 'round';

    // Licht hinter den Saiten, am hellsten dort, wo der Finger zieht.
    const centre = (this.finger + (0.5 - this.finger) * this.spread) * width;
    const accent = palette.strings[2] ?? '#ff6a3d';
    const strength =
      (palette.isDark ? 0.34 : 0.2) * glow * visible + this.flash * 0.16;
    const reach = Math.max(150, width * 0.55);
    const light = context.createRadialGradient(0, 0, 0, 0, 0, reach);
    light.addColorStop(0, withAlpha(accent, strength));
    light.addColorStop(0.45, withAlpha(accent, strength * 0.42));
    light.addColorStop(1, withAlpha(accent, 0));
    context.save();
    // Flach gedrückt läuft das Licht nach oben und unten ohne Kante aus.
    context.translate(centre, top + offset * 0.5);
    context.scale(1, (offset * 0.95 + 8) / reach);
    context.fillStyle = light;
    context.fillRect(-reach, -reach, reach * 2, reach * 2);
    context.restore();

    for (let index = 0; index < STRING_COUNT; index += 1) {
      this.drawString(context, palette, index, now, { visible, glow, offset });
    }
  }

  private drawString(
    context: CanvasRenderingContext2D,
    palette: Palette,
    index: number,
    now: number,
    {
      visible,
      glow,
      offset,
    }: { visible: number; glow: number; offset: number },
  ): void {
    const { width, top } = this;
    const { edge } = stringPlace(index, this.spread);
    const base = top + offset * edge;
    const color = palette.strings[index] ?? '#ff6a3d';
    const vibrations = this.vibrations[index] ?? [];
    const isStill = this.phase === 'pulled' || vibrations.length === 0;
    // Tiefe Saiten sind dicker als hohe.
    const gauge = 2.1 - index * 0.24;
    const step = width / (STRING_POINTS - 1);

    for (const trail of isStill ? TRAILS.slice(-1) : TRAILS) {
      const shape = new Float64Array(STRING_POINTS);
      if (this.phase === 'pulled') {
        addShape(shape, pluckModes(this.finger, this.bendOf(index)), () => 1);
      } else {
        for (const vibration of vibrations) {
          addVibration(shape, vibration, now - trail.delay);
        }
      }
      const path = new Path2D();
      shape.forEach((height, point) => {
        // Über die Ränder hinaus, damit die Enden nie zu sehen sind.
        const x =
          point === 0
            ? -4
            : point === STRING_POINTS - 1
              ? width + 4
              : point * step;
        if (point === 0) path.moveTo(x, base + height);
        else path.lineTo(x, base + height);
      });
      const alpha = visible * trail.alpha;
      if (trail.delay === 0) {
        context.strokeStyle = withAlpha(
          color,
          alpha * (0.035 + 0.06 * glow + 0.1 * this.flash),
        );
        for (const spread of HALO_PX) {
          context.lineWidth = gauge + spread;
          context.stroke(path);
        }
      }
      context.strokeStyle = withAlpha(
        mixHex(color, palette.core, 0.22 + 0.4 * this.flash),
        alpha * (0.45 + 0.55 * glow),
      );
      context.lineWidth = gauge;
      context.stroke(path);
    }
  }
}
