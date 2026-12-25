import { describeSound } from './sound-profile.js';

/**
 * Was die Klangmerkmale bedeuten: eine logistische Regression, geeicht an rund
 * 7900 Ausschnitten freier Musik aus dem Free Music Archive (Datensatz
 * `fma_small`, Defferrard u. a., 2017) mit Genres als Maßstab, etwa Folk gegen
 * Metal für „akustisch“. Hier stehen nur die Gewichte, keine Musik. Wie gut das
 * trifft und wie man neu eicht: docs/architecture/sound-model.md.
 *
 * Die Reihenfolge entspricht `SOUND_FEATURE_NAMES`.
 */
const MEAN: readonly number[] = [
  -22.62, 5.645, -0.9187, 0.6952, -0.4036, 1.538, 2.128, 2.916, 0.3838, 1.58,
  5.288, 0.226, 1.051, -0.00685, 0.2224, -0.03842, 0.1078, -0.0418, 0.06745,
  -0.05898, 0.05807, -0.07462, 4.949, 1.865, 1.383, 1.026, 0.8539, 0.7754,
  0.7069, 0.6553, 0.6278, 0.5976, 0.5697, 0.5539, 0.533, 30.15, 21.83, 24.83,
  24.14, 22.28, 24.38,
];
const SPREAD: readonly number[] = [
  8.041, 2.484, 0.69, 0.2997, 0.8351, 0.6002, 1.245, 0.755, 0.1911, 4.94, 2.615,
  1.558, 1.001, 0.8199, 0.6507, 0.5672, 0.5088, 0.4403, 0.416, 0.3607, 0.3381,
  0.3066, 2.46, 0.7505, 0.5269, 0.3497, 0.287, 0.2457, 0.2169, 0.2, 0.1914,
  0.185, 0.1769, 0.1795, 0.1762, 6.888, 4.692, 5.083, 4.674, 3.99, 4.741,
];

interface Rating {
  bias: number;
  weights: readonly number[];
}

const ACOUSTICNESS: Rating = {
  bias: -0.361,
  weights: [
    0.432, -0.436, 0.04, -0.451, 0.014, 0.107, 0.225, -0.051, -0.371, -0.064,
    0.43, 0.199, 0.161, -0.263, 0.258, -0.044, -0.241, 0.024, -0.212, -0.009,
    -0.214, -0.098, 0.44, -0.173, -0.118, 0.081, -0.143, 0.091, -0.204, -0.038,
    -0.146, -0.089, -0.003, 0.055, 0.251, 0.401, 0.026, 0.487, 0.281, 0.817,
    -0.042,
  ],
};
const ENERGY: Rating = {
  bias: 0.009,
  weights: [
    0.681, -0.032, -0.088, -0.044, 0.079, 0.535, -0.03, -0.175, 0.358, 0.035,
    -0.679, -0.101, 0.064, -0.058, -0.155, 0.072, -0.071, 0.232, 0.153, 0.06,
    -0.022, 0.02, -0.008, -0.109, 0.143, 0.122, -0.121, 0.094, -0.037, -0.06,
    -0.036, 0.081, -0.026, -0.039, 0.152, 0.17, 0.053, -0.253, -0.228, -0.129,
    0.171,
  ],
};
const DANCEABILITY: Rating = {
  bias: -0.048,
  weights: [
    0.843, 0.166, -0.399, 0.38, -0.17, 0.639, 0.102, -0.22, 0.611, -0.207,
    -0.363, -0.188, -0.151, -0.18, -0.092, -0.078, -0.123, 0.255, 0.265, 0.087,
    0.052, 0.049, -0.398, 0.018, 0.158, 0.084, 0.061, 0.231, -0.127, 0.027,
    -0.022, -0.01, -0.189, 0.031, 0.177, 0.131, 0.088, -0.112, 0.204, 0.052,
    -0.058,
  ],
};
const VALENCE: Rating = {
  bias: -0.14,
  weights: [
    1.045, -0.146, -0.262, 0.108, -0.131, 0.54, 0.158, -0.06, 0.493, -0.079,
    -0.31, -0.114, -0.042, -0.178, 0.057, 0.04, -0.285, 0.185, -0.026, 0.038,
    -0.075, -0.107, -0.034, -0.273, 0.165, 0.091, -0.072, 0.147, -0.108, 0.002,
    0.016, 0.01, -0.227, -0.013, 0.307, 0.288, -0.056, 0.063, 0.213, 0.426,
    0.079,
  ],
};

/** Ausreißer sollen nicht allein entscheiden. */
const MAX_DEVIATION = 4;

export interface SoundRatings {
  acousticness: number;
  energy: number;
  danceability: number;
  valence: number;
}

/** Bewertet Klang von 0 bis 1; `null`, wenn es zu kurz oder still ist. */
export function rateSound(
  samples: Float32Array,
  sampleRate: number,
): SoundRatings | null {
  const features = describeSound(samples, sampleRate);
  if (!features) return null;
  const relative = features.map((value, index) => {
    const deviation = (value - (MEAN[index] ?? 0)) / (SPREAD[index] ?? 1);
    return Math.max(-MAX_DEVIATION, Math.min(MAX_DEVIATION, deviation));
  });
  const rate = ({ bias, weights }: Rating) =>
    1 /
    (1 +
      Math.exp(
        -weights.reduce(
          (sum, weight, index) => sum + weight * (relative[index] ?? 0),
          bias,
        ),
      ));
  return {
    acousticness: rate(ACOUSTICNESS),
    energy: rate(ENERGY),
    danceability: rate(DANCEABILITY),
    valence: rate(VALENCE),
  };
}
