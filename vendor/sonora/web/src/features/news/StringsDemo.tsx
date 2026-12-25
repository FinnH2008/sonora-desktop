import { useReducedMotion } from 'motion/react';
import { type PointerEvent, useEffect, useRef } from 'react';
import {
  addVibration,
  isRinging,
  pluckModes,
  STRING_COUNT,
  STRING_POINTS,
  type Vibration,
} from '../../studio/pull-strings/string-model.js';
import {
  readPalette,
  strokeString,
  type StringPalette,
  TRAILS,
} from '../../studio/pull-strings/string-paint.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';

const PADDING_PX = 18;

/** Fünf Saiten zum Anschlagen: darüberstreichen wie über eine Gitarre. */
class StrummingStrings {
  private readonly context: CanvasRenderingContext2D | null;
  private vibrations: Vibration[][] = Array.from(
    { length: STRING_COUNT },
    () => [],
  );
  private palette: StringPalette | null = null;
  private frame = 0;
  private width = 0;
  private height = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly isCalm: boolean,
  ) {
    this.context = canvas.getContext('2d');
  }

  resize(): void {
    const scale = Math.min(2, window.devicePixelRatio || 1);
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.width * scale);
    this.canvas.height = Math.round(this.height * scale);
    this.context?.setTransform(scale, 0, 0, scale, 0, 0);
    this.palette = readPalette(
      this.canvas.closest('[data-theme]') ?? document.documentElement,
    );
    this.run();
  }

  /** Schlägt alles an, was der Finger zwischen zwei Punkten überquert. */
  cross(fromY: number, toY: number, x: number, speed: number): boolean {
    let hasHit = false;
    for (let index = 0; index < STRING_COUNT; index += 1) {
      const y = this.placeOf(index);
      if (fromY < y === toY < y) continue;
      const height = Math.min(15, 6 + speed * 9) * Math.sign(toY - fromY);
      this.pluck(index, x / Math.max(1, this.width), height, 0);
      hasHit = true;
    }
    return hasHit;
  }

  strum(): void {
    for (let index = 0; index < STRING_COUNT; index += 1) {
      this.pluck(index, 0.3 + index * 0.1, 12, index * 0.07);
    }
  }

  destroy(): void {
    cancelAnimationFrame(this.frame);
  }

  private pluck(
    index: number,
    at: number,
    height: number,
    delaySec: number,
  ): void {
    if (this.isCalm) return;
    // Mehr Schwingungen auf einmal sieht man nicht, sie kosten nur Zeit.
    this.vibrations[index] = [
      ...(this.vibrations[index] ?? []).slice(-2),
      {
        modes: pluckModes(at, height),
        kind: 'struck',
        startedAt: performance.now() / 1000 + delaySec,
        hz: 6.2 + index * 0.9,
      },
    ];
    this.run();
  }

  private placeOf(index: number): number {
    const room = this.height - PADDING_PX * 2;
    return PADDING_PX + (room * index) / (STRING_COUNT - 1);
  }

  private run(): void {
    if (this.frame !== 0) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const now = performance.now() / 1000;
      this.vibrations = this.vibrations.map((list) =>
        list.filter((vibration) => isRinging(vibration, now)),
      );
      this.draw(now);
      if (this.vibrations.some((list) => list.length > 0)) this.run();
    });
  }

  private draw(now: number): void {
    const { context, palette, width, height } = this;
    if (!context || !palette) return;
    context.clearRect(0, 0, width, height);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    this.vibrations.forEach((list, index) => {
      for (const trail of list.length > 0 ? TRAILS : TRAILS.slice(-1)) {
        const shape = new Float64Array(STRING_POINTS);
        for (const vibration of list) {
          addVibration(shape, vibration, now - trail.delay);
        }
        strokeString(context, shape, {
          base: this.placeOf(index),
          width,
          color: palette.strings[index] ?? '#ff6a3d',
          core: palette.core,
          gauge: 2.1 - index * 0.24,
          alpha: trail.alpha,
          glow: 0.85,
          flash: 0,
          hasHalo: trail.delay === 0,
        });
      }
    });
  }
}

export function StringsDemo() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stringsRef = useRef<StrummingStrings | null>(null);
  const lastRef = useRef<{ y: number; time: number } | null>(null);
  const isCalm = useReducedMotion() ?? false;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const strings = new StrummingStrings(canvas, isCalm);
    stringsRef.current = strings;
    const observer = new ResizeObserver(() => {
      strings.resize();
    });
    observer.observe(canvas);
    const timer = setTimeout(() => {
      strings.strum();
    }, 900);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      strings.destroy();
      stringsRef.current = null;
    };
  }, [isCalm]);

  const follow = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const y = event.clientY - box.top;
    const last = lastRef.current;
    lastRef.current = { y, time: event.timeStamp };
    if (!last) return;
    const elapsed = Math.max(1, event.timeStamp - last.time);
    const speed = Math.min(1, Math.abs(y - last.y) / elapsed);
    if (
      stringsRef.current?.cross(last.y, y, event.clientX - box.left, speed) &&
      event.pointerType === 'touch'
    ) {
      triggerHapticFeedback(6);
    }
  };
  const forget = () => {
    lastRef.current = null;
  };

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="nw-strings touch-none"
      onPointerDown={follow}
      onPointerMove={follow}
      onPointerUp={(event) => {
        if (event.pointerType === 'touch') forget();
      }}
      onPointerLeave={forget}
      onPointerCancel={forget}
    />
  );
}
