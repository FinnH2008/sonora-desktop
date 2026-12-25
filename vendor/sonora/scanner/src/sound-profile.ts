/**
 * Klangmerkmale eines Titels: Klangfarbe, Rauschanteil, Anschläge und Puls.
 * Rein rechnerisch und ohne Vorwissen; was sie bedeuten, steht in
 * `sound-model.ts`. Die Lautstärke fehlt mit Absicht: Sie sagt mehr über das
 * Mastering als über die Musik.
 */
const FRAME = 1024;
const HOP = 512;
const BINS = FRAME / 2;
const MEL_BANDS = 26;
const CEPSTRA = 13;
const CONTRAST_EDGES_HZ = [0, 200, 400, 800, 1600, 3200, 8000] as const;
const FLOOR_DB = -100;

interface FourierPlan {
  reverse: Uint16Array;
  cos: Float64Array;
  sin: Float64Array;
  window: Float64Array;
}

let sharedPlan: FourierPlan | null = null;

function getPlan(): FourierPlan {
  if (sharedPlan) return sharedPlan;
  const reverse = new Uint16Array(FRAME);
  const bits = Math.log2(FRAME);
  const cos = new Float64Array(BINS);
  const sin = new Float64Array(BINS);
  const window = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i += 1) {
    let flipped = 0;
    for (let bit = 0; bit < bits; bit += 1) {
      if (i & (1 << bit)) flipped |= 1 << (bits - 1 - bit);
    }
    reverse[i] = flipped;
    window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1));
  }
  for (let i = 0; i < BINS; i += 1) {
    cos[i] = Math.cos((2 * Math.PI * i) / FRAME);
    sin[i] = Math.sin((2 * Math.PI * i) / FRAME);
  }
  sharedPlan = { reverse, cos, sin, window };
  return sharedPlan;
}

/** Leistungsspektrum eines Fensters ab `start`. */
function powerSpectrum(
  samples: Float32Array,
  start: number,
  plan: FourierPlan,
  re: Float64Array,
  im: Float64Array,
  power: Float64Array,
): void {
  for (let i = 0; i < FRAME; i += 1) {
    re[plan.reverse[i] ?? 0] =
      (samples[start + i] ?? 0) * (plan.window[i] ?? 0);
  }
  im.fill(0);
  for (let size = 2; size <= FRAME; size *= 2) {
    const half = size / 2;
    const step = FRAME / size;
    for (let base = 0; base < FRAME; base += size) {
      for (let k = 0; k < half; k += 1) {
        const a = base + k;
        const b = a + half;
        const wr = plan.cos[k * step] ?? 1;
        const wi = plan.sin[k * step] ?? 0;
        const br = re[b] ?? 0;
        const bi = im[b] ?? 0;
        const tr = br * wr + bi * wi;
        const ti = bi * wr - br * wi;
        const ar = re[a] ?? 0;
        const ai = im[a] ?? 0;
        re[b] = ar - tr;
        im[b] = ai - ti;
        re[a] = ar + tr;
        im[a] = ai + ti;
      }
    }
  }
  for (let i = 0; i < BINS; i += 1) {
    power[i] = ((re[i] ?? 0) ** 2 + (im[i] ?? 0) ** 2) / FRAME;
  }
}

const toMel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
const toHz = (mel: number) => 700 * (10 ** (mel / 2595) - 1);
const toDb = (power: number) =>
  Math.max(FLOOR_DB, 10 * Math.log10(power + 1e-10));

/** Dreieckfilter: für jedes Band die beteiligten Bins mit Gewicht. */
function buildMelFilters(
  sampleRate: number,
): { bin: number; weight: number }[][] {
  const top = toMel(sampleRate / 2);
  const low = toMel(30);
  const edges = Array.from({ length: MEL_BANDS + 2 }, (_, i) =>
    toHz(low + ((top - low) * i) / (MEL_BANDS + 1)),
  );
  const binHz = sampleRate / FRAME;
  return Array.from({ length: MEL_BANDS }, (_, band) => {
    const [from = 0, peak = 0, to = 0] = edges.slice(band, band + 3);
    const filter: { bin: number; weight: number }[] = [];
    for (let bin = 1; bin < BINS; bin += 1) {
      const hz = bin * binHz;
      if (hz <= from || hz >= to) continue;
      const weight =
        hz <= peak ? (hz - from) / (peak - from) : (to - hz) / (to - peak);
      filter.push({ bin, weight });
    }
    // Ganz unten sind die Bänder schmaler als ein Bin.
    return filter.length > 0
      ? filter
      : [{ bin: Math.max(1, Math.round(peak / binHz)), weight: 1 }];
  });
}

function mean(values: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) sum += values[i] ?? 0;
  return values.length === 0 ? 0 : sum / values.length;
}

function deviation(values: ArrayLike<number>, center = mean(values)): number {
  let sum = 0;
  for (let i = 0; i < values.length; i += 1) {
    sum += ((values[i] ?? 0) - center) ** 2;
  }
  return values.length === 0 ? 0 : Math.sqrt(sum / values.length);
}

/** Wie deutlich sich die Anschläge im Tempo zwischen 60 und 190 BPM wiederholen. */
function measurePulse(onsets: Float64Array, framesPerSecond: number): number {
  const center = mean(onsets);
  const energy = deviation(onsets, center) ** 2 * onsets.length;
  if (energy < 1e-9) return 0;
  const shortest = Math.floor((60 / 190) * framesPerSecond);
  const longest = Math.ceil((60 / 60) * framesPerSecond);
  let best = 0;
  for (let lag = shortest; lag <= longest; lag += 1) {
    let sum = 0;
    for (let i = lag; i < onsets.length; i += 1) {
      sum += ((onsets[i] ?? 0) - center) * ((onsets[i - lag] ?? 0) - center);
    }
    best = Math.max(best, sum / energy);
  }
  return best;
}

