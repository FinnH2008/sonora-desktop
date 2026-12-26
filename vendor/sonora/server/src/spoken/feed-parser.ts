import { setImmediate as yieldToOthers } from 'node:timers/promises';
import type { SpokenChapter } from '@sonora/core';
import { UpstreamError } from '@sonora/core';
import type { PodcastEpisodeInput, PodcastFeedInput } from '@sonora/db';

/** Big feeds have thousands of episodes; others get a turn in between. */
const YIELD_EVERY_TOKENS = 4000;
const MAX_TEXT = 12_000;
/** Markup takes room too, but nobody writes show notes this long. */
const MAX_HTML = 80_000;

type Attributes = Record<string, string>;
type Token =
  | { type: 'open'; name: string; attributes: Attributes; isEmpty: boolean }
  | { type: 'close'; name: string }
  | { type: 'text'; value: string };

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  auml: 'ä',
  ouml: 'ö',
  uuml: 'ü',
  Auml: 'Ä',
  Ouml: 'Ö',
  Uuml: 'Ü',
  szlig: 'ß',
  eacute: 'é',
  egrave: 'è',
  agrave: 'à',
  ccedil: 'ç',
  bdquo: '„',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  sbquo: '‚',
  laquo: '«',
  raquo: '»',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  bull: '•',
  middot: '·',
  euro: '€',
  copy: '©',
  shy: '',
};

export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(
    /&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi,
    (match, decimal?: string, hex?: string, name?: string) => {
      if (name !== undefined) return NAMED_ENTITIES[name] ?? match;
      const code = decimal ? Number(decimal) : parseInt(hex ?? '', 16);
      const isValid =
        code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return isValid ? String.fromCodePoint(code) : '';
    },
  );
}

function parseAttributes(source: string): Attributes {
  const attributes: Attributes = {};
  for (const [, name = '', double, single] of source.matchAll(
    /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  )) {
    attributes[name.toLowerCase()] = decodeEntities(double ?? single ?? '');
  }
  return attributes;
}

/** The end of a tag, ignoring `>` inside quoted attributes. */
function findTagEnd(xml: string, from: number): number {
  let quote = '';
  for (let i = from; i < xml.length; i += 1) {
    const char = xml[i] ?? '';
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return i;
  }
  return -1;
}

/**
 * Reads XML piece by piece. Feeds are often slightly broken, so nothing here
 * insists on matching tags; document types and entities of their own are
 * skipped and never expanded.
 */
function* tokenize(xml: string): Generator<Token> {
  let at = 0;
  while (at < xml.length) {
    const open = xml.indexOf('<', at);
    if (open < 0) return;
    if (open > at) {
      yield { type: 'text', value: decodeEntities(xml.slice(at, open)) };
    }
    if (xml.startsWith('<![CDATA[', open)) {
      const end = xml.indexOf(']]>', open);
      yield {
        type: 'text',
        value: xml.slice(open + 9, end < 0 ? undefined : end),
      };
      at = end < 0 ? xml.length : end + 3;
      continue;
    }
    if (xml.startsWith('<!--', open)) {
      const end = xml.indexOf('-->', open);
      at = end < 0 ? xml.length : end + 3;
      continue;
    }
    const end = findTagEnd(xml, open + 1);
    if (end < 0) return;
    at = end + 1;
    const body = xml.slice(open + 1, end);
    if (body.startsWith('?') || body.startsWith('!')) continue;
    if (body.startsWith('/')) {
      yield { type: 'close', name: body.slice(1).trim().toLowerCase() };
      continue;
    }
    const isEmpty = body.endsWith('/');
    const [, name = '', rest = ''] =
      /^([^\s/]+)([\s\S]*)$/.exec(isEmpty ? body.slice(0, -1) : body) ?? [];
    yield {
      type: 'open',
      name: name.toLowerCase(),
      attributes: rest.includes('=') ? parseAttributes(rest) : {},
      isEmpty,
    };
  }
}

/** Show notes come as HTML; the app only ever shows plain text. */
export function htmlToText(raw: string): string {
  const html = raw.slice(0, MAX_HTML);
  const text = html.includes('<')
    ? html
        .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/\s+/g, ' ')
        .replace(
          /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
          (_match, href: string, label: string) => {
            const plain = label.replace(/<[^>]*>/g, '').trim();
            const isShown =
              !/^https?:/i.test(href) ||
              plain.replace(/^https?:\/\/|\/$/g, '') ===
                href.replace(/^https?:\/\/|\/$/g, '');
            return isShown ? plain || href : `${plain} ${href} `;
          },
        )
        .replace(/<li\b[^>]*>/gi, '\n• ')
        .replace(/<(?:br|\/p|\/div|\/h\d|\/ul|\/ol|\/tr)\b[^>]*>/gi, '\n')
        .replace(/<\/?[a-z!][^>]*>/gi, '')
    : html;
  return decodeEntities(text)
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
}

/** `1:02:03`, `62:03`, `3723` or `00:01:05.250` in seconds. */
export function parseClock(raw: string): number | null {
  const parts = raw.trim().split(':');
  if (
    parts.length > 3 ||
    !parts.every((part) => /^\d+(?:\.\d+)?$/.test(part))
  ) {
    return null;
  }
  return parts.reduce((sum, part) => sum * 60 + Number(part), 0);
}

