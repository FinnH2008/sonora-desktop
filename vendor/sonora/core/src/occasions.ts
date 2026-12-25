import { z } from 'zod';
import { TrackSchema } from './domain.js';

export const OccasionIdSchema = z.enum([
  'weihnachten',
  'silvester',
  'geburtstag',
  'karneval',
  'valentinstag',
  'halloween',
]);
export type OccasionId = z.infer<typeof OccasionIdSchema>;

type Range = readonly [min: number, max: number];

/** Klangwerte von 0 bis 1, wie sie die Analyse misst. */
export interface SoundRange {
  energy?: Range;
  danceability?: Range;
  valence?: Range;
  acousticness?: Range;
}

/** Musik, die ein Fest verlängert, ohne selbst davon zu handeln. */
export interface OccasionFiller {
  /** Wortanfänge im Genre. */
  genres: readonly string[];
  /** So klingt es genau richtig. */
  sound: SoundRange;
  /** Und so passt es noch, wenn sonst zu wenig da ist. */
  looseSound: SoundRange;
}

export interface Occasion {
  id: OccasionId;
  name: string;
  description: string;
  /** Wortanfänge in Titel und Genre. Mehrere Wörter gelten als feste Folge. */
  words: readonly string[];
  /** Wortanfänge nur im Genre: „Holiday“ heißt auch ein Lied von Madonna. */
  genres: readonly string[];
  /** Zählt der Albumname mit? Ein Weihnachtsalbum passt ganz, „Ghost“ nicht. */
  matchesAlbum: boolean;
  /** Wortanfänge in Künstlernamen. */
  artists: readonly string[];
  /** Eine Party läuft auch ganz ohne passende Liedtitel. */
  isParty: boolean;
  filler: OccasionFiller;
}

const DANCE: OccasionFiller = {
  genres: [
    'dance',
    'disco',
    'party',
    'house',
    'eurodance',
    'electro',
    'funk',
    'edm',
    'club',
    'schlager',
  ],
  sound: { energy: [0.6, 1], danceability: [0.58, 1] },
  looseSound: { energy: [0.5, 1], danceability: [0.48, 1] },
};
const COSY: OccasionFiller = {
  genres: [
    'jazz',
    'swing',
    'soul',
    'gospel',
    'classical',
    'klassik',
    'acoustic',
    'easy listening',
    'singer songwriter',
    'choral',
    'vocal',
  ],
  sound: { energy: [0, 0.5], acousticness: [0.5, 1] },
  looseSound: { energy: [0, 0.62], acousticness: [0.38, 1] },
};
const ROMANTIC: OccasionFiller = {
  genres: [
    'soul',
    'r b',
    'rnb',
    'ballad',
    'soft rock',
    'bossa nova',
    'jazz',
    'singer songwriter',
    'chanson',
  ],
  sound: { energy: [0, 0.6], valence: [0.45, 1] },
  looseSound: { energy: [0, 0.7] },
};
const DARK: OccasionFiller = {
  genres: [
    'gothic',
    'goth',
    'darkwave',
    'dark',
    'industrial',
    'horror',
    'metal',
    'post punk',
  ],
  sound: { valence: [0, 0.4], energy: [0.55, 1] },
  looseSound: { valence: [0, 0.48], energy: [0.4, 1] },
};

/** Gesprochenes gehört in keine Festmusik, auch nicht „TKKG feiert Advent“. */
export const SPOKEN_GENRES = [
  'hörspiel',
  'hörbuch',
  'audiobook',
  'podcast',
  'speech',
  'spoken',
  'comedy',
  'kabarett',
] as const;

