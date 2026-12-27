import { useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import {
  DATA_END,
  DATA_START,
  EDGE,
  HOLE,
  type Ring,
  ringAt,
} from './disc-geometry.js';
import { FRAGMENT, VERTEX } from './disc-shader.js';

/** Bis hier reicht das Bild, etwas über den Rand der Scheibe hinaus. */
export const REACH = 60.6;
const RING_STEPS = 2048;
const MAX_RATIO = 2;

export interface DiscLook {
  rings: readonly Ring[];
  hovered: number;
  /** Radius in mm, bis zu dem schon gebrannt ist. */
  burnt: number;
  /** Radius in mm; `null`, solange der Laser aus ist. */
  laser: number | null;
  /** Wie deutlich ungebrannte Titel zu sehen sind, 0 bis 1. */
  plan: number;
  /** Radius in mm, bis zu dem geplante Titel erscheinen. */
  reveal: number;
  isSpinning: boolean;
}

const UNIFORMS = [
  'reach',
  'room',
  'tilt',
  'lamp',
  'turn',
  'speed',
  'ringCount',
  'hovered',
  'hoverPower',
  'laser',
  'heat',
  'burnt',
  'plan',
  'reveal',
  'awake',
  'rings',
] as const;
type Uniform = (typeof UNIFORMS)[number];

function hexToRgb(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1), 16);
  return [(value >> 16) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

/** Übersetzt das Programm; `null`, wo die Grafikkarte nicht mitmacht. */
function prepare(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program));
    return null;
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 3, -1, -1, 3]),
    gl.STATIC_DRAW,
  );
  const place = gl.getAttribLocation(program, 'place');
  gl.enableVertexAttribArray(place);
  gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [name, value] of [
    [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
    [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ] as const) {
    gl.texParameteri(gl.TEXTURE_2D, name, value);
  }
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const at = Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
  ) as Record<Uniform, WebGLUniformLocation | null>;
  return { at };
}

function writeRings(gl: WebGL2RenderingContext, rings: readonly Ring[]): void {
  const pixels = new Float32Array(RING_STEPS * 2 * 4);
  for (let step = 0; step < RING_STEPS; step += 1) {
    const radius =
      DATA_START + ((step + 0.5) / RING_STEPS) * (DATA_END - DATA_START);
    const index = ringAt(rings, radius);
    const ring = rings[index];
    if (!ring) continue;
    pixels.set([...hexToRgb(ring.color), index + 1], step * 4);
    pixels.set([ring.from, ring.to, 0, 0], (RING_STEPS + step) * 4);
  }
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA32F,
    RING_STEPS,
    2,
    0,
    gl.RGBA,
    gl.FLOAT,
    pixels,
  );
}

/** Die Titel als einfache Farbringe, wenn es ohne Grafikkarte gehen muss. */
function paintRings({ rings, burnt, plan, laser }: DiscLook): string {
  const at = (radius: number) => `${((radius / 60) * 100).toFixed(2)}%`;
  const stops = rings.flatMap(({ from, to, color }) => {
    const isBurnt = burnt >= from;
    const strength = Math.round((isBurnt ? 0.8 : plan * 0.55) * 100);
    const tint = `color-mix(in srgb, ${color} ${String(strength)}%, transparent)`;
    const end = isBurnt ? Math.min(to, burnt) : to;
    return [
      `transparent ${at(from)}`,
      `${tint} ${at(from + 0.15)} ${at(end)}`,
      `transparent ${at(end)}`,
    ];
  });
  const layers = [
    laser === null
      ? null
      : `transparent ${at(laser - 1.6)}, #ff8a4d ${at(laser)}, transparent ${at(laser + 0.5)}`,
    stops.length > 0 ? stops.join(', ') : null,
  ].filter((layer) => layer !== null);
  return layers
    .map((layer) => `radial-gradient(closest-side, ${layer})`)
    .join(', ');
}

/** Nähert sich dem Ziel weich an, unabhängig von der Bildrate. */
function ease(from: number, to: number, seconds: number, pace: number): number {
  const next = to + (from - to) * Math.exp(-seconds * pace);
  return Math.abs(next - to) < 0.0005 ? to : next;
}

interface Scene {
  turn: number;
  speed: number;
  lampX: number;
  lampY: number;
  hoverPower: number;
  shownHover: number;
  heat: number;
  laser: number;
  burnt: number;
  plan: number;
  reveal: number;
  room: number;
  awake: number;
}

/**
 * Die CD von unten. Gezeichnet wird nur, solange sich etwas bewegt; liegt sie
 * still, kostet sie nichts.
 */
