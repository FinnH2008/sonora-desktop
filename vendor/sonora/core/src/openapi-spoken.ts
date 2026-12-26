/** The paths behind podcasts and audiobooks, for the OpenAPI document. */

const TAG = '/api/v1/spoken';
const security = [{ sessionCookie: [] }, { bearerApiKey: [] }];

type Schema = Record<string, unknown>;
const text = { type: 'string' };

const inPath = (name: string, schema: Schema = text) => ({
  name,
  in: 'path',
  required: true,
  schema,
});
const inQuery = (name: string, description: string, schema: Schema = text) => ({
  name,
  in: 'query',
  description,
  schema,
});
const body = (schema: Schema) => ({
  required: true,
  content: { 'application/json': { schema } },
});

function operation(
  operationId: string,
  summary: string,
  success: string | Record<string, string>,
  extra: {
    parameters?: unknown[];
    requestBody?: unknown;
    isMissable?: boolean;
    asksWeb?: boolean;
  } = {},
) {
  const { isMissable = false, asksWeb = false, ...rest } = extra;
  const responses: Record<string, string> = {
    ...(typeof success === 'string' ? { '200': success } : success),
    ...(isMissable ? { '404': 'Not known' } : {}),
    ...(asksWeb ? { '502': 'The provider did not answer properly' } : {}),
  };
  return {
    operationId,
    summary,
    security,
    ...rest,
    responses: Object.fromEntries(
      Object.entries(responses).map(([status, description]) => [
        status,
        { description },
      ]),
    ),
  };
}

const id = inPath('id');
const size = inQuery('size', 'Edge length of the picture', {
  type: 'string',
  enum: ['128', '256', '512', 'original'],
  default: '512',
});
const audio = {
  '200': 'The whole file',
  '206': 'Partial content byte range',
  '416': 'Range outside the file',
};

