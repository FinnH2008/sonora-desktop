import { MAX_AI_PLAYLIST_TRACKS, type Track } from '@sonora/core';
import { z } from 'zod';
import { findPhrases, normalizeForMatch, YEAR_HINT } from './ai-wish.js';

/**
 * Was sich auf Zuruf ändern lässt. Das Modell kreuzt nur an, was im Satz steht:
 * Müsste es für jede Eigenschaft „bleibt gleich“ schreiben, erfänden kleine
 * Modelle Änderungen, die niemand wollte.
 */
const MENU = {
  calmer: 'calmer music overall',
  stronger: 'more powerful, faster music overall',
  happier: 'happier mood',
  sadder: 'sadder mood',
  danceable: 'better for dancing',
  acoustic: 'more acoustic, handmade',
  electronic: 'more electronic',
  calm_end: 'the last songs become calmer',
  strong_end: 'starts calm and builds up',
  peak_middle: 'the climax is in the middle',
  shuffle: 'same songs in a new order',
  shorter: 'fewer songs',
  longer: 'more songs',
  start_over: 'the user dislikes the whole playlist and wants a different one',
} as const;
export type AiChangeName = keyof typeof MENU;
const ChangeNameSchema = z.enum(
  Object.keys(MENU) as [AiChangeName, ...AiChangeName[]],
);

const AnswerSchema = z.object({
  more: z.array(z.string()).max(8).default([]),
  without: z.array(z.string()).max(8).default([]),
  songs: z.number().int().nullable().default(null),
  minutes: z.number().int().nullable().default(null),
  yearFrom: z.number().int().nullable().default(null),
  yearTo: z.number().int().nullable().default(null),
  changes: z.array(ChangeNameSchema).max(8).default([]),
});
type ChangeAnswer = z.infer<typeof AnswerSchema>;

export interface AiChange extends ChangeAnswer {
  /** Genres oder Künstler, von denen weniger, aber nicht nichts laufen soll. */
  less: string[];
  /** „Nur noch Jazz“: `more` füllt die ganze Playlist. */
  isOnly: boolean;
}

const SWAP_HINT =
  /\b(?:mehr|weniger|ohne|keine?[nmrs]?|raus|rein|nur|statt|dafür|dazu|weg|lieber|more|less|fewer|without|no|only|add|remove)\b/i;
const LENGTH_HINT = /\d|stunde|minute|hour|zehn|zig\b|ßig\b/i;

const HELP: Readonly<Record<keyof ChangeAnswer, string>> = {
  more: 'genres or artists that are named in the request and should come in, else []',
  without:
    'genres or artists that are named in the request and should go, else []',
  songs: 'number of songs, only if the request names one, else null',
  minutes: 'playing time in minutes, only if the request names one, else null',
  yearFrom: 'first year of the wanted time ("90er": 1990) or null',
  yearTo: 'last year of the wanted time ("90er": 1999) or null',
  changes: [
    'what else the request asks for, only from this list:',
    ...Object.entries(MENU).map(([name, help]) => `  "${name}": ${help}`),
    '  [] if the request only names genres, artists, years or numbers',
  ].join('\n'),
};

export interface ChangeForm {
  help: string;
  /** Die Antwort darf nur nennen, was es in der Mediathek gibt. */
  schema: z.ZodType;
  /** Ob das Modell die Genres der Mediathek kennen muss. */
  needsGenres: boolean;
}

export function buildChangeForm(
  message: string,
  names: { genres: readonly string[]; artistNames: readonly string[] },
): ChangeForm {
  const shape: Record<string, z.ZodType> = {};
  const words = [...new Set([...names.artistNames, ...names.genres])];
  const isAboutNames =
    words.length > 0 &&
    (SWAP_HINT.test(message) ||
      names.artistNames.length > 0 ||
      findPhrases(message, names.genres).length > 0);
  if (isAboutNames) {
    shape['more'] = z.array(z.enum(words)).max(5);
    shape['without'] = z.array(z.enum(words)).max(5);
  }
  if (LENGTH_HINT.test(message)) {
    shape['songs'] = z.number().int().min(1).max(500).nullable();
    shape['minutes'] = z.number().int().min(1).max(3000).nullable();
  }
  if (YEAR_HINT.test(message)) {
    shape['yearFrom'] = z.number().int().min(1800).max(2100).nullable();
    shape['yearTo'] = z.number().int().min(1800).max(2100).nullable();
  }
  shape['changes'] = z.array(ChangeNameSchema).max(4);
  return {
    help: Object.keys(shape)
      .map((key) => `- ${key}: ${HELP[key as keyof ChangeAnswer]}`)
      .join('\n'),
    schema: z.object(shape),
    needsGenres: isAboutNames,
  };
}