export const OCCASIONS: readonly Occasion[] = [
  {
    id: 'weihnachten',
    name: 'Weihnachten',
    description: 'Alles, was nach Plätzchen und Kerzen klingt.',
    words: [
      'christmas',
      'xmas',
      'weihnacht',
      'heiligabend',
      'adventszeit',
      'nikolaus',
      'santa claus',
      'santa baby',
      'jingle bell',
      'silent night',
      'stille nacht',
      'holy night',
      'heilige nacht',
      'tannenbaum',
      'winter wonderland',
      'let it snow',
      'little drummer boy',
      'sleigh ride',
      'mistletoe',
      'joy to the world',
      'deck the halls',
      'o du frohliche',
      'ihr kinderlein kommet',
      'leise rieselt',
      'schneeflockchen',
      'kling glockchen',
      'morgen kinder',
      'fairytale of new york',
      'nutcracker',
      'nussknacker',
      'christkind',
      'knecht ruprecht',
      'first noel',
      'papa noel',
      'joyeux noel',
      'navidad',
      'natale',
      'yuletide',
      'jingle all the way',
      'rudolph',
      'little saint nick',
      'santa tell me',
      'santa s coming',
      'here comes santa',
      'hey santa',
      'dear santa',
      'underneath the tree',
      'snowman',
      'winterwunderland',
      'it s the most wonderful time',
      'happy holiday',
      'holidays are coming',
      'wonderful dream',
      'chestnuts roasting',
      'baby it s cold outside',
      'silver bells',
      'carol of the bells',
      'ding dong merrily',
      'come all ye faithful',
      'hark the herald',
      'god rest ye merry',
      'bethlehem',
      'we three kings',
      'away in a manger',
      'what child is this',
      'angels we have heard',
      'in the bleak midwinter',
      'twelve days',
      'mary s boy child',
      'stop the cavalry',
      'a spaceman came travelling',
      'alle jahre wieder',
      'süßer die glocken',
      'es ist ein ros',
      'lasst uns froh und munter',
      'laßt uns froh und munter',
      'in dulci jubilo',
      'vom himmel hoch',
      'macht hoch die tür',
      'maria durch ein dornwald',
      'sind die lichter angezündet',
      'drei haselnüsse',
      'küss mich halt mich lieb mich',
    ],
    genres: ['holiday', 'carols'],
    matchesAlbum: true,
    artists: [],
    isParty: false,
    filler: COSY,
  },
  {
    id: 'silvester',
    name: 'Silvester',
    description: 'Tanzen bis Mitternacht und gut ins neue Jahr.',
    words: [
      'new year',
      'neujahr',
      'neues jahr',
      'silvester',
      'auld lang syne',
      'celebration',
      'firework',
      'feuerwerk',
      '1999',
      'guten rutsch',
      'countdown',
      'celebrate',
      'one more time',
      'i gotta feeling',
      'time of my life',
      'tage wie diese',
      'dinner for one',
    ],
    genres: [],
    matchesAlbum: false,
    artists: [],
    isParty: true,
    filler: DANCE,
  },
  {
    id: 'geburtstag',
    name: 'Geburtstag',
    description: 'Ein Ständchen und danach gute Laune.',
    words: [
      'birthday',
      'geburtstag',
      'cumpleaños',
      'wie schön dass du geboren',
      'wie schön daß du geboren',
      'hoch soll er leben',
      'hoch soll sie leben',
      'viel glück und viel segen',
      'forever young',
    ],
    genres: [],
    matchesAlbum: false,
    artists: [],
    isParty: true,
    filler: DANCE,
  },
  {
    id: 'karneval',
    name: 'Karneval',
    description: 'Schunkeln, Schlager und kölsche Töne.',
    words: [
      'karneval',
      'fasching',
      'fastnacht',
      'schlager',
      'apres ski',
      'mallorca',
      'ballermann',
      'alaaf',
      'helau',
      'viva colonia',
      'polonase',
      'humba',
      'kölle',
      'kölsch',
      'narrhalla',
      'schunkel',
      'ententanz',
      'cowboy und indianer',
      'schatzi schenk mir',
      'cordula grün',
      'johnny däpp',
      'schwarze natascha',
    ],
    genres: ['volksmusik'],
    matchesAlbum: true,
    artists: [
      'hohner',
      'black fooss',
      'brings',
      'kasalla',
      'cat ballou',
      'querbeat',
      'paveier',
      'klüngelköpp',
      'domstürmer',
      'miljö',
    ],
    isParty: false,
    filler: DANCE,
  },
  {
    id: 'valentinstag',
    name: 'Valentinstag',
    description: 'Liebeslieder für zwei.',
    words: [
      'valentine',
      'love song',
      'love you',
      'love me',
      'my love',
      'your love',
      'in love',
      'power of love',
      'liebe',
      'je t aime',
      'ti amo',
      'mon amour',
      'kiss me',
      'endless love',
      'always love',
      'amore',
      'unchained melody',
      'you are so beautiful',
      'just the way you are',
      'liebling',
      'mein schatz',
    ],
    genres: ['love', 'romantic'],
    matchesAlbum: false,
    artists: [],
    isParty: false,
    filler: ROMANTIC,
  },
  {
    id: 'halloween',
    name: 'Halloween',
    description: 'Monster, Geister und schaurige Melodien.',
    words: [
      'halloween',
      'thriller',
      'monster',
      'zombie',
      'ghost',
      'geister',
      'vampir',
      'witch',
      'hexe',
      'nightmare',
      'haunted',
      'spooky',
      'werewolf',
      'werwolf',
      'dracula',
      'frankenstein',
      'graveyard',
      'gespenst',
      'dämon',
      'demon',
      'devil',
      'teufel',
      'friedhof',
      'skeleton',
      'skelett',
      'bad moon rising',
      'addams family',
      'hells bells',
      'highway to hell',
      'time warp',
      'superstition',
      'somebody s watching me',
      'black magic',
      'psycho killer',
    ],
    genres: [],
    matchesAlbum: false,
    artists: [],
    isParty: false,
    filler: DARK,
  },
];

export function getOccasion(id: OccasionId): Occasion | undefined {
  return OCCASIONS.find((occasion) => occasion.id === id);
}

/** Ostersonntag nach der gregorianischen Osterformel. */
function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d =
    (19 * a +
      b -
      Math.floor(b / 4) -
      Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) +
      15) %
    30;
  const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - (c % 4)) % 7;
  const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
  return new Date(year, Math.floor(f / 31) - 1, (f % 31) + 1);
}

