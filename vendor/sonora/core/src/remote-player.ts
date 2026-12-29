import { z } from 'zod';
import { SoundSettingsSchema } from './audio-presets.js';
import type { InternetRadioStation, Track } from './domain.js';
import {
  MAX_UPNP_QUEUE_TRACKS,
  type UpnpCommandRequest,
  UpnpRepeatModeSchema,
  UpnpSleepModeSchema,
  type UpnpRepeatMode,
} from './upnp-remote.js';

/**
 * Another Sonora app of the same account that offers itself as a speaker. It
 * listens for orders on an event stream and reports back what it plays.
 */

/** Sets the ids of these apps apart from UPnP devices. */
export const REMOTE_PLAYER_ID_PREFIX = 'sonora-app-';

export const RemotePlayerIdSchema = z
  .string()
  .regex(/^sonora-app-[a-z0-9-]{8,64}$/, 'Ungültige Kennung');

export const RemotePlayerNameSchema = z.string().trim().min(1).max(60);

export const RemotePlayerReportSchema = z.object({
  /** The order this report answers. */
  answers: z.string().max(64).optional(),
  transportState: z.enum(['PLAYING', 'PAUSED_PLAYBACK', 'NO_MEDIA_PRESENT']),
  volume: z.number().int().min(0).max(100),
  muted: z.boolean(),
  positionSec: z.number().min(0).max(864_000),
  /** Song seconds per second, other than 1 while a filter changes the speed. */
  speed: z.number().min(0.1).max(8).default(1),
  /** Only sent when the titles have changed, at most a window around the current one. */
  queue: z
    .object({
      revision: z.string().min(1).max(64),
      trackIds: z.array(z.string().min(1).max(100)).max(MAX_UPNP_QUEUE_TRACKS),
    })
    .optional(),
  /** Which titles the positions below refer to (null = no queue). */
  queueRevision: z.string().min(1).max(64).nullable(),
  queueIndex: z.number().int().min(0).nullable(),
  queueNextIndex: z.number().int().min(0).nullable(),
  queueEnded: z.boolean(),
  repeat: UpnpRepeatModeSchema,
  shuffle: z.boolean(),
  radioStationId: z.string().max(100).nullable(),
  sleepMode: UpnpSleepModeSchema,
  sleepRemainingSec: z.number().int().min(0).nullable(),
  sound: SoundSettingsSchema.nullable(),
});
export type RemotePlayerReport = z.infer<typeof RemotePlayerReportSchema>;

export type RemotePlayerOrder =
  | {
      type: 'queue';
      tracks: Track[];
      startIndex: number;
      positionSec: number;
      autoPlay: boolean;
      repeat: UpnpRepeatMode;
      shuffle: boolean;
    }
  | {
      type: 'update';
      tracks: Track[];
      currentIndex: number;
      repeat: UpnpRepeatMode;
      shuffle: boolean;
    }
  | { type: 'radio'; station: InternetRadioStation }
  | { type: 'command'; command: UpnpCommandRequest };

/** One message on the order stream. */
export interface RemotePlayerOrderMessage {
  id: string;
  /** Who is in control, e.g. "iPhone". */
  from: string;
  order: RemotePlayerOrder;
}