type Direction = 'more' | 'only' | 'less' | 'without';
/** Wörter, die sagen, was mit dem Namen daneben passieren soll. */
const CUES: Readonly<Record<string, Direction>> = {
  mehr: 'more',
  more: 'more',
  lieber: 'more',
  dazu: 'more',
  rein: 'more',
  add: 'more',
  nur: 'only',
  only: 'only',
  ausschließlich: 'only',
  weniger: 'less',
  less: 'less',
  fewer: 'less',
  viel: 'less',
  ohne: 'without',
  kein: 'without',
  keine: 'without',
  keinen: 'without',
  statt: 'without',
  anstatt: 'without',
  raus: 'without',
  weg: 'without',
  without: 'without',
  no: 'without',
  remove: 'without',
};
/** Diese Wörter stehen hinter dem Namen: „Adele raus“, „Jazz dazu“. */
const TRAILING_CUES = new Set(['raus', 'weg', 'rein', 'dazu']);
const CUE_REACH = 4;

/** Wie der Satz einen Namen meint, der wörtlich darin steht. */
function readDirection(message: string, name: string): Direction | null {
  const words = normalizeForMatch(message).split(' ');
  const parts = normalizeForMatch(name).split(' ');
  const start = words.findIndex((_, index) =>
    parts.every((part, step) => words[index + step] === part),
  );
  if (start < 0) return null;
  const end = start + parts.length - 1;
  for (let away = 1; away <= CUE_REACH; away += 1) {
    const after = words[end + away] ?? '';
    if (TRAILING_CUES.has(after)) return CUES[after] ?? null;
    const before = words[start - away] ?? '';
    const cue = TRAILING_CUES.has(before) ? undefined : CUES[before];
    // „so viel“ steht nur nach „nicht“ für weniger.
    if (cue && (before !== 'viel' || words.includes('nicht'))) return cue;
  }
  return 'more';
}

/** „Am Ende ruhiger“ meint den Schluss, nicht die ganze Playlist. */
const END_HINT = /\b(?:ende|schlu(?:ss|ß)|hinten|end|ausklang\w*)(?!\p{L})/iu;
const AT_THE_END: Partial<Record<AiChangeName, AiChangeName>> = {
  calmer: 'calm_end',
  stronger: 'strong_end',
};

/** Deutsche Wörter für Genres, die in Dateien meist englisch heißen. */
const GENRE_WORDS: readonly (readonly [RegExp, RegExp])[] = [
  [/film ?musik|kino/, /soundtrack|score|film/],
  [/klavier/, /piano/],
  [/volksmusik/, /folk|volks/],
  [/liedermacher/, /singer|songwriter/],
  [/kinderlied/, /child|kinder/],
];

/** „Klassik“ und „Classical“ haben dasselbe Gerüst aus Mitlauten. */
function skeletonOf(word: string): string {
  return word
    .replace(/sch/g, 's')
    .replace(/ck/g, 'k')
    .replace(/[cq]/g, 'k')
    .replace(/[aeiouyäöü]/g, '');
}

/** Ob der Satz dieses Genre meinen kann. Kleine Modelle raten sonst gern dazu. */
export function refersTo(message: string, genre: string): boolean {
  const text = normalizeForMatch(message);
  const name = normalizeForMatch(genre);
  if (
    GENRE_WORDS.some(([spoken, tag]) => spoken.test(text) && tag.test(name))
  ) {
    return true;
  }
  const words = text.split(' ');
  return name.split(' ').some((part) => {
    const skeleton = skeletonOf(part);
    // „Rock“ steckt in „rockiger“; „Soul“ und „soll“ sähen im Gerüst gleich aus.
    if (skeleton.length < 3) {
      return part.length >= 3 && words.some((word) => word.startsWith(part));
    }
    return words.some((word) => {
      const spoken = skeletonOf(word);
      const shared = Math.min(skeleton.length, spoken.length, 5);
      return (
        shared >= 3 && skeleton.slice(0, shared) === spoken.slice(0, shared)
      );
    });
  });
}

/**
 * Verstandene Änderung oder `null`, wenn die Antwort nicht zu gebrauchen ist.
 * Bei Namen, die wörtlich im Satz stehen, zählt der Satz und nicht das Modell.
 */
