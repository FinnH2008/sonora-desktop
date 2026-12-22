import { useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';

export type SonarMood = 'idle' | 'searching' | 'error' | 'found';

interface Ripple {
  bornAt: number;
  strength: number;
}

const RINGS = 7;
const RIPPLE_MS = 2200;
const SWEEP_MS = 3200;

/** Wohin der gefundene Server Nummer `index` auf den Ringen gehört. */
export function sonarSpot(index: number): { x: number; y: number } {
  const angle = -0.7 + index * 2.1;
  const radius = 0.27 + (index % 3) * 0.055;
  return {
    x: 0.5 + Math.cos(angle) * radius,
    y: 0.5 + Math.sin(angle) * radius,
  };
}

/**
 * Schallwellen, die von der Mitte ausgehen. Jeder Tastendruck schickt eine
 * hinaus (`pulse`), beim Suchen kreist ein Strahl, ein Fehler rauht sie auf.
 */
export function Sonar({ mood, pulse }: { mood: SonarMood; pulse: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const moodRef = useRef(mood);
  const ripples = useRef<Ripple[]>([]);
  const isStill = useReducedMotion() ?? false;

  useEffect(() => {
    moodRef.current = mood;
    if (mood !== 'idle') {
      ripples.current.push({ bornAt: performance.now(), strength: 1.6 });
    }
  }, [mood]);

  useEffect(() => {
    if (pulse === 0) return;
    ripples.current.push({ bornAt: performance.now(), strength: 0.9 });
    if (ripples.current.length > 14) ripples.current.shift();
  }, [pulse]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    let frame = 0;
    let roughness = 0;
    let sweep = 0;

    const draw = (now: number) => {
      const { clientWidth: width, clientHeight: height } = canvas;
      const scale = Math.min(2, window.devicePixelRatio);
      if (canvas.width !== Math.round(width * scale)) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
      }
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, height);
      const style = getComputedStyle(canvas);
      const accent = style.getPropertyValue('--st-accent').trim() || '#ff6a3d';
      const danger = style.getPropertyValue('--sn-danger').trim() || '#f0564a';
      const ink = style.color;
      const current = moodRef.current;
      roughness += ((current === 'error' ? 1 : 0) - roughness) * 0.07;
      sweep += ((current === 'searching' ? 1 : 0) - sweep) * 0.06;

      const cx = width / 2;
      const cy = height / 2;
      const reach = Math.min(width, height) * 0.48;
      const time = isStill ? 0 : now / 1000;

      const ring = (radius: number, wobble: number, seed: number) => {
        context.beginPath();
        for (let step = 0; step <= 140; step += 1) {
          const angle = (step / 140) * Math.PI * 2;
          const wave =
            Math.sin(angle * 5 + time * 0.8 + seed) * 0.5 +
            Math.sin(angle * 9 - time * 1.1 + seed * 2.3) * 0.3 +
            Math.sin(angle * 31 + time * 14 + seed) * roughness * 1.5;
          const r = Math.max(0, radius + wave * wobble);
          const x = cx + Math.cos(angle) * r;
          const y = cy + Math.sin(angle) * r;
          if (step === 0) context.moveTo(x, y);
          else context.lineTo(x, y);
        }
        context.closePath();
      };

      for (let index = 1; index <= RINGS; index += 1) {
        const share = index / RINGS;
        const breath = Math.sin(time * 0.9 - index * 0.7) * 0.012;
        ring(reach * (share + breath), 2 + share * 5, index);
        context.globalAlpha = 0.24 * (1.12 - share);
        context.strokeStyle = roughness > 0.3 ? danger : ink;
        context.lineWidth = 1;
        context.stroke();
      }

      if (sweep > 0.02) {
        const angle = ((now % SWEEP_MS) / SWEEP_MS) * Math.PI * 2;
        const cone = context.createConicGradient(angle, cx, cy);
        cone.addColorStop(0, 'transparent');
        cone.addColorStop(0.78, 'transparent');
        cone.addColorStop(1, accent);
        context.globalAlpha = 0.42 * sweep;
        context.fillStyle = cone;
        context.beginPath();
        context.arc(cx, cy, reach, 0, Math.PI * 2);
        context.fill();
      }

      ripples.current = ripples.current.filter(
        (ripple) => now - ripple.bornAt < RIPPLE_MS,
      );
      for (const { bornAt, strength } of ripples.current) {
        const age = Math.max(0, (now - bornAt) / RIPPLE_MS);
        const eased = 1 - (1 - age) ** 2.4;
        ring(reach * (0.14 + eased * 0.84), 3 + eased * 9 * strength, bornAt);
        context.globalAlpha = Math.min(1, 0.85 * strength) * (1 - age) ** 1.5;
        context.strokeStyle = roughness > 0.3 ? danger : accent;
        context.lineWidth = 2.6 * (1 - age) + 0.4;
        context.stroke();
      }
      context.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isStill]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 h-full w-full"
    />
  );
}