export function buildSpokenPaths() {
  return {
    [`${TAG}/home`]: {
      get: operation(
        'spokenHome',
        'Begun books and episodes, new episodes, followed podcasts, the bookshelf, and the audiobook folder',
        'Everything the start page of the spoken room needs',
      ),
    },
    [`${TAG}/refresh`]: {
      post: operation(
        'spokenRefresh',
        'Read the audiobook folder and all due podcast feeds again in the background',
        { '202': 'Started' },
      ),
    },
    [`${TAG}/progress`]: {
      put: operation(
        'spokenSaveProgress',
        'Remember where this account stopped in a book or episode',
        'What was saved, with the time of the server',
        {
          requestBody: body({
            type: 'object',
            required: ['kind', 'id', 'positionSec'],
            properties: {
              kind: { type: 'string', enum: ['book', 'episode'] },
              id: text,
              positionSec: { type: 'number', minimum: 0 },
              isFinished: { type: 'boolean', default: false },
            },
          }),
          isMissable: true,
        },
      ),
    },
    [`${TAG}/art`]: {
      get: operation(
        'spokenArt',
        "Relay a picture of a search result from Apple's podcast directory or the Internet Archive",
        { '200': 'The picture', '400': 'Any other place' },
        {
          parameters: [
            { ...inQuery('url', 'Address of the picture'), required: true },
          ],
          asksWeb: true,
        },
      ),
    },
    [`${TAG}/podcasts/search`]: {
      get: operation(
        'searchPodcasts',
        "Search Apple's podcast directory; without words, what is popular in Germany",
        'Podcasts with `directoryId` and, if known, `feedUrl`',
        { parameters: [inQuery('q', 'Words')], asksWeb: true },
      ),
    },
    [`${TAG}/podcasts`]: {
      post: operation(
        'openPodcast',
        'Read a podcast by feed address or directory entry; does not follow it yet',
        'The podcast',
        {
          requestBody: body({
            type: 'object',
            description: 'One of both is needed.',
            properties: { feedUrl: text, directoryId: { type: 'integer' } },
          }),
          isMissable: true,
          asksWeb: true,
        },
      ),
    },
    [`${TAG}/podcasts/{id}`]: {
      get: operation(
        'getPodcast',
        'A podcast with a page of its episodes, newest first',
        'Podcast, episodes, and their number',
        {
          parameters: [
            id,
            inQuery('limit', 'Episodes per page', {
              type: 'integer',
              minimum: 1,
              maximum: 200,
              default: 50,
            }),
            inQuery('offset', 'Episodes to skip', {
              type: 'integer',
              minimum: 0,
              default: 0,
            }),
          ],
          isMissable: true,
        },
      ),
    },
    [`${TAG}/podcasts/{id}/subscription`]: {
      put: operation('followPodcast', 'Follow a podcast', 'The podcast', {
        parameters: [id],
        isMissable: true,
      }),
      delete: operation(
        'unfollowPodcast',
        'Stop following a podcast',
        'The podcast',
        { parameters: [id], isMissable: true },
      ),
    },
    [`${TAG}/podcasts/{id}/cover`]: {
      get: operation('getPodcastCover', 'Cover of a podcast', 'The picture', {
        parameters: [id, size],
        isMissable: true,
      }),
    },
    [`${TAG}/episodes/{id}`]: {
      get: operation('getPodcastEpisode', 'A single episode', 'The episode', {
        parameters: [id],
        isMissable: true,
      }),
    },
    [`${TAG}/episodes/{id}/audio`]: {
      get: operation(
        'streamPodcastEpisode',
        'Relay the sound of an episode from its provider, seekable and without storing it',
        { ...audio, '429': 'Too many relayed streams at once' },
        { parameters: [id], isMissable: true, asksWeb: true },
      ),
    },
    [`${TAG}/books/search`]: {
      get: operation(
        'searchFreeAudiobooks',
        'Search free audiobooks by LibriVox at the Internet Archive; without words, the most popular ones',
        'Books with their `identifier`',
        {
          parameters: [
            inQuery('q', 'Words from title or author'),
            inQuery('language', 'Language of the reading', {
              type: 'string',
              enum: ['de', 'en'],
              default: 'de',
            }),
          ],
          asksWeb: true,
        },
      ),
    },
    [`${TAG}/books`]: {
      post: operation(
        'openFreeAudiobook',
        'Read a LibriVox book with its chapters; does not put it on the shelf yet',
        'The book',
        {
          requestBody: body({
            type: 'object',
            required: ['identifier'],
            properties: { identifier: text },
          }),
          isMissable: true,
          asksWeb: true,
        },
      ),
    },
    [`${TAG}/books/{id}`]: {
      get: operation(
        'getAudiobook',
        'A book with its files (`parts`) and chapters, both counted from the start of the book',
        'The book',
        { parameters: [id], isMissable: true },
      ),
    },
    [`${TAG}/books/{id}/shelf`]: {
      put: operation(
        'shelveAudiobook',
        'Put a LibriVox book on the own shelf',
        'The book',
        { parameters: [id], isMissable: true },
      ),
      delete: operation(
        'unshelveAudiobook',
        'Take a LibriVox book from the own shelf',
        'The book',
        { parameters: [id], isMissable: true },
      ),
    },
    [`${TAG}/books/{id}/cover`]: {
      get: operation('getAudiobookCover', 'Cover of a book', 'The picture', {
        parameters: [id, size],
        isMissable: true,
      }),
    },
    [`${TAG}/books/{id}/parts/{index}/audio`]: {
      get: operation(
        'streamAudiobookPart',
        'One file of a book, seekable',
        { ...audio, '429': 'Too many relayed streams at once' },
        {
          parameters: [id, inPath('index', { type: 'integer', minimum: 0 })],
          isMissable: true,
          asksWeb: true,
        },
      ),
    },
    [`${TAG}/folder`]: {
      put: operation(
        'setAudiobookFolder',
        'Pick the audiobook folder; inside a music library it is left out of the music (admin only)',
        {
          '200': 'The folder in use',
          '400': 'Not readable, or it holds a music library',
          '403': 'Not an admin, or a system folder',
        },
        {
          requestBody: body({
            type: 'object',
            required: ['path'],
            properties: {
              path: {
                type: ['string', 'null'],
                description: '`null` returns to `AUDIOBOOKS_ROOT`',
              },
            },
          }),
        },
      ),
    },
  };
}