export function parseChange(
  answer: unknown,
  message: string,
  names: { genres: readonly string[]; artistNames: readonly string[] },
): AiChange | null {
  const parsed = AnswerSchema.safeParse(answer);
  if (!parsed.success) return null;
  const change = parsed.data;
  let { yearFrom, yearTo } = change;
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    [yearFrom, yearTo] = [yearTo, yearFrom];
  }
  const isYear = (year: number | null) =>
    year !== null && year >= 1800 && year <= 2100 ? year : null;

  const literal = [...names.artistNames, ...findPhrases(message, names.genres)];
  const lists: Record<Direction, string[]> = {
    more: [],
    only: [],
    less: [],
    without: [],
  };
  for (const name of literal) {
    const direction = readDirection(message, name);
    if (direction) lists[direction].push(name);
  }
  const isFree = (name: string) =>
    !literal.includes(name) && refersTo(message, name);
  // „Weniger elektronisch“ meint den Klang, nicht das Genre.
  const isSound = change.changes.some(
    (name) => name === 'acoustic' || name === 'electronic',
  );
  if (!isSound) {
    const isLess = /\b(?:weniger|less|fewer)\b/i.test(message);
    lists[isLess ? 'less' : 'without'].push(...change.without.filter(isFree));
    lists.more.push(
      ...change.more.filter(
        (name) => isFree(name) && !change.without.includes(name),
      ),
    );
  }
  return {
    ...change,
    more: [...new Set([...lists.only, ...lists.more])],
    less: [...new Set(lists.less)],
    without: [...new Set(lists.without)],
    isOnly: lists.only.length > 0,
    songs:
      change.songs !== null && change.songs > 0
        ? Math.min(change.songs, MAX_AI_PLAYLIST_TRACKS)
        : null,
    minutes:
      change.minutes !== null && change.minutes > 0 ? change.minutes : null,
    yearFrom: isYear(yearFrom),
    yearTo: isYear(yearTo),
    changes: [
      ...new Set(
        change.changes.map((name) =>
          END_HINT.test(message) ? (AT_THE_END[name] ?? name) : name,
        ),
      ),
    ],
  };
}

export function isEmptyChange(change: AiChange): boolean {
  return (
    change.changes.length === 0 &&
    change.more.length === 0 &&
    change.less.length === 0 &&
    change.without.length === 0 &&
    change.songs === null &&
    change.minutes === null &&
    change.yearFrom === null &&
    change.yearTo === null
  );
}

const REMOVE_HINT =
  /\b(?:raus|weg|ohne|entfern\w*|lösch\w*|streich\w*|tausch\w*|ersetz\w*|nicht|remove|drop|delete|replace|skip)\b/i;
const START_HINT =
  /\b(?:fang\w*|beginn\w*|start\w*|anfang\w*|zuerst|als erstes|open|first)\b/i;
const NUMBERED =
  /\b(?:nummer|nr\.?|titel|lied|song|track|stück)\s+(\d{1,3})\b/gi;
const ORDINALS = [
  'erst',
  'zweit',
  'dritt',
  'viert',
  'fünft',
  'sechst',
  'siebt',
  'acht',
  'neunt',
  'zehnt',
] as const;
const ORDINAL =
  /(?:^|[^\p{L}])(erst|zweit|dritt|viert|fünft|sechst|siebt|acht|neunt|zehnt|letzt)e[nrs]?\s+(?:titel|lied|song|track|stück)/giu;

/** „Song (Remastered)“ heißt im Gespräch nur „Song“. */
function spokenTitle(title: string): string {
  return title.replace(/(\S)\s*[([].*$/u, '$1').trim();
}

/**
 * Einzelne Titel, von denen der Satz spricht: „Nummer 3“, „das letzte Lied“ oder
 * der Name. Ein Name aus einem Wort zählt nur in gleicher Schreibweise, sonst
 * träfe „ruhiger“ das Lied „Ruhiger“.
 */
export function findNamedTracks(
  message: string,
  tracks: readonly Track[],
  /** Namen, die schon Künstler oder Genres meinen. */
  taken: readonly string[] = [],
): { drop: Set<string>; startId: string | null } {
  const found: Track[] = [];
  const add = (track: Track | undefined) => {
    if (track && !found.includes(track)) found.push(track);
  };
  for (const [, digits] of message.matchAll(NUMBERED)) {
    add(tracks[Number(digits) - 1]);
  }
  for (const [, word = ''] of message.matchAll(ORDINAL)) {
    const place = ORDINALS.findIndex((name) => name === word.toLowerCase());
    add(tracks.at(place));
  }
  const ignored = new Set(taken.map(normalizeForMatch));
  const text = ` ${normalizeForMatch(message)} `;
  for (const track of tracks) {
    const title = spokenTitle(track.title);
    const key = normalizeForMatch(title);
    if (key.length < 3 || ignored.has(key) || !text.includes(` ${key} `)) {
      continue;
    }
    if (key.includes(' ') || message.includes(title)) add(track);
  }
  if (REMOVE_HINT.test(message)) {
    return { drop: new Set(found.map(({ id }) => id)), startId: null };
  }
  const [first] = found;
  return {
    drop: new Set(),
    startId: first && START_HINT.test(message) ? first.id : null,
  };
}
