import { useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';

/**
 * Audio-Puls: Eine einzige Animationsschleife liest das Spektrum des
 * laufenden Titels und verteilt drei geglättete Werte als CSS-Variablen an
 * die ganze Oberfläche:
 *
 *   --st-level  Gesamtpegel 0–1
 *   --st-bass   Tiefenanteil 0–1
 *   --st-beat   Schlag-Hüllkurve 0–1 (springt bei einem Bass-Schlag hoch, fällt dann ab)
 *
 * So reagieren Aura, Cover und Leiste gemeinsam auf dasselbe Signal, ohne dass
 * jede Komponente eine eigene Schleife startet.
 */
export interface AudioPulseState {
  level: number;
  bass: number;
  beat: number;
  /** Gleitender Mittelwert des Basses, Referenz für die Schlagerkennung. */
  bassAverage: number;
}

export const SILENT_PULSE: AudioPulseState = {
  level: 0,
  bass: 0,
  beat: 0,
  bassAverage: 0,
};

const ATTACK = 0.55;
const RELEASE = 0.12;
const BEAT_DECAY = 0.86;
const BEAT_THRESHOLD = 1.28;
const BASS_AVERAGE_RATE = 0.04;

function follow(previous: number, target: number): number {
  const rate = target > previous ? ATTACK : RELEASE;
  return previous + (target - previous) * rate;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Ein Schritt der Puls-Berechnung aus einem Spektrum (Werte 0–1, tiefe
 * Frequenzen zuerst). Rein und deterministisch, damit sie testbar ist.
 */
export function computeAudioPulse(
  bars: ArrayLike<number>,
  previous: AudioPulseState,
  gain = 1,
): AudioPulseState {
  const count = bars.length;
  if (count === 0) {
    return {
      level: follow(previous.level, 0),
      bass: follow(previous.bass, 0),
      beat: previous.beat * BEAT_DECAY,
      bassAverage: previous.bassAverage * (1 - BASS_AVERAGE_RATE),
    };
  }
  const bassCount = Math.max(1, Math.floor(count / 4));
  let total = 0;
  let bassTotal = 0;
  for (let i = 0; i < count; i += 1) {
    const value = clamp01(Number(bars[i] ?? 0));
    total += value;
    if (i < bassCount) bassTotal += value;
  }
  const safeGain = Math.max(0, Number.isFinite(gain) ? gain : 1);
  const rawLevel = clamp01((total / count) * 1.6 * safeGain);
  const rawBass = clamp01((bassTotal / bassCount) * safeGain);

  const bassAverage =
    previous.bassAverage + (rawBass - previous.bassAverage) * BASS_AVERAGE_RATE;
  const isBeat =
    rawBass > 0.18 && rawBass > Math.max(0.05, bassAverage) * BEAT_THRESHOLD;
  const beat = isBeat
    ? Math.max(previous.beat * BEAT_DECAY, clamp01(rawBass * 1.1))
    : previous.beat * BEAT_DECAY;

  return {
    level: follow(previous.level, rawLevel),
    bass: follow(previous.bass, rawBass),
    beat: clamp01(beat),
    bassAverage,
  };
}

/**
 * Ruhiges „Atmen“, wenn ein Titel läuft, das Gerät aber kein Spektrum liefert
 * (z. B. iOS-Hintergrundmodus ohne Web Audio). So wirkt die Oberfläche nie tot.
 */
export function syntheticBreath(timeMs: number): AudioPulseState {
  const phase = (timeMs / 1000) * Math.PI * 2;
  const level = 0.22 + 0.08 * Math.sin(phase / 3.2);
  const bass = 0.18 + 0.06 * Math.sin(phase / 2.1 + 1);
  return { level, bass, beat: 0, bassAverage: bass };
}

export interface Tempo {
  bpm: number;
  /** Erster hörbarer Schlag ab Titelanfang. */
  firstBeatSec: number;
}

/**
 * Puls aus dem gemessenen Tempo des Titels. Ohne Filter läuft die Musik direkt
 * zum Lautsprecher und es gibt kein Spektrum; der Takt stimmt trotzdem.
 */
export function tempoPulse(
  positionSec: number,
  { bpm, firstBeatSec }: Tempo,
): AudioPulseState {
  const beats = ((positionSec - firstBeatSec) * bpm) / 60;
  if (!Number.isFinite(beats) || beats < 0) return SILENT_PULSE;
  const hit = Math.exp(-(beats % 1) * 4.2);
  const bass = 0.16 + 0.34 * hit;
  return { level: 0.24 + 0.12 * hit, bass, beat: 0.8 * hit, bassAverage: bass };
}

function writePulse(target: HTMLElement, pulse: AudioPulseState): void {
  target.style.setProperty('--st-level', pulse.level.toFixed(3));
  target.style.setProperty('--st-bass', pulse.bass.toFixed(3));
  target.style.setProperty('--st-beat', pulse.beat.toFixed(3));
}

/** Aktueller Wert einer Puls-Variable, für Zeichenflächen. */
export function readPulse(
  name: '--st-level' | '--st-bass' | '--st-beat',
): number {
  return Number(document.documentElement.style.getPropertyValue(name)) || 0;
}

export interface UseAudioPulseOptions {
  sampleSpectrumBars: (barCount?: number) => Float32Array;
  isPlaying: boolean;
  /** Reaktionsstärke der aktiven Filterwelt. */
  gain: number;
  /** Gemessener Takt des Titels, falls er einen klaren Puls hat. */
  tempo: Tempo | null;
  getPositionSec: () => number;
}

export function useAudioPulse({
  sampleSpectrumBars,
  isPlaying,
  gain,
  tempo,
  getPositionSec,
}: UseAudioPulseOptions): void {
  const stateRef = useRef<AudioPulseState>(SILENT_PULSE);
  const sampleRef = useRef(sampleSpectrumBars);
  const gainRef = useRef(gain);
  sampleRef.current = sampleSpectrumBars;
  gainRef.current = gain;
  const tempoRef = useRef(tempo);
  tempoRef.current = tempo;
  const positionRef = useRef(getPositionSec);
  positionRef.current = getPositionSec;

  const prefersReducedMotion = useReducedMotion() ?? false;

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const root = document.documentElement;

    if (!isPlaying || prefersReducedMotion) {
      stateRef.current = SILENT_PULSE;
      writePulse(root, SILENT_PULSE);
      return undefined;
    }

    let frame = 0;
    let silentFrames = 0;
    const tick = (time: number) => {
      frame = window.requestAnimationFrame(tick);
      if (document.hidden) return;
      const bars = sampleRef.current(16);
      let energy = 0;
      for (const value of bars) energy += value;
      silentFrames = energy > 0.001 ? 0 : silentFrames + 1;
      const next =
        silentFrames > 45
          ? tempoRef.current
            ? tempoPulse(positionRef.current(), tempoRef.current)
            : syntheticBreath(time)
          : computeAudioPulse(bars, stateRef.current, gainRef.current);
      stateRef.current = next;
      writePulse(root, next);
    };
    frame = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(frame);
      writePulse(root, SILENT_PULSE);
    };
  }, [isPlaying, prefersReducedMotion]);
}
