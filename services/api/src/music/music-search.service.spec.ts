import { MusicSearchService, musicSearchCacheKey } from './music-search.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbArtist, MbReleaseGroup } from '@/clients/musicbrainz/types';
import { ArtistImagesService, catalogImagesKey } from './artist-images.service';
import { musicBrainzError } from '@/clients/musicbrainz/errors';

const ARTIST_MBID = '11111111-1111-1111-1111-111111111111';
const ALBUM_MBID = '22222222-2222-2222-2222-222222222222';
const OTHER_ALBUM_MBID = '33333333-3333-3333-3333-333333333333';
const USER_A = 'user-a';
const USER_B = 'user-b';

const ARTIST: MbArtist = {
  mbid: ARTIST_MBID,
  name: 'The Black Mages',
  sortName: 'Black Mages, The',
  disambiguation: 'Japanese band',
  artistType: 'Group',
  country: 'JP',
  genres: [{ name: 'rock', votes: 3 }],
};

function group(mbid: string, overrides: Partial<MbReleaseGroup> = {}): MbReleaseGroup {
  return {
    mbid,
    title: 'The Black Mages',
    primaryType: 'Album',
    secondaryTypes: [],
    firstReleaseDate: '2003-02-19',
    year: 2003,
    artistMbid: ARTIST_MBID,
    artistName: 'The Black Mages',
    genres: [{ name: 'rock', votes: 3 }],
    ...overrides,
  };
}

interface RegisteredAlbum {
  id: number;
  mbid: string;
  owners: Set<string>;
}

