/** Wo die KI für Playlists läuft und mit welchem Modell; Rahmen und Hauptprozess teilen es. */

export type AiPlace = 'server' | 'here';

export const AI_MODEL_IDS = [
  'qwen-4b',
  'gemma-e2b',
  'gemma-e4b',
  'gemma-12b',
] as const;
export type AiModelId = (typeof AI_MODEL_IDS)[number];

export interface AiModel {
  id: AiModelId;
  /** So heißt die Stufe, das Modell steht klein darunter. */
  level: string;
  name: string;
  text: string;
  bytes: number;
  /** Arbeitsspeicher des Rechners in GB: darunter geht es nicht … */
  leastMemory: number;
  /** … und ab hier ohne Gedränge. */
  goodMemory: number;
}

export const AI_MODELS: readonly AiModel[] = [
  {
    id: 'qwen-4b',
    level: 'Leicht',
    name: 'Qwen 3 4B',
    text: 'Der kleinste Download. Versteht klare Wünsche gut, bei Stimmungen rät es öfter.',
    bytes: 2_497_281_120,
    leastMemory: 7,
    goodMemory: 11,
  },
  {
    id: 'gemma-e2b',
    level: 'Empfohlen',
    name: 'Gemma 4 E2B',
    text: 'Schnell und erstaunlich gut mit Musik. Damit bist du fast immer richtig.',
    bytes: 2_841_481_184,
    leastMemory: 7,
    goodMemory: 11,
  },
  {
    id: 'gemma-e4b',
    level: 'Stark',
    name: 'Gemma 4 E4B',
    text: 'Hört genauer hin und behält auch lange Sätze im Blick. Braucht etwas mehr Zeit.',
    bytes: 4_590_807_392,
    leastMemory: 11,
    goodMemory: 15,
  },
  {
    id: 'gemma-12b',
    level: 'Sehr stark',
    name: 'Gemma 4 12B',
    text: 'Das klügste der vier. Macht Spaß mit einer guten Grafikkarte, sonst dauert es.',
    bytes: 7_219_673_216,
    leastMemory: 15,
    goodMemory: 23,
  },
];

export function isAiModelId(value: unknown): value is AiModelId {
  return (AI_MODEL_IDS as readonly unknown[]).includes(value);
}

export function findAiModel(id: AiModelId): AiModel {
  const model = AI_MODELS.find((item) => item.id === id);
  if (!model) throw new RangeError(id);
  return model;
}

/** Passt ein Modell zum Speicher dieses Rechners? */
export type AiFit = 'good' | 'tight' | 'no';

export function fitOf(model: AiModel, memoryBytes: number): AiFit {
  const memory = memoryBytes / 2 ** 30;
  if (memory >= model.goodMemory) return 'good';
  return memory >= model.leastMemory ? 'tight' : 'no';
}

export interface AiDownload {
  model: AiModelId;
  /** Zusammen mit der Engine, solange die noch fehlt. */
  loaded: number;
  total: number;
  bytesPerSecond: number;
}

/** `waking`: Das Modell kommt gerade in den Speicher, das dauert Sekunden. */
export type AiMind = 'asleep' | 'waking' | 'awake' | 'thinking';

export interface AiState {
  place: AiPlace;
  /** Das Modell, das hier denkt, sobald `place` das will. */
  model: AiModelId;
  memoryBytes: number;
  installed: AiModelId[];
  /** Angefangen und unterbrochen: 0 bis 1 je Modell. */
  begun: Partial<Record<AiModelId, number>>;
  download: AiDownload | null;
  mind: AiMind;
  problem: string | null;
}
