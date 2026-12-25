import type { FetchLike } from '../src/main/server-link.js';

/** Ein Sonora-Server im Speicher, so weit die App ihn braucht. */
export class FakeSonora {
  down = false;
  token = 'geheim-1';
  readonly requests: { method: string; path: string; body: string | null }[] =
    [];
  failing = new Set<string>();
  playlistTrackIds = ['t1', 't3'];
  genre = 'Test';
  user = { id: 'u1', username: 'mia', roleName: 'user' };

  track(id: string) {
    const number = Number(id.slice(1));
    const albumId = number <= 2 ? 'a1' : 'a2';
    return {
      id,
      libraryId: 'l1',
      albumId,
      primaryArtistId: 'k1',
      artistName: 'Die Übung',
      albumTitle: albumId === 'a1' ? 'Erstes' : 'Zweites',
      title: number === 4 ? 'Stille Nacht' : `Titel ${String(number)}`,
      trackNumber: number,
      discNumber: 1,
      durationMs: 1000,
      filePath: `/music/${id}.${number === 4 ? 'aiff' : 'flac'}`,
      fileSizeBytes: 100,
      codec: number === 4 ? 'wav' : 'flac',
      container: number === 4 ? 'AIFF' : 'FLAC',
      bitrateKbps: 900,
      sampleRateHz: 44100,
      bitsPerSample: 16,
      coverArtPath: '/covers/x',
      rawTags: {},
    };
  }

  album(id: string) {
    return {
      album: {
        id,
        title: id === 'a1' ? 'Erstes' : 'Zweites',
        sortTitle: null,
        albumArtistId: 'k1',
        releaseYear: id === 'a1' ? 1999 : 2021,
        isCompilation: false,
        coverArtPath: '/covers/x',
      },
      artists: [{ artistId: 'k1', artistName: 'Die Übung', position: 0 }],
      tracks: (id === 'a1' ? ['t1', 't2'] : ['t3', 't4']).map((t) =>
        this.track(t),
      ),
    };
  }

  audio(id: string): Uint8Array<ArrayBuffer> {
    return new TextEncoder().encode(`ton-${id}-`.repeat(20));
  }

  readonly fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    if (this.down) throw new TypeError('fetch failed');
    const headers = new Headers(init.headers);
    const body = init.body ? await new Response(init.body).text() : null;
    const path = url.pathname;
    this.requests.push({ method, path: path + url.search, body });
    const json = (data: unknown, status = 200, extra = {}) =>
      Response.json(data, { status, headers: extra });

    if (path === '/healthz') return json({ status: 'ok', appName: 'Sonora' });
    if (path === '/api/auth/login') {
      return json({ user: this.user, sessionToken: this.token }, 200, {
        'x-sonora-session': this.token,
      });
    }
    const signedIn = headers.get('x-sonora-session') === this.token;
    if (path === '/api/auth/session') {
      return json({
        authenticated: signedIn,
        user: signedIn ? this.user : null,
        setupRequired: false,
        setupTokenRequired: false,
      });
    }
    if (!signedIn) return json({ error: { code: 'AUTH' } }, 401);
    if (path === '/api/auth/logout') return json({ status: 'ok' });

    const [, id = '', sub] =
      /^\/api\/v1\/(?:tracks|albums|artists|playlists|cover)\/([^/]+)(?:\/(\w+))?$/.exec(
        path,
      ) ?? [];
    if (this.failing.has(id)) return json({}, 500);
    if (path.startsWith('/api/v1/tracks/') && !sub) {
      return json({
        track: this.track(id),
        artists: [
          {
            artistId: 'k1',
            artistName: 'Die Übung',
            role: 'main',
            position: 0,
          },
        ],
        genres: [{ id: 'g1', name: this.genre }],
      });
    }
    if (sub === 'lyrics') {
      return json({ lyrics: { trackId: id, lines: [], rawLyrics: 'la la' } });
    }
    if (path.startsWith('/api/v1/albums/')) return json(this.album(id));
    if (path.startsWith('/api/v1/artists/')) {
      return json({
        artist: { id, name: 'Die Übung', sortName: null, imagePath: null },
        albums: [],
        tracks: [],
      });
    }
    if (path.startsWith('/api/v1/playlists/')) {
      return json({
        playlist: { id, name: 'Unterwegs', ownerUserId: 'u1' },
        entries: this.playlistTrackIds.map((trackId, position) => ({
          entry: { id: `e${String(position)}`, trackId, position },
          track: this.track(trackId),
        })),
      });
    }
    if (path === '/api/v1/ai-playlists/status') {
      return json({ enabled: true, download: { percent: 43 }, problem: null });
    }
    if (path === '/api/v1/favorites' && method === 'GET') {
      return json({
        favorites: [],
        tracks: [this.track('t2')],
        albums: [],
        artists: [],
      });
    }
    if (path.startsWith('/api/v1/cover/')) {
      return new Response(new Uint8Array([1, 2, 3]), {
        headers: { 'content-type': 'image/webp' },
      });
    }
    const stream = /^\/api\/stream\/(\w+)$/.exec(path)?.[1];
    if (stream) {
      const data = this.audio(stream);
      return new Response(data, {
        headers: {
          'content-type': 'audio/flac',
          'content-length': String(data.byteLength),
        },
      });
    }
    if (method !== 'GET') return json({ ok: true });
    return json({ error: { code: 'NOT_FOUND' } }, 404);
  };
}
