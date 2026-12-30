import { z } from 'zod';
import type { RipAlbum } from '../../shared/rip.js';
import { type AudioTrack, discId, secondsOf, tocQuery } from './disc-info.js';

const AGENT = 'Sonora/1.0 (+https://github.com/FinnH2008/Sonora)';
const PATIENCE_MS = 12_000;
const MAX_ALBUMS = 8;
const MAX_COVER_BYTES = 6_000_000;

export interface LookupSources {
  fetch: typeof fetch;
  musicBrainz: string;
  coverArt: string;
}

const Credit = z.array(
  z.object({ name: z.string(), joinphrase: z.string().optional() }),
);
const Releases = z.object({
  releases: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      date: z.string().optional(),
      'artist-credit': Credit.optional(),
      media: z.array(
        z.object({
          discs: z.array(z.object({ id: z.string() })).optional(),
          tracks: z
            .array(
              z.object({
                title: z.string(),
                'artist-credit': Credit.optional(),
              }),
            )
            .optional(),
        }),
      ),
    }),
  ),
});

function credit(list: z.infer<typeof Credit> | undefined): string {
  return (list ?? [])
    .map(({ name, joinphrase }) => name + (joinphrase ?? ''))
    .join('');
}

async function ask(sources: LookupSources, address: string) {
  return sources.fetch(address, {
    headers: { 'user-agent': AGENT, accept: 'application/json' },
    signal: AbortSignal.timeout(PATIENCE_MS),
  });
}

/** Sucht die Scheibe bei MusicBrainz; leer, wenn niemand sie kennt. */
export async function findAlbums(
  sources: LookupSources,
  tracks: readonly AudioTrack[],
): Promise<RipAlbum[]> {
  const id = discId(tracks);
  const response = await ask(
    sources,
    `${sources.musicBrainz}/ws/2/discid/${encodeURIComponent(id)}?fmt=json&inc=artist-credits+recordings&toc=${tocQuery(tracks)}`,
  );
  if (!response.ok) return [];
  const answer = Releases.safeParse(await response.json());
  if (!answer.success) return [];
  return answer.data.releases
    .flatMap((release) => {
      // Die Scheibe mit genau dieser Kennung, sonst die mit gleich viel Titeln.
      const medium =
        release.media.find(({ discs }) => discs?.some((d) => d.id === id)) ??
        release.media.find((m) => m.tracks?.length === tracks.length);
      if (medium?.tracks?.length !== tracks.length) return [];
      const artist = credit(release['artist-credit']);
      return [
        {
          title: release.title.slice(0, 200),
          artist: artist.slice(0, 200),
          year: (release.date ?? '').slice(0, 4),
          releaseId: release.id,
          tracks: tracks.map((track, index) => ({
            number: track.number,
            title: (medium.tracks?.[index]?.title ?? '').slice(0, 200),
            artist: (
              credit(medium.tracks?.[index]?.['artist-credit']) || artist
            ).slice(0, 200),
            seconds: secondsOf(track),
          })),
        },
      ];
    })
    .slice(0, MAX_ALBUMS);
}

/** Das Vorderbild zur Veröffentlichung, wenn es eines gibt. */
export async function findCover(
  sources: LookupSources,
  releaseId: string,
): Promise<Buffer | null> {
  try {
    const response = await ask(
      sources,
      `${sources.coverArt}/release/${encodeURIComponent(releaseId)}/front-500`,
    );
    if (!response.ok) return null;
    const data = Buffer.from(await response.arrayBuffer());
    const isJpeg = data[0] === 0xff && data[1] === 0xd8;
    return isJpeg && data.length <= MAX_COVER_BYTES ? data : null;
  } catch {
    return null;
  }
}