/** Welches Fest an diesem Tag ansteht, in der Zeitzone des Geräts. */
export function occasionOn(date: Date): OccasionId | null {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (month === 12) return day <= 26 ? 'weihnachten' : 'silvester';
  if (month === 1 && day === 1) return 'silvester';
  if (month === 2 && day >= 13 && day <= 14) return 'valentinstag';
  if (month === 10 && day >= 25) return 'halloween';
  if (month === 11 && day === 11) return 'karneval';
  // Von Weiberfastnacht bis Karnevalsdienstag.
  const easter = easterSunday(date.getFullYear());
  const daysToEaster = Math.round(
    (Date.UTC(easter.getFullYear(), easter.getMonth(), easter.getDate()) -
      Date.UTC(date.getFullYear(), date.getMonth(), day)) /
      86_400_000,
  );
  return daysToEaster >= 47 && daysToEaster <= 52 ? 'karneval' : null;
}

function toWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function containsPhrase(text: string, phrases: readonly string[]): boolean {
  const words = toWords(text);
  return phrases.some((phrase) => {
    const wanted = toWords(phrase);
    return words.some((_, start) =>
      wanted.every((part, index) => {
        const word = words[start + index];
        if (word === undefined) return false;
        return index === wanted.length - 1
          ? word.startsWith(part)
          : word === part;
      }),
    );
  });
}

function containsAny(
  texts: readonly string[],
  phrases: readonly string[],
): boolean {
  return texts.some((text) => containsPhrase(text, phrases));
}

const SOUND_KEYS = [
  'energy',
  'danceability',
  'valence',
  'acousticness',
] as const;

/** Die verlangten Klangwerte als Liste, in fester Reihenfolge. */
export function soundLimits(sound: SoundRange) {
  return SOUND_KEYS.flatMap((key) => {
    const range = sound[key];
    return range ? [{ key, min: range[0], max: range[1] }] : [];
  });
}

type SoundValues = Readonly<
  Partial<Record<(typeof SOUND_KEYS)[number], number | null>>
>;

function soundsLike(sound: SoundRange, values: SoundValues): boolean {
  return soundLimits(sound).every(({ key, min, max }) => {
    const value = values[key];
    return typeof value === 'number' && value >= min && value <= max;
  });
}

/**
 * Wie gut ein Titel ein Fest verlängert: 3 am besten, 0 gar nicht. Dieselbe
 * Regel wie die Suche des Servers, für Geräte ohne Verbindung.
 */
export function rankOccasionFiller(
  occasion: Occasion,
  track: { genres: readonly string[]; sound: SoundValues | null },
): number {
  if (containsAny(track.genres, SPOKEN_GENRES)) return 0;
  const { genres, sound, looseSound } = occasion.filler;
  const bonus = containsAny(track.genres, genres) ? 1 : 0;
  if (!track.sound) return bonus * 2;
  if (soundsLike(sound, track.sound)) return 2 + bonus;
  return soundsLike(looseSound, track.sound) ? 1 + bonus : 0;
}

/** Dieselbe Regel wie die Suche des Servers, für Geräte ohne Verbindung. */
export function fitsOccasion(
  occasion: Occasion,
  track: {
    title: string;
    albumTitle: string;
    artistName: string;
    genres: readonly string[];
  },
): boolean {
  if (containsAny(track.genres, SPOKEN_GENRES)) return false;
  return (
    containsPhrase(track.title, occasion.words) ||
    containsAny(track.genres, [...occasion.words, ...occasion.genres]) ||
    (occasion.matchesAlbum &&
      containsPhrase(track.albumTitle, occasion.words)) ||
    containsPhrase(track.artistName, occasion.artists)
  );
}

export const OccasionSummarySchema = z.object({
  id: OccasionIdSchema,
  name: z.string(),
  description: z.string(),
  trackCount: z.number().int().nonnegative(),
  /** Titel, die wirklich vom Fest handeln. Fehlt bei älteren Servern. */
  matchCount: z.number().int().nonnegative().optional(),
});
export type OccasionSummary = z.infer<typeof OccasionSummarySchema>;

export const OccasionQuerySchema = z.object({
  libraryId: z.string().trim().min(1).optional(),
  /** Die wievielte Mischung des Tages; jede bringt andere Titel nach vorn. */
  mix: z.coerce.number().int().min(0).max(9999).default(0),
  /** `matches`: nur Titel, die vom Fest handeln, ohne Auffüllen. */
  only: z.enum(['matches']).optional(),
});

export const OccasionsResponseSchema = z.object({
  occasions: z.array(OccasionSummarySchema),
});
export type OccasionsResponse = z.infer<typeof OccasionsResponseSchema>;

export const OccasionDetailResponseSchema = z.object({
  occasion: OccasionSummarySchema,
  tracks: z.array(TrackSchema),
});
export type OccasionDetailResponse = z.infer<
  typeof OccasionDetailResponseSchema
>;