/** Namen der Merkmale in der Reihenfolge von `describeSound`. */
export const SOUND_FEATURE_NAMES: readonly string[] = [
  'flatness',
  'flatnessSpread',
  'centroid',
  'centroidSpread',
  'rolloff',
  'flux',
  'fluxSpread',
  'onsetRate',
  'pulse',
  'steadiness',
  ...Array.from({ length: CEPSTRA - 1 }, (_, i) => `cepstrum${String(i + 1)}`),
  ...Array.from({ length: CEPSTRA }, (_, i) => `cepstrumSpread${String(i)}`),
  ...Array.from(
    { length: CONTRAST_EDGES_HZ.length - 1 },
    (_, i) => `contrast${String(i)}`,
  ),
];

/** Misst die Klangmerkmale; `null`, wenn es zu kurz oder still ist. */
export function describeSound(
  samples: Float32Array,
  sampleRate: number,
): number[] | null {
  const frames = Math.floor((samples.length - FRAME) / HOP) + 1;
  if (frames < 30) return null;
  const plan = getPlan();
  const filters = buildMelFilters(sampleRate);
  const binHz = sampleRate / FRAME;
  const contrastBins = CONTRAST_EDGES_HZ.map((hz) =>
    Math.min(BINS, Math.max(1, Math.round(hz / binHz))),
  );
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  const power = new Float64Array(BINS);
  const logPower = new Float64Array(BINS);
  const previousLog = new Float64Array(BINS);
  const previousMel = new Float64Array(MEL_BANDS);
  const mel = new Float64Array(MEL_BANDS);

  const flatness = new Float64Array(frames);
  const centroid = new Float64Array(frames);
  const rolloff = new Float64Array(frames);
  const flux = new Float64Array(frames);
  const steadiness = new Float64Array(frames);
  const cepstra = Array.from(
    { length: CEPSTRA },
    () => new Float64Array(frames),
  );
  const contrasts = Array.from(
    { length: CONTRAST_EDGES_HZ.length - 1 },
    () => new Float64Array(frames),
  );
  let energy = 0;
  for (const value of samples) energy += value * value;
  const rms = Math.sqrt(energy / samples.length);
  if (rms < 1e-4) return null;

  for (let frame = 0; frame < frames; frame += 1) {
    powerSpectrum(samples, frame * HOP, plan, re, im, power);
    let total = 0;
    let logSum = 0;
    let weighted = 0;
    let alongTime = 0;
    let alongPitch = 0;
    for (let bin = 1; bin < BINS; bin += 1) {
      const value = power[bin] ?? 0;
      const db = toDb(value);
      total += value;
      logSum += db;
      weighted += value * bin;
      alongTime += Math.abs(db - (previousLog[bin] ?? db));
      if (bin > 1) alongPitch += Math.abs(db - (logPower[bin - 1] ?? db));
      logPower[bin] = db;
    }
    previousLog.set(logPower);
    const mid = total / (BINS - 1);
    flatness[frame] = logSum / (BINS - 1) - toDb(mid);
    centroid[frame] = Math.log2(
      ((weighted / (total + 1e-12)) * binHz) / 1000 + 0.05,
    );
    steadiness[frame] = alongTime / (alongPitch + 1);
    let gathered = 0;
    let edge = 1;
    while (edge < BINS && gathered < total * 0.85) {
      gathered += power[edge] ?? 0;
      edge += 1;
    }
    rolloff[frame] = Math.log2((edge * binHz) / 1000 + 0.05);

    let rise = 0;
    for (let band = 0; band < MEL_BANDS; band += 1) {
      let sum = 0;
      for (const { bin, weight } of filters[band] ?? []) {
        sum += (power[bin] ?? 0) * weight;
      }
      const db = Math.max(-60, toDb(sum));
      if (frame > 0) rise += Math.max(0, db - (previousMel[band] ?? db));
      mel[band] = db;
      previousMel[band] = db;
    }
    flux[frame] = rise / MEL_BANDS;
    for (let c = 0; c < CEPSTRA; c += 1) {
      let sum = 0;
      for (let band = 0; band < MEL_BANDS; band += 1) {
        sum +=
          (mel[band] ?? 0) * Math.cos((Math.PI * c * (band + 0.5)) / MEL_BANDS);
      }
      const line = cepstra[c];
      if (line) line[frame] = sum / MEL_BANDS;
    }
    contrasts.forEach((line, index) => {
      const part = logPower
        .slice(contrastBins[index], contrastBins[index + 1])
        .sort();
      const edgeCount = Math.max(1, Math.round(part.length * 0.2));
      line[frame] =
        mean(part.subarray(part.length - edgeCount)) -
        mean(part.subarray(0, edgeCount));
    });
  }

  const fluxMean = mean(flux);
  const fluxDeviation = deviation(flux, fluxMean);
  const framesPerSecond = sampleRate / HOP;
  let onsets = 0;
  for (let i = 1; i < frames - 1; i += 1) {
    const value = flux[i] ?? 0;
    if (
      value > fluxMean + fluxDeviation &&
      value >= (flux[i - 1] ?? 0) &&
      value > (flux[i + 1] ?? 0)
    ) {
      onsets += 1;
    }
  }
  return [
    mean(flatness),
    deviation(flatness),
    mean(centroid),
    deviation(centroid),
    mean(rolloff),
    fluxMean,
    fluxDeviation,
    (onsets * framesPerSecond) / frames,
    measurePulse(flux, framesPerSecond),
    mean(steadiness),
    ...cepstra.slice(1).map((line) => mean(line)),
    ...cepstra.map((line) => deviation(line)),
    ...contrasts.map((line) => mean(line)),
  ];
}