function parseDate(raw: string | undefined): string | null {
  const time = raw ? Date.parse(raw.trim()) : Number.NaN;
  if (!Number.isFinite(time) || time <= 0) return null;
  // Aus der Zukunft kommt nichts, es stünde sonst ewig oben.
  return new Date(Math.min(time, Date.now())).toISOString();
}

function webAddress(raw: string | undefined, base: string): string | null {
  if (!raw?.trim()) return null;
  try {
    const url = new URL(raw.trim(), base);
    return /^https?:$/.test(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

function clean(value: string | undefined): string | null {
  const text = htmlToText(value ?? '').replace(/\s+/g, ' ');
  return text ? text.slice(0, 500) : null;
}

interface Draft {
  fields: Map<string, string>;
  image: string | null;
  audio: Attributes | null;
  chapters: SpokenChapter[];
}

const emptyDraft = (): Draft => ({
  fields: new Map(),
  image: null,
  audio: null,
  chapters: [],
});

function isAudio(enclosure: Attributes): boolean {
  const type = enclosure.type?.toLowerCase() ?? '';
  if (type.startsWith('audio/')) return true;
  return (
    !type.startsWith('video/') &&
    /\.(?:mp3|m4a|aac|ogg|oga|opus|mp4)(?:$|[?#])/i.test(enclosure.url ?? '')
  );
}

function toEpisode(draft: Draft, feedUrl: string): PodcastEpisodeInput | null {
  const audioUrl = webAddress(draft.audio?.url, feedUrl);
  if (!draft.audio || !audioUrl) return null;
  const field = (name: string) => draft.fields.get(name);
  const notes = [
    field('content:encoded'),
    field('description'),
    field('itunes:summary'),
  ]
    .map((text) => htmlToText(text ?? ''))
    .reduce((best, text) => (text.length > best.length ? text : best), '');
  return {
    guid: (field('guid')?.trim() || audioUrl).slice(0, 1000),
    title:
      clean(field('title')) ?? clean(field('itunes:title')) ?? 'Ohne Titel',
    description: notes || null,
    audioUrl,
    mimeType: draft.audio.type?.trim().toLowerCase() || null,
    durationSec: parseClock(field('itunes:duration') ?? '') || null,
    publishedAt: parseDate(field('pubdate') ?? field('dc:date')),
    chapters: draft.chapters
      .sort((a, b) => a.startSec - b.startSec)
      .slice(0, 500),
  };
}

/** Reads a podcast feed (RSS 2.0 with the usual extensions). */
export async function parsePodcastFeed(
  xml: string,
  feedUrl: string,
): Promise<PodcastFeedInput> {
  const channel = emptyDraft();
  const episodes: PodcastEpisodeInput[] = [];
  let item: Draft | null = null;
  let isPodcast = false;
  /** The open tags inside the channel or item with their text so far. */
  let path: Array<{ name: string; text: string }> = [];
  let count = 0;

  for (const token of tokenize(xml)) {
    count += 1;
    if (count % YIELD_EVERY_TOKENS === 0) await yieldToOthers();
    if (token.type === 'text') {
      const inner = path.at(-1);
      if (inner) inner.text += token.value;
      continue;
    }
    if (token.type === 'open') {
      const { name, attributes, isEmpty } = token;
      if (name === 'channel') {
        isPodcast = true;
        path = [];
        continue;
      }
      if (name === 'item') {
        item = emptyDraft();
        path = [];
        continue;
      }
      const draft: Draft = item ?? channel;
      if (name === 'enclosure' && !draft.audio && isAudio(attributes)) {
        draft.audio = attributes;
      } else if (name === 'itunes:image') {
        // Das Bild für Apple ist das große, das andere oft winzig.
        draft.image = attributes.href ?? draft.image;
      } else if (name === 'psc:chapter') {
        const startSec = parseClock(attributes.start ?? '');
        const title = clean(attributes.title);
        if (startSec !== null && title)
          draft.chapters.push({ title, startSec });
      }
      if (!isEmpty) path.push({ name, text: '' });
      continue;
    }
    if (token.name === 'item') {
      const episode = item ? toEpisode(item, feedUrl) : null;
      if (episode) episodes.push(episode);
      item = null;
      path = [];
      continue;
    }
    const at = path.map(({ name }) => name).lastIndexOf(token.name);
    if (at < 0) continue;
    // Was unterwegs offen blieb, gehört zum Text drumherum.
    const text = path
      .slice(at)
      .map((tag) => tag.text)
      .join('');
    const draft: Draft = item ?? channel;
    // Nur was direkt im Kanal oder in der Folge steht, zählt.
    if (at === 0 && !draft.fields.has(token.name)) {
      draft.fields.set(token.name, text);
    } else if (at === 1 && path[0]?.name === 'image' && token.name === 'url') {
      draft.image ??= text.trim();
    }
    path.length = at;
    const outer = path.at(-1);
    if (outer) outer.text += text;
  }

  if (!isPodcast) {
    throw new UpstreamError('Unter dieser Adresse liegt kein Podcast.');
  }
  const field = (name: string) => channel.fields.get(name);
  return {
    title: clean(field('title')) ?? new URL(feedUrl).hostname,
    author:
      clean(field('itunes:author')) ??
      clean(field('author')) ??
      clean(field('managingeditor')),
    description:
      htmlToText(field('description') ?? field('itunes:summary') ?? '') || null,
    siteUrl: webAddress(field('link'), feedUrl),
    imageUrl: webAddress(channel.image ?? undefined, feedUrl),
    episodes,
  };
}
