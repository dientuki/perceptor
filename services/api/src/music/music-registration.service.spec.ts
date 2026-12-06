import { Prisma } from '@prisma/client';
import { MusicRegistrationService } from './music-registration.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MbArtist, MbEdition, MbReleaseDetail, MbReleaseGroup } from '@/clients/musicbrainz/types';
import { musicBrainzError } from '@/clients/musicbrainz/errors';
import { ArtistImagesService } from './artist-images.service';

const ARTIST_MBID = '11111111-1111-1111-1111-111111111111';
const GROUP_NEW = 'aaaaaaaa-0000-0000-0000-000000000001';
const GROUP_HELD = 'aaaaaaaa-0000-0000-0000-000000000002';
const GROUP_INTERVIEW = 'aaaaaaaa-0000-0000-0000-000000000003';
const GROUP_BROKEN = 'aaaaaaaa-0000-0000-0000-000000000004';
const CLAIM = `music:discography:${ARTIST_MBID}`;

const ARTIST: MbArtist = {
  mbid: ARTIST_MBID,
  name: 'The Black Mages',
  sortName: 'Black Mages, The',
  disambiguation: null,
  artistType: 'Group',
  country: 'JP',
  genres: [],
};

const ARTIST_ROW = {
  id: 7,
  mbid: ARTIST_MBID,
  name: 'The Black Mages',
  sortName: 'Black Mages, The',
  disambiguation: null,
  artistType: 'Group',
  country: 'JP',
  discographySyncedAt: null,
  genres: [],
};

function group(mbid: string, secondaryTypes: string[] = []): MbReleaseGroup {
  return {
    mbid,
    title: `Group ${mbid.slice(-1)}`,
    primaryType: 'Album',
    secondaryTypes,
    firstReleaseDate: '2004',
    year: 2004,
    artistMbid: ARTIST_MBID,
    artistName: 'The Black Mages',
    genres: [],
  };
}

function edition(mbid: string): MbEdition {
  return {
    mbid,
    title: 'x',
    status: 'Official',
    date: '2004',
    country: 'JP',
    format: 'CD',
    trackCount: 1,
    disambiguation: null,
  };
}

function release(mbid: string, groupMbid: string): MbReleaseDetail {
  return {
    mbid,
    title: 'x',
    releaseGroupMbid: groupMbid,
    barcode: null,
    tracks: [
      {
        recordingMbid: 'r1',
        discNumber: 1,
        position: 1,
        title: 'One',
        durationMs: 1000,
        isrcs: [],
        artistCredit: 'Cher feat. Christina Aguilera',
        artistMbids: ['a1', 'a2'],
        recordingDisambiguation: null,
      },
    ],
  };
}

