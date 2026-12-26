import { z } from 'zod';

/** Podcasts und Hörbücher: alles Gesprochene, getrennt von der Musik. */

export const SpokenKindSchema = z.enum(['book', 'episode']);
export type SpokenKind = z.infer<typeof SpokenKindSchema>;

export const SpokenProgressSchema = z.object({
  positionSec: z.number().nonnegative(),
  isFinished: z.boolean(),
  updatedAt: z.string(),
});
export type SpokenProgress = z.infer<typeof SpokenProgressSchema>;

export const SpokenChapterSchema = z.object({
  title: z.string(),
  /** Counted from the start of the whole book or episode. */
  startSec: z.number().nonnegative(),
});
export type SpokenChapter = z.infer<typeof SpokenChapterSchema>;

export const PodcastSchema = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string().nullable(),
  description: z.string().nullable(),
  siteUrl: z.string().nullable(),
  hasCover: z.boolean(),
  isSubscribed: z.boolean(),
  episodeCount: z.number().int().nonnegative(),
  latestEpisodeAt: z.string().nullable(),
  /** Why the last look at the feed failed. */
  lastError: z.string().nullable(),
});
export type Podcast = z.infer<typeof PodcastSchema>;

export const PodcastEpisodeSchema = z.object({
  id: z.string(),
  podcastId: z.string(),
  podcastTitle: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  publishedAt: z.string(),
  durationSec: z.number().nonnegative().nullable(),
  chapters: z.array(SpokenChapterSchema),
  progress: SpokenProgressSchema.nullable(),
});
export type PodcastEpisode = z.infer<typeof PodcastEpisodeSchema>;

export const AudiobookSourceSchema = z.enum(['folder', 'librivox']);
export type AudiobookSource = z.infer<typeof AudiobookSourceSchema>;

export const AudiobookSchema = z.object({
  id: z.string(),
  source: AudiobookSourceSchema,
  title: z.string(),
  author: z.string().nullable(),
  narrator: z.string().nullable(),
  description: z.string().nullable(),
  year: z.number().int().nullable(),
  durationSec: z.number().nonnegative(),
  chapterCount: z.number().int().nonnegative(),
  hasCover: z.boolean(),
  /** Books from the own folder always are. */
  isOnShelf: z.boolean(),
  addedAt: z.string(),
  progress: SpokenProgressSchema.nullable(),
});
export type Audiobook = z.infer<typeof AudiobookSchema>;

/** One audio file of a book. */
export const AudiobookPartSchema = z.object({
  index: z.number().int().nonnegative(),
  startSec: z.number().nonnegative(),
  durationSec: z.number().nonnegative(),
});
export type AudiobookPart = z.infer<typeof AudiobookPartSchema>;

export const AudiobookDetailSchema = AudiobookSchema.extend({
  parts: z.array(AudiobookPartSchema),
  chapters: z.array(SpokenChapterSchema),
});
export type AudiobookDetail = z.infer<typeof AudiobookDetailSchema>;

/** Something begun and not finished, newest first. */
export const SpokenContinueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('book'), book: AudiobookSchema }),
  z.object({ kind: z.literal('episode'), episode: PodcastEpisodeSchema }),
]);
export type SpokenContinue = z.infer<typeof SpokenContinueSchema>;

export const AudiobookFolderSchema = z.object({
  path: z.string(),
  isReadable: z.boolean(),
  isScanning: z.boolean(),
  bookCount: z.number().int().nonnegative(),
});
export type AudiobookFolder = z.infer<typeof AudiobookFolderSchema>;

export const SpokenHomeResponseSchema = z.object({
  continue: z.array(SpokenContinueSchema),
  newEpisodes: z.array(PodcastEpisodeSchema),
  podcasts: z.array(PodcastSchema),
  books: z.array(AudiobookSchema),
  folder: AudiobookFolderSchema,
});
export type SpokenHomeResponse = z.infer<typeof SpokenHomeResponseSchema>;

export const PodcastDetailResponseSchema = z.object({
  podcast: PodcastSchema,
  episodes: z.array(PodcastEpisodeSchema),
  total: z.number().int().nonnegative(),
});
export type PodcastDetailResponse = z.infer<typeof PodcastDetailResponseSchema>;

/** A podcast in Apple's directory that Sonora may not know yet. */
export const PodcastSuggestionSchema = z.object({
  directoryId: z.number().int(),
  title: z.string(),
  author: z.string().nullable(),
  coverUrl: z.string().nullable(),
  feedUrl: z.string().nullable(),
});
export type PodcastSuggestion = z.infer<typeof PodcastSuggestionSchema>;

/** A free audiobook at LibriVox. */
export const FreeAudiobookSchema = z.object({
  identifier: z.string(),
  title: z.string(),
  author: z.string().nullable(),
  coverUrl: z.string(),
  durationSec: z.number().nonnegative().nullable(),
});
export type FreeAudiobook = z.infer<typeof FreeAudiobookSchema>;

const PageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export const PodcastEpisodesQuerySchema = PageSchema;

export const PodcastSearchQuerySchema = z.object({
  /** Empty shows what is popular right now. */
  q: z.string().trim().max(120).default(''),
});

export const FreeAudiobookSearchQuerySchema = z.object({
  q: z.string().trim().max(120).default(''),
  language: z.enum(['de', 'en']).default('de'),
});
export type FreeAudiobookSearchQuery = z.infer<
  typeof FreeAudiobookSearchQuerySchema
>;

export const OpenPodcastRequestSchema = z
  .object({
    feedUrl: z.string().trim().min(8).max(2048).optional(),
    directoryId: z.number().int().positive().optional(),
  })
  .refine(
    ({ feedUrl, directoryId }) => (feedUrl ?? directoryId) !== undefined,
    {
      message: 'Welcher Podcast soll es sein?',
    },
  );
export type OpenPodcastRequest = z.infer<typeof OpenPodcastRequestSchema>;

export const OpenFreeAudiobookRequestSchema = z.object({
  identifier: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][\w.-]{1,120}$/, 'Dieses Hörbuch gibt es nicht.'),
});

export const SaveSpokenProgressRequestSchema = z.object({
  kind: SpokenKindSchema,
  id: z.string().min(1).max(80),
  positionSec: z.number().min(0).max(10_000_000),
  isFinished: z.boolean().default(false),
});
export type SaveSpokenProgressRequest = z.input<
  typeof SaveSpokenProgressRequestSchema
>;

export const SetAudiobookFolderRequestSchema = z.object({
  /** `null` goes back to the folder from the environment. */
  path: z.string().trim().min(1).max(4096).nullable(),
});
