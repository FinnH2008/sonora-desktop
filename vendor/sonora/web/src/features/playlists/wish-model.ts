export interface MoodAura {
  colors: readonly [string, string, string];
  /** Sekunden für eine Bewegung: ruhige Worte bewegen das Licht langsam. */
  speedSeconds: number;
  /** Was die KI beim Zuhören dazu sagt. */
  reply: string;
}

const DEFAULT_AURA: MoodAura = {
  colors: ['#8a2f5c', '#3a2a7a', '#5a2340'],
  speedSeconds: 11,
  reply: 'Beschreibe deinen Wunsch.',
};

const MOODS: readonly { words: RegExp; aura: MoodAura }[] = [
  {
    words: /regen|regner|herbst|melanchol|traurig|einsam|winter|kalt/,
    aura: {
      colors: ['#2c5f8a', '#26406e', '#4a7f91'],
      speedSeconds: 15,
      reply: 'Stimmung: regnerisch',
    },
  },
  {
    words: /treib|lauf|sport|party|tanz|energie|schnell|wild|power|club/,
    aura: {
      colors: ['#e0402a', '#c4247c', '#f08a24'],
      speedSeconds: 3.5,
      reply: 'Stimmung: energiegeladen',
    },
  },
  {
    words: /warm|akust|koch|gitarre|kamin|gemütlich|soul|kaffee/,
    aura: {
      colors: ['#c9772b', '#8f3d22', '#d9a441'],
      speedSeconds: 10,
      reply: 'Stimmung: gemütlich',
    },
  },
  {
    words: /sommer|sonne|strand|fröhlich|gute laune|morgen|frühling/,
    aura: {
      colors: ['#e8b03a', '#3aa38f', '#e87a4a'],
      speedSeconds: 7,
      reply: 'Stimmung: sonnig',
    },
  },
  {
    words: /nacht|dunkel|düster|traum|schlaf|ambient|weltraum/,
    aura: {
      colors: ['#3b2a8c', '#16245c', '#6a3a9c'],
      speedSeconds: 18,
      reply: 'Stimmung: nächtlich',
    },
  },
  {
    words: /ruhig|leise|klavier|sanft|entspann|konzentr|lernen/,
    aura: {
      colors: ['#3f7d74', '#2c4f7a', '#6a8f7a'],
      speedSeconds: 16,
      reply: 'Stimmung: ruhig',
    },
  },
];

/** Das Auge fliegt vom Wunsch ins Gespräch hinüber. */
export const EYE_LAYOUT_ID = 'wish-eye';

/** Licht zur Beschreibung. Das zuletzt genannte Stimmungswort bestimmt die Farbe. */
export function resolveMoodAura(text: string): MoodAura {
  const lower = text.toLowerCase();
  let best: { at: number; aura: MoodAura } | null = null;
  for (const mood of MOODS) {
    for (const match of lower.matchAll(new RegExp(mood.words, 'g'))) {
      if (!best || match.index > best.at) {
        best = { at: match.index, aura: mood.aura };
      }
    }
  }
  return best?.aura ?? DEFAULT_AURA;
}

/** Die Künstler im Wunsch, die es in der Mediathek gibt; der längste Name gewinnt. */
export function findKnownArtist(
  text: string,
  names: readonly string[],
): string | null {
  const lower = text.toLowerCase();
  let best: string | null = null;
  for (const name of names) {
    if (name.length < 3 || name.length <= (best?.length ?? 0)) continue;
    // Einzelne Wörter zählen nur genau so geschrieben: „Kiss“, nicht „kiss“.
    const isPhrase = name.includes(' ');
    const at = isPhrase
      ? lower.indexOf(name.toLowerCase())
      : text.indexOf(name);
    if (at < 0) continue;
    const around = `${text[at - 1] ?? ' '}${text[at + name.length] ?? ' '}`;
    if (/[\p{L}\p{N}]/u.test(around)) continue;
    best = name;
  }
  return best;
}

/** Kurze Antwort beim Tippen, damit man merkt, dass jemand zuhört. */
export function replyTo(text: string, artistNames: readonly string[]): string {
  if (text.trim().length < 3) return 'Beschreibe deinen Wunsch.';
  const artist = findKnownArtist(text, artistNames);
  return artist ? `Künstler erkannt: ${artist}` : resolveMoodAura(text).reply;
}

/** Je mehr Worte, desto besser der Empfang. */
export function receptionOf(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(1, words / 9);
}

/** Verteilt höchstens `count` Cover auf den Ring; wenige wiederholen sich. */
export function fillRing(ids: readonly string[], count: number): string[] {
  if (ids.length === 0) return [];
  const step = Math.max(1, ids.length / count);
  return Array.from(
    { length: count },
    (_, index) => ids[Math.floor(index * step) % ids.length] ?? '',
  );
}