export function DiscSurface({
  look,
  onHover,
  onPick,
  className = '',
}: {
  look: DiscLook;
  onHover?: (index: number) => void;
  onPick?: (index: number) => void;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const lookRef = useRef(look);
  const wakeRef = useRef<() => void>(() => undefined);
  const [hasFailed, setFailed] = useState(false);
  const isStill = useReducedMotion() ?? false;

  useEffect(() => {
    lookRef.current = look;
    wakeRef.current();
  }, [look]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const gl = canvas?.getContext('webgl2', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      powerPreference: 'low-power',
    });
    const parts = gl ? prepare(gl) : null;
    if (!canvas || !gl || !parts) {
      setFailed(true);
      return;
    }
    const { at } = parts;
    const pointer = { x: -0.35, y: 0.5 };
    const isBright = () => {
      const near = canvas.closest('[data-theme]');
      return near?.getAttribute('data-theme') === 'light' ? 1 : 0;
    };
    const first = lookRef.current;
    const scene: Scene = {
      turn: 0.6,
      speed: 0,
      lampX: pointer.x,
      lampY: pointer.y,
      hoverPower: 0,
      shownHover: -1,
      heat: 0,
      laser: first.laser ?? DATA_START,
      burnt: first.burnt,
      plan: first.plan,
      reveal: isStill ? first.reveal : DATA_START,
      room: isBright(),
      awake: isStill ? 1 : 0,
    };
    let written: readonly Ring[] | null = null;
    let frame = 0;
    let before = 0;

    const draw = (now: number) => {
      frame = 0;
      const seconds =
        before === 0 ? 0.016 : Math.min(0.05, (now - before) / 1000);
      before = now;
      const { rings, hovered, burnt, laser, plan, reveal, isSpinning } =
        lookRef.current;
      if (rings !== written) {
        written = rings;
        writeRings(gl, rings);
      }
      const old = JSON.stringify(scene);
      const pace = isStill ? 1000 : 1;
      scene.speed = ease(scene.speed, isSpinning ? 1 : 0, seconds, 1.1 * pace);
      scene.turn =
        (scene.turn - (isStill ? 0 : scene.speed * seconds * 26)) %
        (Math.PI * 2);
      scene.lampX = ease(scene.lampX, pointer.x, seconds, 5 * pace);
      scene.lampY = ease(scene.lampY, pointer.y, seconds, 5 * pace);
      if (hovered >= 0) scene.shownHover = hovered;
      scene.hoverPower = ease(
        scene.hoverPower,
        hovered >= 0 ? 1 : 0,
        seconds,
        10 * pace,
      );
      scene.heat = ease(
        scene.heat,
        laser === null ? 0 : 1,
        seconds,
        2.4 * pace,
      );
      if (laser !== null)
        scene.laser = ease(scene.laser, laser, seconds, 3 * pace);
      scene.burnt = ease(scene.burnt, burnt, seconds, 3 * pace);
      scene.plan = ease(scene.plan, plan, seconds, 3.2 * pace);
      scene.reveal = ease(scene.reveal, reveal, seconds, 2.2 * pace);
      scene.room = ease(scene.room, isBright(), seconds, 2.6 * pace);
      scene.awake = ease(scene.awake, 1, seconds, 3 * pace);

      const size = Math.round(
        canvas.clientWidth * Math.min(MAX_RATIO, window.devicePixelRatio),
      );
      if (canvas.width !== size) {
        canvas.width = size;
        canvas.height = size;
        gl.viewport(0, 0, size, size);
      }
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(at.reach, REACH);
      gl.uniform1f(at.room, scene.room);
      gl.uniform2f(at.tilt, scene.lampY * 0.13, scene.lampX * 0.13);
      gl.uniform2f(at.lamp, scene.lampX, scene.lampY);
      gl.uniform1f(at.turn, scene.turn);
      gl.uniform1f(at.speed, scene.speed);
      gl.uniform1f(at.ringCount, rings.length);
      gl.uniform1f(at.hovered, scene.shownHover);
      gl.uniform1f(at.hoverPower, scene.hoverPower);
      gl.uniform1f(at.laser, scene.heat > 0 ? scene.laser : 0);
      gl.uniform1f(at.heat, scene.heat);
      gl.uniform1f(at.burnt, scene.burnt);
      gl.uniform1f(at.plan, scene.plan);
      gl.uniform1f(at.reveal, scene.reveal);
      gl.uniform1f(at.awake, scene.awake);
      gl.uniform1i(at.rings, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.parentElement?.style.setProperty(
        '--cd-turn',
        `${scene.turn.toFixed(4)}rad`,
      );
      if (JSON.stringify(scene) === old) before = 0;
      else wake();
    };
    const wake = () => {
      if (frame === 0 && !document.hidden) frame = requestAnimationFrame(draw);
    };
    wakeRef.current = wake;
    wake();

    const onMove = (event: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      const width = Math.max(1, box.width);
      pointer.x = Math.max(
        -1.2,
        Math.min(1.2, (event.clientX - box.left - width / 2) / width),
      );
      pointer.y = Math.max(
        -1.2,
        Math.min(1.2, (box.top + width / 2 - event.clientY) / width),
      );
      wake();
    };
    const size = new ResizeObserver(wake);
    size.observe(canvas);
    window.addEventListener('pointermove', onMove);
    document.addEventListener('visibilitychange', wake);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('visibilitychange', wake);
      wakeRef.current = () => undefined;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [isStill]);

  /** Der Titel unter dem Zeiger, sonst -1. */
  const find = (event: { clientX: number; clientY: number }): number => {
    const box = canvasRef.current?.getBoundingClientRect();
    if (!box) return -1;
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    return ringAt(look.rings, Math.hypot(x, y) * 2 * REACH);
  };

  return (
    <div className={`cd-disc ${className}`}>
      {hasFailed ? (
        <span className="cd-plain">
          <span style={{ backgroundImage: paintRings(look) }} />
        </span>
      ) : null}
      <canvas
        key={String(isStill)}
        ref={canvasRef}
        hidden={hasFailed}
        aria-hidden="true"
        onPointerMove={(event) => onHover?.(find(event))}
        onPointerLeave={() => onHover?.(-1)}
        onClick={(event) => {
          const index = find(event);
          if (index >= 0) onPick?.(index);
        }}
      />
      {/* Eingraviert im klaren Teil, dreht sich mit. */}
      <svg
        viewBox="-60.6 -60.6 121.2 121.2"
        className="cd-mark"
        aria-hidden="true"
      >
        <defs>
          <path id="cd-mark" d="M0 -13.2A13.2 13.2 0 1 1 -0.01 -13.2" />
        </defs>
        <text>
          <textPath href="#cd-mark" textLength="66">
            SONORA CD-R 80 MIN 700 MB
          </textPath>
        </text>
        <circle r={EDGE} fill="none" />
        <circle r={HOLE} fill="none" />
      </svg>
    </div>
  );
}