function p2002(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

// This suite exists because registration and the background discography fetch
// fail with nothing to notice (Spec 125, REQ-6 REQ-11 NFR-3 AC-5 AC-7 AC-14):
// a concurrent create that is not joined becomes a raw P2002 for the second
// tab; an album written by the fetch but linked to nobody, or to the caller
// only, never appears in a co-follower's library; a fetch that stamps
// `discographySyncedAt` after one album failed is never resumed, so that album
// is missing forever; a fetch that ignores a held claim doubles the
// MusicBrainz request rate and races its own upserts; a claim the previous
// process held when `api` restarted blocks the resume until it expires, so the
// artist page sits half-filled with nothing in the log; and an album written
// without its track credits or genre votes but stamped `metadataBackfilledAt`
// is never re-read, so its files are tagged with the album artist and an
// arbitrary genre forever (Spec 128, REQ-12 NFR-6).
describe('MusicRegistrationService', () => {
  let service: MusicRegistrationService;
  let prisma: Record<string, Record<string, jest.Mock>> & { $transaction: jest.Mock };
  let redis: { set: jest.Mock; expire: jest.Mock; del: jest.Mock };
  let musicBrainz: Record<string, jest.Mock>;
  let images: { lookup: jest.Mock };

  beforeEach(() => {
    images = { lookup: jest.fn().mockResolvedValue('checked') };
    prisma = {
      musicArtist: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: 7 }),
        update: jest.fn().mockResolvedValue({}),
      },
      musicAlbum: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
      },
      musicGenre: { createMany: jest.fn(), findMany: jest.fn().mockResolvedValue([]) },
      userMusicArtist: {
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      userMusicAlbum: { createMany: jest.fn() },
      $transaction: jest.fn(),
    } as never;
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(prisma));
    prisma.musicAlbum.create.mockImplementation(async ({ data }) => ({ id: 100 + Number(data.mbid.slice(-1)) }));
    prisma.musicArtist.findUniqueOrThrow.mockResolvedValue(ARTIST_ROW);
    redis = {
      set: jest.fn().mockResolvedValue('OK'),
      expire: jest.fn().mockResolvedValue(1),
      del: jest.fn().mockResolvedValue(1),
    };
    musicBrainz = {
      artist: jest.fn().mockResolvedValue(ARTIST),
      releaseGroup: jest.fn(),
      releaseGroupsOfArtist: jest.fn().mockResolvedValue([]),
      editionsOfReleaseGroup: jest.fn(async (groupMbid: string) => [edition(`ed-${groupMbid}`)]),
      release: jest.fn(async (mbid: string) => release(mbid, mbid.slice(3))),
    };
    service = new MusicRegistrationService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      musicBrainz as unknown as MusicBrainzClient,
      images as unknown as ArtistImagesService,
    );
  });

  // Spec 130, REQ-1
  describe('artist images on registration', () => {
    it('starts exactly one image lookup for an artist it creates', async () => {
      await service.addArtist(ARTIST_MBID, 'user-a');

      expect(images.lookup).toHaveBeenCalledTimes(1);
      expect(images.lookup).toHaveBeenCalledWith(7);
    });

    it('starts no image lookup when another registration created the artist first', async () => {
      prisma.musicArtist.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 7 });
      prisma.musicArtist.create.mockRejectedValue(p2002());

      await service.addArtist(ARTIST_MBID, 'user-b');

      expect(images.lookup).not.toHaveBeenCalled();
    });

    it('starts no image lookup for an artist already registered', async () => {
      prisma.musicArtist.findUnique.mockResolvedValue({ id: 7 });

      await service.addArtist(ARTIST_MBID, 'user-b');

      expect(images.lookup).not.toHaveBeenCalled();
    });

    it('still registers the artist when the lookup never settles', async () => {
      images.lookup.mockReturnValue(new Promise(() => undefined));

      const artist = await service.addArtist(ARTIST_MBID, 'user-a');

      expect(artist.id).toBe(7);
    });
  });

  describe('a concurrent create of the same row', () => {
    it('joins the artist the other registration created instead of failing', async () => {
      prisma.musicArtist.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 7 });
      prisma.musicArtist.create.mockRejectedValue(p2002());

      const artist = await service.addArtist(ARTIST_MBID, 'user-b');

      expect(artist.id).toBe(7);
      expect(prisma.userMusicArtist.createMany).toHaveBeenCalledWith({
        data: [{ userId: 'user-b', artistId: 7 }],
        skipDuplicates: true,
      });
    });

    it('joins the album the other registration created and links the caller to it', async () => {
      prisma.musicAlbum.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 55 });
      prisma.musicArtist.findUnique.mockResolvedValue({ id: 7 });
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 55,
        mbid: GROUP_NEW,
        artistId: 7,
        title: 'x',
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: null,
        coverUrl: null,
        editionMbid: 'e',
        barcode: null,
        genres: [],
      });
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));
      prisma.$transaction.mockRejectedValue(p2002());

      const album = await service.addAlbum(GROUP_NEW, 'user-b');

      expect(album.id).toBe(55);
      expect(prisma.userMusicAlbum.createMany).toHaveBeenCalledWith({
        data: [{ userId: 'user-b', albumId: 55 }],
        skipDuplicates: true,
      });
    });
  });

  describe('addAlbum', () => {
    it('writes no artist and no album when reading the album content fails', async () => {
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));
      musicBrainz.editionsOfReleaseGroup.mockRejectedValue(musicBrainzError(503));

      await expect(service.addAlbum(GROUP_NEW, 'user-a')).rejects.toMatchObject({ status: 503 });

      expect(prisma.musicArtist.create).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('track credits and genre votes', () => {
    it('writes each track credit, its MBIDs and every genre vote, and stamps the album as backfilled', async () => {
      musicBrainz.releaseGroup.mockResolvedValue({
        ...group(GROUP_NEW),
        genres: [
          { name: 'soundtrack', votes: 4 },
          { name: 'Pop', votes: 2 },
        ],
      });
      prisma.musicGenre.findMany.mockResolvedValue([
        { id: 30, name: 'pop' },
        { id: 31, name: 'soundtrack' },
      ]);
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 101,
        mbid: GROUP_NEW,
        artistId: 7,
        title: 'x',
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: null,
        coverUrl: null,
        editionMbid: 'e',
        barcode: null,
        genres: [],
      });

      await service.addAlbum(GROUP_NEW, 'user-a');

      const data = prisma.musicAlbum.create.mock.calls[0][0].data;
      expect(data.metadataBackfilledAt).toEqual(expect.any(Date));
      expect(data.disambiguationBackfilledAt).toEqual(expect.any(Date));
      expect(data.tracks.createMany.data).toEqual([
        expect.objectContaining({
          artistCredit: 'Cher feat. Christina Aguilera',
          artistMbids: ['a1', 'a2'],
        }),
      ]);
      expect(data.genres.createMany.data).toEqual([
        { genreId: 30, votes: 2 },
        { genreId: 31, votes: 4 },
      ]);
    });
  });

  describe('addArtist on an already-synced artist', () => {
    it('links the caller to its music albums only and starts no fetch', async () => {
      prisma.musicArtist.findUnique.mockResolvedValue({ id: 7 });
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        discographySyncedAt: new Date(),
      });
      prisma.musicAlbum.findMany.mockResolvedValue([
        { id: 1, secondaryTypes: [] },
        { id: 2, secondaryTypes: ['Interview'] },
        { id: 3, secondaryTypes: ['Live'] },
      ]);

      await service.addArtist(ARTIST_MBID, 'user-a');
      await flush();

      expect(prisma.userMusicAlbum.createMany).toHaveBeenCalledWith({
        data: [
          { userId: 'user-a', albumId: 1 },
          { userId: 'user-a', albumId: 3 },
        ],
        skipDuplicates: true,
      });
      expect(redis.set).not.toHaveBeenCalled();
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
    });
  });

  describe('syncDiscography', () => {
    it('links an album the fetch writes to every current follower, in the same transaction', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_NEW)]);
      prisma.userMusicArtist.findMany.mockResolvedValue([{ userId: 'user-a' }, { userId: 'user-b' }]);

      await expect(service.syncDiscography(7, ARTIST_MBID)).resolves.toBe(true);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.userMusicAlbum.createMany).toHaveBeenCalledWith({
        data: [
          { userId: 'user-a', albumId: 101 },
          { userId: 'user-b', albumId: 101 },
        ],
        skipDuplicates: true,
      });
    });

    it('links an album someone already registered to every follower without fetching it again', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_HELD)]);
      prisma.musicAlbum.findUnique.mockResolvedValue({ id: 42 });
      prisma.userMusicArtist.findMany.mockResolvedValue([{ userId: 'user-a' }, { userId: 'user-b' }]);

      await service.syncDiscography(7, ARTIST_MBID);

      expect(musicBrainz.editionsOfReleaseGroup).not.toHaveBeenCalled();
      expect(prisma.userMusicAlbum.createMany).toHaveBeenCalledWith({
        data: [
          { userId: 'user-a', albumId: 42 },
          { userId: 'user-b', albumId: 42 },
        ],
        skipDuplicates: true,
      });
    });

    it('never fetches or writes a non-music release group', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_INTERVIEW, ['Interview'])]);

      await service.syncDiscography(7, ARTIST_MBID);

      expect(musicBrainz.editionsOfReleaseGroup).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    it('writes the rest when one group fails, leaves the artist unsynced, and releases the claim', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_BROKEN), group(GROUP_NEW)]);
      musicBrainz.editionsOfReleaseGroup.mockImplementation(async (groupMbid: string) => {
        if (groupMbid === GROUP_BROKEN) throw musicBrainzError(503);
        return [edition(`ed-${groupMbid}`)];
      });

      await expect(service.syncDiscography(7, ARTIST_MBID)).resolves.toBe(false);

      expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(1);
      expect(prisma.musicAlbum.create.mock.calls[0][0].data.mbid).toBe(GROUP_NEW);
      expect(prisma.musicArtist.update).not.toHaveBeenCalled();
      expect(redis.del).toHaveBeenCalledWith(CLAIM);
    });

    it('stamps discographySyncedAt once every group is written, refreshing the claim after each', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_NEW), group(GROUP_HELD)]);

      await expect(service.syncDiscography(7, ARTIST_MBID)).resolves.toBe(true);

      expect(redis.expire).toHaveBeenCalledTimes(2);
      expect(prisma.musicArtist.update).toHaveBeenCalledWith({
        where: { id: 7 },
        data: { discographySyncedAt: expect.any(Date) },
      });
    });

    it('starts no fetch while another holds the claim, and leaves that claim alone', async () => {
      redis.set.mockResolvedValue(null);

      await expect(service.syncDiscography(7, ARTIST_MBID)).resolves.toBe(false);

      expect(redis.set).toHaveBeenCalledWith(CLAIM, '1', 'EX', expect.any(Number), 'NX');
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
      expect(redis.del).not.toHaveBeenCalled();
    });

    it('starts no second fetch from addArtist while the claim is held', async () => {
      redis.set.mockResolvedValue(null);

      await service.addArtist(ARTIST_MBID, 'user-a');
      await flush();

      expect(redis.set).toHaveBeenCalledWith(CLAIM, '1', 'EX', expect.any(Number), 'NX');
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
    });
  });

  describe('a claim left by a previous process', () => {
    function fakeRedis(keys: string[]) {
      const store = new Set(keys);
      return {
        store,
        scan: jest.fn(async (_cursor: string, _match: string, pattern: string) => {
          const prefix = pattern.replace(/\*$/, '');
          return ['0', [...store].filter((key) => key.startsWith(prefix))];
        }),
        del: jest.fn(async (...del: string[]) => del.filter((key) => store.delete(key)).length),
        set: jest.fn(async (key: string) => {
          if (store.has(key)) return null;
          store.add(key);
          return 'OK';
        }),
        expire: jest.fn().mockResolvedValue(1),
      };
    }

    it('no longer blocks the resume once api has booted, and other keys survive', async () => {
      const store = fakeRedis([CLAIM, 'show:hydrate:603']);
      service = new MusicRegistrationService(
        prisma as unknown as PrismaService,
        store as unknown as RedisService,
        musicBrainz as unknown as MusicBrainzClient,
        images as unknown as ArtistImagesService,
      );
      prisma.userMusicArtist.findFirst.mockResolvedValue({ userId: 'user-a' });

      await service.onApplicationBootstrap();
      await service.resumeIfPending({ id: 7, mbid: ARTIST_MBID, discographySyncedAt: null });
      await flush();

      expect(musicBrainz.releaseGroupsOfArtist).toHaveBeenCalledWith(ARTIST_MBID);
      expect(store.store.has('show:hydrate:603')).toBe(true);
    });
  });

  describe('resumeIfPending', () => {
    it('resumes an unsynced artist someone follows', async () => {
      prisma.userMusicArtist.findFirst.mockResolvedValue({ userId: 'user-a' });

      await service.resumeIfPending({ id: 7, mbid: ARTIST_MBID, discographySyncedAt: null });
      await flush();

      expect(musicBrainz.releaseGroupsOfArtist).toHaveBeenCalledWith(ARTIST_MBID);
    });

    it('never fetches the discography of an artist nobody follows', async () => {
      await service.resumeIfPending({ id: 7, mbid: ARTIST_MBID, discographySyncedAt: null });
      await flush();

      expect(redis.set).not.toHaveBeenCalled();
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
    });
  });
});