// This suite exists because the music search cache is one Redis key per
// normalized query, shared by every user for ten minutes, while `inLibrary`
// and the registered ids are per caller (Spec 125, NFR-2 AC-17). Enriching
// before the cache write stores the first searcher's library in that shared
// key; nothing errors, the response still looks right to that user, and the
// only trace is what was handed to Redis. The fake Prisma below answers from
// the userId inside each query, so dropping the per-caller filter also shows.
describe('MusicSearchService', () => {
  let service: MusicSearchService;
  let store: Map<string, string>;
  let redis: { get: jest.Mock; set: jest.Mock; mget: jest.Mock };
  let images: { lookupCatalog: jest.Mock };
  let registered: boolean;
  let musicBrainz: { searchArtists: jest.Mock; searchReleaseGroups: jest.Mock };
  let albums: RegisteredAlbum[];
  let prisma: { musicArtist: { findMany: jest.Mock }; musicAlbum: { findMany: jest.Mock } };

  beforeEach(() => {
    store = new Map();
    redis = {
      get: jest.fn(async (key: string) => store.get(key) ?? null),
      mget: jest.fn(async (...keys: string[]) => keys.map((k) => store.get(k) ?? null)),
      set: jest.fn(async (key: string, value: string) => {
        store.set(key, value);
        return 'OK';
      }),
    };
    images = { lookupCatalog: jest.fn().mockResolvedValue(undefined) };
    registered = true;
    musicBrainz = {
      searchArtists: jest.fn().mockResolvedValue([ARTIST]),
      searchReleaseGroups: jest
        .fn()
        .mockResolvedValue([group(ALBUM_MBID), group(OTHER_ALBUM_MBID, { title: 'Darkness and Starlight' })]),
    };
    albums = [{ id: 10, mbid: ALBUM_MBID, owners: new Set([USER_A]) }];
    prisma = {
      musicArtist: {
        findMany: jest.fn(async ({ where, select }) => {
          const userId = select.albums.where.users.some.userId;
          return registered && where.mbid.in.includes(ARTIST_MBID)
            ? [
                {
                  id: 1,
                  mbid: ARTIST_MBID,
                  logoUrl: 'https://assets.fanart.tv/stored-logo.png',
                  thumbUrl: null,
                  albums: albums.filter((a) => a.owners.has(userId)).map((a) => ({ id: a.id })),
                },
              ]
            : [];
        }),
      },
      musicAlbum: {
        findMany: jest.fn(async ({ where, select }) => {
          const userId = select.users.where.userId;
          return albums
            .filter((a) => where.mbid.in.includes(a.mbid))
            .map((a) => ({
              id: a.id,
              mbid: a.mbid,
              users: a.owners.has(userId) ? [{ userId }] : [],
            }));
        }),
      },
    };
    service = new MusicSearchService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      musicBrainz as unknown as MusicBrainzClient,
      images as unknown as ArtistImagesService,
    );
  });

  it('hands Redis catalog rows only, never the caller ownership or Perceptor ids', async () => {
    await service.search('The Black Mages', USER_A);

    expect(redis.set).toHaveBeenCalledTimes(1);
    const [key, payload, mode, ttl] = redis.set.mock.calls[0];
    expect(key).toBe('music:search:the black mages');
    expect([mode, ttl]).toEqual(['EX', 600]);
    const cached = JSON.parse(payload);
    for (const row of [...cached.artists, ...cached.albums]) {
      expect(row).not.toHaveProperty('inLibrary');
      expect(row).not.toHaveProperty('artistId');
      expect(row).not.toHaveProperty('albumId');
      expect(row).not.toHaveProperty('logoUrl');
      expect(row).not.toHaveProperty('thumbUrl');
    }
  });

  it('serves a second user from the same cache entry with their own library flags', async () => {
    const forA = await service.search('The Black Mages', USER_A);
    const forB = await service.search('  the   BLACK mages ', USER_B);

    expect(musicBrainz.searchArtists).toHaveBeenCalledTimes(1);
    expect(musicBrainz.searchReleaseGroups).toHaveBeenCalledTimes(1);
    expect(forA.artists[0]).toMatchObject({ artistId: 1, inLibrary: true });
    expect(forA.albums.map((a) => [a.albumId, a.inLibrary])).toEqual([
      [10, true],
      [null, false],
    ]);
    expect(forB.artists[0]).toMatchObject({ artistId: 1, inLibrary: false });
    expect(forB.albums.map((a) => [a.albumId, a.inLibrary])).toEqual([
      [10, false],
      [null, false],
    ]);
  });

  it('reads an album the caller just added as inLibrary on a cached repeat', async () => {
    await service.search('The Black Mages', USER_B);
    albums[0].owners.add(USER_B);

    const repeat = await service.search('The Black Mages', USER_B);

    expect(musicBrainz.searchReleaseGroups).toHaveBeenCalledTimes(1);
    expect(repeat.albums[0]).toMatchObject({ albumId: 10, inLibrary: true });
  });

  it('builds the 250 px Cover Art Archive URL from the release-group id', async () => {
    const result = await service.search('The Black Mages', USER_A);

    expect(result.albums[0].coverUrl).toBe(
      `https://coverartarchive.org/release-group/${ALBUM_MBID}/front-250`,
    );
  });

  it('drops an album row with no credited artist, since artistMbid is non-null in the contract', async () => {
    musicBrainz.searchReleaseGroups.mockResolvedValue([
      group(ALBUM_MBID, { artistMbid: null }),
      group(OTHER_ALBUM_MBID),
    ]);

    const result = await service.search('The Black Mages', USER_A);

    expect(result.albums.map((a) => a.mbid)).toEqual([OTHER_ALBUM_MBID]);
  });

  it('answers an empty query with empty lists and asks neither MusicBrainz nor Redis', async () => {
    await expect(service.search('   ', USER_A)).resolves.toEqual({ artists: [], albums: [] });

    expect(musicBrainz.searchArtists).not.toHaveBeenCalled();
    expect(redis.get).not.toHaveBeenCalled();
  });

  it('caches nothing when MusicBrainz fails, so an outage is never replayed as no results', async () => {
    musicBrainz.searchArtists.mockRejectedValue(musicBrainzError(503));

    await expect(service.search('The Black Mages', USER_A)).rejects.toMatchObject({ status: 503 });

    expect(redis.set).not.toHaveBeenCalled();
    expect(store.has(musicSearchCacheKey('The Black Mages'))).toBe(false);
  });

  // Spec 130, REQ-14 REQ-15 NFR-1 AC-18: image fields are layered on after the shared
  // search cache is read, and the lookup is queued, never awaited.
  describe('artist images', () => {
    const cachedKey = catalogImagesKey(ARTIST_MBID);

    it('uses the stored values of a registered artist and never queues a lookup', async () => {
      const result = await service.search('The Black Mages', USER_A);

      expect(result.artists[0]).toMatchObject({
        logoUrl: 'https://assets.fanart.tv/stored-logo.png',
        thumbUrl: null,
      });
      expect(images.lookupCatalog).not.toHaveBeenCalled();
    });

    it('returns null images and queues one lookup for an unregistered artist with no cache entry', async () => {
      registered = false;

      const result = await service.search('The Black Mages', USER_A);

      expect(result.artists[0]).toMatchObject({ logoUrl: null, thumbUrl: null });
      expect(images.lookupCatalog).toHaveBeenCalledTimes(1);
      expect(images.lookupCatalog).toHaveBeenCalledWith(ARTIST_MBID);
    });

    it('returns before a never-resolving lookup finishes', async () => {
      registered = false;
      images.lookupCatalog.mockReturnValue(new Promise(() => undefined));

      await expect(service.search('The Black Mages', USER_A)).resolves.toBeDefined();
    });

    it('serves a cached entry without queueing', async () => {
      registered = false;
      store.set(cachedKey, JSON.stringify({ logoUrl: 'https://assets.fanart.tv/l.png', thumbUrl: null }));

      const result = await service.search('The Black Mages', USER_A);

      expect(result.artists[0]).toMatchObject({ logoUrl: 'https://assets.fanart.tv/l.png', thumbUrl: null });
      expect(images.lookupCatalog).not.toHaveBeenCalled();
    });

    it('treats a malformed cached value as absent', async () => {
      registered = false;
      store.set(cachedKey, '{not json');

      const result = await service.search('The Black Mages', USER_A);

      expect(result.artists[0]).toMatchObject({ logoUrl: null, thumbUrl: null });
      expect(images.lookupCatalog).toHaveBeenCalledWith(ARTIST_MBID);
    });

    it('swallows a rejected lookup so the search still answers', async () => {
      registered = false;
      images.lookupCatalog.mockRejectedValue(new Error('boom'));

      await expect(service.search('The Black Mages', USER_A)).resolves.toBeDefined();
    });

    it('looks up at most the first 10 artist rows', async () => {
      registered = false;
      const many = Array.from({ length: 15 }, (_, i) => ({ ...ARTIST, mbid: `mbid-${i}` }));
      musicBrainz.searchArtists.mockResolvedValue(many);

      await service.search('many', USER_A);

      expect(images.lookupCatalog.mock.calls.map((c) => c[0])).toEqual(many.slice(0, 10).map((a) => a.mbid));
    });
  });
});
