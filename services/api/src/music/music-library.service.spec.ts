import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { appearanceArtistWhere, listedArtistWhere } from './ownership';
import { MusicLibraryService } from './music-library.service';
import { MusicRegistrationService } from './music-registration.service';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { itunesError } from '@/clients/itunes/errors';
import { MusicLibraryView } from './entities/music-library-view.enum';
import { MusicAlbumSort } from './entities/music-album-sort.enum';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { musicBrainzError } from '@/clients/musicbrainz/errors';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { MusicReplaceService } from '@/music-acquisition/music-replace.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { Prisma } from '@prisma/client';
import { TrackArtistLinksService } from './track-artist-links.service';

const ALBUM_GROUP = 'aaaaaaaa-0000-0000-0000-000000000001';
const FOREIGN_GROUP = 'bbbbbbbb-0000-0000-0000-000000000001';
const USER = 'user-a';

// This suite exists because the music library's scoping and removal rules fail
// as successful responses (Spec 125, REQ-8 REQ-15 REQ-16 AC-9 AC-11 AC-16):
// an ownership filter that goes missing hands one user's album to another; a
// removal that keeps the follow lets the next discography resume re-add
// everything the user just removed; one that deletes the artist while
// someone still owns an album of it takes that album from them; one that
// keeps everything after the last owner leaves rows nobody can reach; and an
// edition switch that deletes the tracks before checking the release belongs
// to the album leaves it with a stranger's tracklist. Then (Spec 126, REQ-9 REQ-10 AC-12 AC-15)
// an edition switch that replaces the tracks under a download orphans its files in the downloads
// root, and a last-owner removal that deletes the rows before the unwind succeeds leaves a running
// download and a folder nothing points at any more. Finally, a removal that deletes the album row
// while someone still follows its artist takes it out of that artist's discography for good: the
// discography is never re-read once synced, so the album can no longer be added back from the
// artist page.
describe('MusicLibraryService', () => {
  let service: MusicLibraryService;
  let prisma: Record<string, Record<string, jest.Mock>> & {
    $transaction: jest.Mock;
  };
  let musicBrainz: { release: jest.Mock; editionsOfReleaseGroup: jest.Mock };
  let registration: {
    resumeIfPending: jest.Mock;
    readAppleEditions: jest.Mock;
  };
  let catalog: { album: jest.Mock };
  let enrichment: { enrich: jest.Mock };
  let spotifyTracks: { tracksOf: jest.Mock };
  let moduleRef: { get: jest.Mock };
  let redis: { exists: jest.Mock };
  let replacer: MusicReplaceService;
  let convertQueue: { enqueueClean: jest.Mock };
  let titleStatus: { recomputeMusicAlbum: jest.Mock };
  let trackArtists: { link: jest.Mock };
  let acquisition: {
    lockAlbum: jest.Mock;
    lockEdition: jest.Mock;
    unwindForAlbums: jest.Mock;
    assertNotRetagging: jest.Mock;
    assertNotCleaning: jest.Mock;
  };

  beforeEach(() => {
    prisma = {
      musicAlbum: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        findUniqueOrThrow: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        delete: jest.fn(),
        deleteMany: jest.fn(),
        update: jest.fn(),
      },
      musicArtist: {
        findFirst: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        delete: jest.fn(),
        update: jest.fn(),
      },
      musicTrackArtist: { count: jest.fn().mockResolvedValue(0) },
      musicTrackArtistOverride: { count: jest.fn().mockResolvedValue(0) },
      musicGenre: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      musicTrack: {
        deleteMany: jest.fn(),
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      musicTrackDownload: { count: jest.fn().mockResolvedValue(0) },
      // Spec 172, REQ-11
      mediaSource: { count: jest.fn().mockResolvedValue(0) },
      musicDevice: { updateMany: jest.fn() },
      musicDeviceRule: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
      },
      userMusicAlbum: {
        findFirst: jest.fn().mockResolvedValue(null),
        delete: jest.fn(),
        deleteMany: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
        findMany: jest.fn().mockResolvedValue([]),
      },
      userMusicArtist: {
        deleteMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      $transaction: jest.fn(),
    } as never;
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    musicBrainz = { release: jest.fn(), editionsOfReleaseGroup: jest.fn() };
    registration = { resumeIfPending: jest.fn(), readAppleEditions: jest.fn() };
    catalog = { album: jest.fn() };
    enrichment = { enrich: jest.fn().mockResolvedValue(true) };
    spotifyTracks = { tracksOf: jest.fn() };
    moduleRef = { get: jest.fn().mockReturnValue(spotifyTracks) };
    redis = { exists: jest.fn().mockResolvedValue(0) };
    convertQueue = { enqueueClean: jest.fn().mockResolvedValue(true) };
    trackArtists = { link: jest.fn().mockResolvedValue(undefined) };
    titleStatus = {
      recomputeMusicAlbum: jest.fn().mockResolvedValue(undefined),
    };
    acquisition = {
      lockAlbum: jest.fn().mockResolvedValue(undefined),
      lockEdition: jest.fn().mockResolvedValue(undefined),
      assertNotRetagging: jest.fn().mockResolvedValue(undefined),
      assertNotCleaning: jest.fn().mockResolvedValue(undefined),
      unwindForAlbums: jest.fn().mockResolvedValue(undefined),
    };
    replacer = new MusicReplaceService(
      prisma as unknown as PrismaService,
      acquisition as unknown as MusicAcquisitionService,
      titleStatus as unknown as TitleStatusService,
      convertQueue as unknown as MusicConvertQueueService,
    );
    service = new MusicLibraryService(
      prisma as unknown as PrismaService,
      musicBrainz as unknown as MusicBrainzClient,
      registration as unknown as MusicRegistrationService,
      acquisition as unknown as MusicAcquisitionService,
      catalog as unknown as CatalogSourcesService,
      enrichment as unknown as MusicEnrichmentService,
      moduleRef as unknown as ModuleRef,
      redis as unknown as RedisService,
      replacer,
      convertQueue as unknown as MusicConvertQueueService,
      titleStatus as unknown as TitleStatusService,
      trackArtists as unknown as TrackArtistLinksService,
    );
  });

  describe('removeMusicAlbum', () => {
    beforeEach(() => {
      prisma.musicAlbum.findFirst.mockResolvedValue({ id: 10, artistId: 7 });
    });

    it('stops following the artist when the caller removes their last album of it', async () => {
      prisma.userMusicAlbum.count
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(1);

      await service.removeAlbum(10, USER);

      expect(prisma.userMusicAlbum.count).toHaveBeenNthCalledWith(1, {
        where: { userId: USER, album: { artistId: 7 } },
      });
      expect(prisma.userMusicArtist.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER, artistId: 7 },
      });
    });

    it('keeps following while the caller still holds another album of the artist', async () => {
      prisma.userMusicAlbum.count
        .mockResolvedValueOnce(2)
        .mockResolvedValueOnce(0);
      prisma.userMusicAlbum.findMany.mockResolvedValue([{ userId: USER }]);

      await service.removeAlbum(10, USER);

      expect(prisma.userMusicArtist.deleteMany).not.toHaveBeenCalled();
    });

    it('keeps the album for its other owner and reports it', async () => {
      prisma.userMusicAlbum.findFirst.mockResolvedValue({ userId: 'user-b' });
      prisma.userMusicAlbum.count
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(1);

      await expect(service.removeAlbum(10, USER)).resolves.toEqual({
        deleted: false,
        remainingOwners: 1,
      });
      expect(prisma.musicAlbum.delete).not.toHaveBeenCalled();
      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
    });

    it('unwinds the album downloads before deleting anything when the caller is the last owner', async () => {
      prisma.userMusicAlbum.count.mockResolvedValue(0);

      await service.removeAlbum(10, USER);

      expect(prisma.userMusicAlbum.findFirst).toHaveBeenCalledWith({
        where: { albumId: 10, userId: { not: USER } },
        select: { userId: true },
      });
      expect(acquisition.unwindForAlbums).toHaveBeenCalledWith([10]);
      expect(
        acquisition.unwindForAlbums.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.$transaction.mock.invocationCallOrder[0]);
    });

    it('removes nothing when the unwind fails', async () => {
      acquisition.unwindForAlbums.mockRejectedValue(new Error('redis down'));

      await expect(service.removeAlbum(10, USER)).rejects.toThrow('redis down');
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.userMusicAlbum.delete).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.delete).not.toHaveBeenCalled();
    });

    it('deletes the album but keeps the artist while anyone still owns another album of it', async () => {
      prisma.userMusicAlbum.count
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0);
      prisma.userMusicAlbum.findMany.mockResolvedValue([{ userId: 'user-b' }]);

      await expect(service.removeAlbum(10, USER)).resolves.toEqual({
        deleted: true,
        remainingOwners: 0,
      });
      expect(prisma.musicAlbum.delete).toHaveBeenCalledWith({
        where: { id: 10 },
      });
      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
    });

    it('keeps the album in the discography, unowned, while anyone still follows the artist', async () => {
      prisma.userMusicAlbum.count.mockResolvedValue(0);
      prisma.userMusicArtist.count.mockResolvedValue(1);

      await expect(service.removeAlbum(10, USER)).resolves.toEqual({
        deleted: false,
        remainingOwners: 0,
      });

      expect(acquisition.unwindForAlbums).toHaveBeenCalledWith([10]);
      expect(prisma.userMusicAlbum.delete).toHaveBeenCalledWith({
        where: { userId_albumId: { userId: USER, albumId: 10 } },
      });
      expect(prisma.userMusicArtist.count).toHaveBeenCalledWith({
        where: { artistId: 7 },
      });
      expect(prisma.musicAlbum.delete).not.toHaveBeenCalled();
      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
    });

    it('deletes the artist too when the last owner removes its last held album', async () => {
      prisma.userMusicAlbum.count.mockResolvedValue(0);

      await service.removeAlbum(10, USER);

      expect(prisma.musicAlbum.delete).toHaveBeenCalledWith({
        where: { id: 10 },
      });
      expect(prisma.musicArtist.delete).toHaveBeenCalledWith({
        where: { id: 7 },
      });
    });

    // Spec 154, REQ-11 NFR-5
    it('keeps an artist that still has links when its last held album goes', async () => {
      prisma.userMusicAlbum.count.mockResolvedValue(0);
      prisma.musicTrackArtist.count.mockResolvedValue(1);

      await service.removeAlbum(10, USER);

      expect(prisma.musicTrackArtist.count).toHaveBeenCalledWith({
        where: { artistId: 7 },
      });
      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
    });

    it('refuses an album the caller does not own, and removes nothing', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue(null);

      await expect(service.removeAlbum(10, USER)).rejects.toMatchObject({
        status: 404,
        response: { i18n: { key: ERROR_KEYS.MUSIC_NOT_AVAILABLE } },
      });
      expect(prisma.musicAlbum.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 10, users: { some: { userId: USER } } },
        }),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('removeMusicArtist', () => {
    beforeEach(() => {
      prisma.musicArtist.findFirst.mockResolvedValue({ id: 7 });
    });

    // Spec 154, NFR-5
    it('keeps an artist a compilation still links, without its albums and ready to be re-read', async () => {
      prisma.musicTrackArtist.count.mockResolvedValue(2);

      await expect(service.removeArtist(7, USER)).resolves.toEqual({
        deleted: true,
        remainingOwners: 0,
      });

      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.deleteMany).toHaveBeenCalledWith({
        where: { artistId: 7 },
      });
      expect(prisma.musicArtist.update).toHaveBeenCalledWith({
        where: { id: 7 },
        data: { discographySyncedAt: null },
      });
    });

    it('deletes the artist, and with it every album and track, when the caller was the last holder', async () => {
      await expect(service.removeArtist(7, USER)).resolves.toEqual({
        deleted: true,
        remainingOwners: 0,
      });

      expect(prisma.userMusicAlbum.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER, album: { artistId: 7 } },
      });
      expect(prisma.userMusicArtist.deleteMany).toHaveBeenCalledWith({
        where: { userId: USER, artistId: 7 },
      });
      expect(prisma.musicArtist.delete).toHaveBeenCalledWith({
        where: { id: 7 },
      });
    });

    it('keeps the artist for another owner and drops the albums nobody owns once nobody follows it', async () => {
      prisma.userMusicAlbum.findMany.mockResolvedValue([{ userId: 'user-b' }]);

      await expect(service.removeArtist(7, USER)).resolves.toEqual({
        deleted: false,
        remainingOwners: 1,
      });

      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.deleteMany).toHaveBeenCalledWith({
        where: { artistId: 7, users: { none: {} } },
      });
    });

    it('keeps every album of the discography while another user still follows the artist', async () => {
      prisma.userMusicAlbum.findMany.mockResolvedValue([{ userId: 'user-b' }]);
      prisma.userMusicArtist.findMany.mockResolvedValue([
        { userId: 'user-b' },
        { userId: 'user-c' },
      ]);
      prisma.userMusicArtist.count.mockResolvedValue(2);

      await expect(service.removeArtist(7, USER)).resolves.toEqual({
        deleted: false,
        remainingOwners: 2,
      });

      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.deleteMany).not.toHaveBeenCalled();
    });

    it('unwinds the downloads of every album only the caller owns, and removes nothing when that fails', async () => {
      prisma.musicAlbum.findMany.mockResolvedValue([{ id: 10 }, { id: 11 }]);
      acquisition.unwindForAlbums.mockRejectedValue(new Error('redis down'));

      await expect(service.removeArtist(7, USER)).rejects.toThrow('redis down');

      expect(prisma.musicAlbum.findMany).toHaveBeenCalledWith({
        where: { artistId: 7, users: { none: { userId: { not: USER } } } },
        select: { id: true },
      });
      expect(acquisition.unwindForAlbums).toHaveBeenCalledWith([10, 11]);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
    });
  });

  // Spec 129, REQ-10b: a mark written for the wrong user, or after the last owner's delete has
  // cascaded the shared match away, means the next playlist Sync silently re-adds and re-acquires
  // the album the user just removed (or hides it from someone who never removed it).
  describe('playlist removal marks', () => {
    const OTHER = 'user-b';

    function libraryOver(fake: MusicPrismaFake): MusicLibraryService {
      const flatten = (where: Record<string, any> = {}) => {
        if (!where.album) return where;
        const { album, ...rest } = where;
        return {
          ...rest,
          albumId: { in: fake.rows('musicAlbum', album).map((row) => row.id) },
        };
      };
      const albums = fake.userMusicAlbum;
      fake.userMusicAlbum = {
        ...albums,
        count: (args: Record<string, any> = {}) =>
          albums.count({ ...args, where: flatten(args.where) }),
        findMany: (args: Record<string, any> = {}) =>
          albums.findMany({ ...args, where: flatten(args.where) }),
        deleteMany: (args: Record<string, any> = {}) =>
          albums.deleteMany({ ...args, where: flatten(args.where) }),
      };
      fake.musicTrackArtist = { count: jest.fn().mockResolvedValue(0) };
      fake.userMusicArtist = {
        deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      };
      return new MusicLibraryService(
        fake as unknown as PrismaService,
        musicBrainz as unknown as MusicBrainzClient,
        registration as unknown as MusicRegistrationService,
        acquisition as unknown as MusicAcquisitionService,
        catalog as unknown as CatalogSourcesService,
        enrichment as unknown as MusicEnrichmentService,
        moduleRef as unknown as ModuleRef,
        redis as unknown as RedisService,
        replacer,
        convertQueue as unknown as MusicConvertQueueService,
        titleStatus as unknown as TitleStatusService,
        { link: jest.fn() } as unknown as TrackArtistLinksService,
      );
    }

    function albumWithMatchedTrack(
      fake: MusicPrismaFake,
      artistId: number,
      spotifyTrackId: string,
      owners: string[],
    ) {
      const album = fake.seed('musicAlbum', {
        artistId,
        title: spotifyTrackId,
      });
      const track = fake.seed('musicTrack', { albumId: album.id });
      fake.seed('spotifyTrackMatch', { spotifyTrackId, trackId: track.id });
      for (const userId of owners)
        fake.seed('userMusicAlbum', { userId, albumId: album.id });
      return album;
    }

    function playlistOf(
      fake: MusicPrismaFake,
      userId: string,
      spotifyTrackIds: string[],
    ) {
      const playlist = fake.seed('userMusicPlaylist', {
        userId,
        spotifyId: `pl-${userId}`,
        name: userId,
      });
      spotifyTrackIds.forEach((spotifyTrackId, position) =>
        fake.seed('userMusicPlaylistEntry', {
          playlistId: playlist.id,
          position,
          spotifyTrackId,
          title: 't',
          artistLine: 'a',
        }),
      );
    }

    const marksOf = (fake: MusicPrismaFake, userId: string) =>
      fake
        .rows('userMusicPlaylistRemoval', { userId })
        .map((row) => row.spotifyTrackId)
        .sort();

    it("marks only the caller's playlist entries matched to the removed album", async () => {
      const fake = new MusicPrismaFake();
      const artist = fake.seed('musicArtist', { name: 'Daft Punk' });
      const removed = albumWithMatchedTrack(fake, artist.id, 'sp-removed', [
        USER,
        OTHER,
      ]);
      const track = fake.seed('musicTrack', { albumId: removed.id });
      fake.seed('spotifyTrackMatch', {
        spotifyTrackId: 'sp-only-other',
        trackId: track.id,
      });
      albumWithMatchedTrack(fake, artist.id, 'sp-kept', [USER]);
      playlistOf(fake, USER, ['sp-removed', 'sp-kept', 'sp-removed']);
      playlistOf(fake, OTHER, ['sp-removed', 'sp-only-other']);

      await expect(
        libraryOver(fake).removeAlbum(removed.id, USER),
      ).resolves.toEqual({
        deleted: false,
        remainingOwners: 1,
      });

      expect(marksOf(fake, USER)).toEqual(['sp-removed']);
      expect(marksOf(fake, OTHER)).toEqual([]);
    });

    it("writes the marks before the last owner's delete cascades the shared match away", async () => {
      const fake = new MusicPrismaFake();
      const artist = fake.seed('musicArtist', { name: 'Daft Punk' });
      const album = albumWithMatchedTrack(fake, artist.id, 'sp-1', [USER]);
      playlistOf(fake, USER, ['sp-1']);

      await expect(
        libraryOver(fake).removeAlbum(album.id, USER),
      ).resolves.toEqual({
        deleted: true,
        remainingOwners: 0,
      });

      expect(fake.rows('spotifyTrackMatch')).toEqual([]);
      expect(marksOf(fake, USER)).toEqual(['sp-1']);
    });

    it('marks the entries of every album of a removed artist, and of no other artist', async () => {
      const fake = new MusicPrismaFake();
      const artist = fake.seed('musicArtist', { name: 'Daft Punk' });
      const stranger = fake.seed('musicArtist', { name: 'Air' });
      albumWithMatchedTrack(fake, artist.id, 'sp-homework', [USER]);
      albumWithMatchedTrack(fake, artist.id, 'sp-discovery', [USER, OTHER]);
      albumWithMatchedTrack(fake, stranger.id, 'sp-moon-safari', [USER]);
      playlistOf(fake, USER, ['sp-homework', 'sp-discovery', 'sp-moon-safari']);

      await libraryOver(fake).removeArtist(artist.id, USER);

      expect(marksOf(fake, USER)).toEqual(['sp-discovery', 'sp-homework']);
    });
  });

  // Spec 154, REQ-13; Spec 173, REQ-10
  const listed = [
    {
      OR: [
        { users: { some: { userId: USER } } },
        { albums: { some: { users: { some: { userId: USER } } } } },
      ],
    },
    appearanceArtistWhere(USER),
  ];

  // Spec 173, REQ-10
  // This suite exists because a hand-named artist that "Aparece en" misses, or a
  // replaced catalog link that it keeps listing, shows as a wrong page with no error.
  describe('appearances of an artist', () => {
    it('reads every owned album through a hand row, or a compilation through a catalog link a hand list did not replace', async () => {
      prisma.musicAlbum.findMany.mockResolvedValue([]);

      await service.appearancesOf(7, USER);

      const linked = {
        OR: [
          {
            artistOverrides: { none: {} },
            album: { compilation: true },
            trackArtists: { some: { artistId: 7 } },
          },
          { artistOverrides: { some: { artistId: 7 } } },
        ],
      };
      const args = prisma.musicAlbum.findMany.mock.calls[0][0];
      expect(args.where).toEqual({
        users: { some: { userId: USER } },
        artistId: { not: 7 },
        tracks: { some: linked },
      });
      expect(args.where).not.toHaveProperty('compilation');
      expect(args.include.tracks.where).toEqual(linked);
    });

    it('lists the artists a hand row names in Artistas on any owned album', () => {
      const where = appearanceArtistWhere(USER);

      expect(where.OR).toContainEqual({
        trackArtistOverrides: {
          some: { track: { album: { users: { some: { userId: USER } } } } },
        },
      });
      expect(where.OR).toContainEqual({
        trackArtists: {
          some: {
            track: {
              artistOverrides: { none: {} },
              album: { compilation: true, users: { some: { userId: USER } } },
            },
          },
        },
      });
    });
  });

  // Spec 173, REQ-8
  describe('hand-named artists', () => {
    it('keeps an artist row a hand entry names when its last album goes', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({ id: 10, artistId: 7 });
      prisma.musicTrackArtistOverride.count.mockResolvedValue(1);

      await service.removeAlbum(10, USER);

      expect(prisma.musicTrackArtistOverride.count).toHaveBeenCalledWith({
        where: { artistId: 7 },
      });
      expect(prisma.musicArtist.delete).not.toHaveBeenCalled();
    });

    it('asks for Japanese romanization when only a hand-named artist is Japanese', async () => {
      prisma.musicAlbum.findUnique = jest.fn().mockResolvedValue({
        artist: { name: 'Seal', nameOverride: null },
        tracks: [
          {
            title: 'Crazy',
            titleOverride: null,
            trackArtists: [],
            artistOverrides: [
              { artist: { name: '宇多田ヒカル', nameOverride: null } },
            ],
          },
        ],
      });

      await expect(service.hasJapaneseNames(10)).resolves.toBe(true);
    });

    it('lets an edition switch drop the hand rows with the tracks it replaces', async () => {
      const migrations = join(__dirname, '../../prisma/migrations');
      const dir = readdirSync(migrations).find((name) =>
        name.endsWith('_music_track_artist_overrides'),
      )!;
      const sql = readFileSync(join(migrations, dir, 'migration.sql'), 'utf8');

      expect(sql).toMatch(
        /music_track_artist_overrides_trackId_fkey.*REFERENCES `music_tracks`\(`id`\) ON DELETE CASCADE/,
      );
    });
  });

  // Spec 154, Amendments 0.2.0
  describe('compilation artist link', () => {
    it('links to the Various Artists row only when the caller can open it', async () => {
      prisma.musicArtist.findFirst.mockResolvedValue({ id: 205 });

      await expect(service.compilationArtistId(USER)).resolves.toBe(205);

      const where = prisma.musicArtist.findFirst.mock.calls[0][0].where;
      expect(where.AND[0].OR).toContainEqual({
        mbid: '89ad4ac3-39f7-470e-963a-56509c546377',
      });
      expect(where.AND[1]).toEqual(listedArtistWhere(USER));
    });

    it('answers null when no such row is reachable', async () => {
      await expect(service.compilationArtistId(USER)).resolves.toBeNull();
    });
  });

  describe('scoped reads', () => {
    it('answers null for an album the caller does not own, asking with the caller in the filter', async () => {
      await expect(service.findAlbum(10, USER)).resolves.toBeNull();

      expect(prisma.musicAlbum.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 10, users: { some: { userId: USER } } },
        }),
      );
    });

    it('answers null for an artist the caller neither follows nor holds an album of', async () => {
      await expect(service.findArtist(7, USER)).resolves.toBeNull();

      expect(prisma.musicArtist.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 7, OR: listed },
        }),
      );
      expect(registration.resumeIfPending).not.toHaveBeenCalled();
    });

    it('asks to resume the discography when the caller opens a held artist', async () => {
      const row = {
        id: 7,
        mbid: 'm',
        name: 'n',
        sortName: 'n',
        disambiguation: null,
        artistType: null,
        country: null,
        discographySyncedAt: null,
        genres: [],
      };
      prisma.musicArtist.findFirst.mockResolvedValue(row);

      await service.findArtist(7, USER);

      expect(registration.resumeIfPending).toHaveBeenCalledWith(row);
    });

    it('narrows the library page to the caller, and the genre filter to their albums', async () => {
      await service.page(
        USER,
        MusicLibraryView.ALBUMS,
        MusicAlbumSort.YEAR,
        'rock',
        1,
        24,
      );

      const where = {
        users: { some: { userId: USER } },
        tracks: { some: { status: { not: 'MISSING' } } },
        OR: [
          { genreOverrides: { some: { genre: { name: 'rock' } } } },
          {
            genreOverrides: { none: {} },
            genres: { some: { genre: { name: 'rock' } } },
          },
        ],
      };
      expect(prisma.musicAlbum.count).toHaveBeenCalledWith({ where });
      expect(prisma.musicAlbum.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          orderBy: [
            { firstReleaseDate: 'desc' },
            { title: 'asc' },
            { id: 'asc' },
          ],
          skip: 0,
          take: 24,
        }),
      );
    });
  });

  // Spec 125, REQ-12: a library view that drops the started-track filter fills with a followed
  // artist's whole untouched discography; one that requires COMPLETED hides an album that is
  // half downloaded, and its artist with it.
  describe('started library filters', () => {
    const owned = {
      users: { some: { userId: USER } },
      tracks: { some: { status: { not: 'MISSING' } } },
    };

    // Spec 125, REQ-12 AC-21 AC-25
    it('lists every artist the caller follows or owns an album of, started or not', async () => {
      await service.page(
        USER,
        MusicLibraryView.ARTISTS,
        MusicAlbumSort.ARTIST,
        null,
        1,
        24,
      );

      const where = { AND: [{ OR: listed }] };
      expect(prisma.musicArtist.count).toHaveBeenCalledWith({ where });
      expect(prisma.musicArtist.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
    });

    // Spec 125, REQ-12 REQ-23 AC-25
    it('matches an artist search by the artist name only', async () => {
      await service.page(
        USER,
        MusicLibraryView.ARTISTS,
        MusicAlbumSort.ARTIST,
        null,
        1,
        24,
        'who',
      );

      const { where } = prisma.musicArtist.count.mock.calls[0][0];
      expect(where.AND[1]).toEqual({ name: { contains: 'who' } });
    });

    // Spec 125, REQ-23
    it('searches albums by title only without widening the caller scope', async () => {
      await service.page(
        USER,
        MusicLibraryView.ALBUMS,
        MusicAlbumSort.ARTIST,
        null,
        1,
        24,
        '  beck  ',
      );

      const { where } = prisma.musicAlbum.count.mock.calls[0][0];
      expect(where).toMatchObject(owned);
      expect(where.AND[0].OR).toEqual([
        { title: { contains: 'beck' } },
        { titleOverride: { contains: 'beck' } },
      ]);
    });

    it('lists and counts genres over started albums the caller owns', async () => {
      await service.page(
        USER,
        MusicLibraryView.GENRES,
        MusicAlbumSort.ARTIST,
        null,
        1,
        24,
      );

      const catalog = { album: { ...owned, genreOverrides: { none: {} } } };
      const edited = { album: owned };
      const where = {
        OR: [
          { albums: { some: catalog } },
          { albumOverrides: { some: edited } },
        ],
      };
      expect(prisma.musicGenre.count).toHaveBeenCalledWith({ where });
      expect(prisma.musicGenre.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where,
          select: {
            name: true,
            _count: {
              select: {
                albums: { where: catalog },
                albumOverrides: { where: edited },
              },
            },
          },
        }),
      );
    });
  });

  // Spec 144, REQ-2 AC-1: a view or filter still reading the catalog rows lists an album under a
  // genre its page no longer shows, and hides it under the one it does.
  describe('hand genre list', () => {
    type Album = { id: number; overrides: string[]; catalog: string[] };
    const albums: Album[] = [
      { id: 1, overrides: ['Indie Rock'], catalog: ['pop'] },
      { id: 2, overrides: [], catalog: ['pop'] },
    ];
    const matches = (album: Album, where: any): boolean => {
      if (where.OR && !where.OR.some((sub: any) => matches(album, sub)))
        return false;
      if (where.genreOverrides?.none && album.overrides.length > 0)
        return false;
      const edited = where.genreOverrides?.some?.genre.name;
      if (edited && !album.overrides.includes(edited)) return false;
      const catalog = where.genres?.some.genre.name;
      return !catalog || album.catalog.includes(catalog);
    };
    const row = (album: Album) => ({
      id: album.id,
      secondaryTypes: [],
      enrichedFrom: [],
      firstReleaseDate: null,
      genres: album.catalog.map((name) => ({ votes: 1, genre: { name } })),
      genreOverrides: album.overrides.map((name, position) => ({
        position,
        genre: { name },
      })),
    });

    beforeEach(() => {
      prisma.musicAlbum.findMany.mockImplementation(async ({ where }) =>
        albums.filter((album) => matches(album, where)).map(row),
      );
      prisma.musicGenre.count.mockResolvedValue(2);
      prisma.musicGenre.findMany.mockImplementation(async ({ select }) =>
        ['Indie Rock', 'pop'].map((name) => ({
          name,
          _count: {
            albums: albums.filter(
              (album) =>
                matches(album, select._count.select.albums.where.album) &&
                album.catalog.includes(name),
            ).length,
            albumOverrides: albums.filter((album) =>
              album.overrides.includes(name),
            ).length,
          },
        })),
      );
    });

    const filtered = async (genre: string) =>
      (
        await service.page(
          USER,
          MusicLibraryView.ALBUMS,
          MusicAlbumSort.YEAR,
          genre,
          1,
          24,
        )
      ).albums;

    it('lists an edited album under its hand genre and not under its catalog genre', async () => {
      expect((await filtered('Indie Rock')).map((album) => album.id)).toEqual([
        1,
      ]);
      expect((await filtered('pop')).map((album) => album.id)).toEqual([2]);
      expect((await filtered('Indie Rock'))[0]).toMatchObject({
        genres: ['Indie Rock'],
        genresEdited: true,
      });
    });

    it('counts an edited album under its hand genre only', async () => {
      const page = await service.page(
        USER,
        MusicLibraryView.GENRES,
        MusicAlbumSort.ARTIST,
        null,
        1,
        24,
      );

      expect(page.genres).toEqual([
        { name: 'Indie Rock', albumCount: 1 },
        { name: 'pop', albumCount: 1 },
      ]);
    });
  });

  // Spec 128, REQ-13: a count of DOWNLOADED alone reads a fully filed album as 0 of M, the album
  // page then looks like nothing was ever downloaded, and nothing reports an error.
  describe('downloadedTrackCount', () => {
    it('counts a filed track as well as one waiting to be filed, and nothing else', async () => {
      const fake = new MusicPrismaFake();
      const album = fake.seed('musicAlbum', { title: 'Discovery' });
      const other = fake.seed('musicAlbum', { title: 'Homework' });
      for (const status of [
        'COMPLETED',
        'COMPLETED',
        'DOWNLOADED',
        'ENCODING',
        'QUEUED',
        'MISSING',
        'ERROR',
      ]) {
        fake.seed('musicTrack', { albumId: album.id, status });
      }
      fake.seed('musicTrack', { albumId: other.id, status: 'COMPLETED' });
      const counting = new MusicLibraryService(
        fake as unknown as PrismaService,
        musicBrainz as unknown as MusicBrainzClient,
        registration as unknown as MusicRegistrationService,
        acquisition as unknown as MusicAcquisitionService,
        catalog as unknown as CatalogSourcesService,
        enrichment as unknown as MusicEnrichmentService,
        moduleRef as unknown as ModuleRef,
        redis as unknown as RedisService,
        replacer,
        convertQueue as unknown as MusicConvertQueueService,
        titleStatus as unknown as TitleStatusService,
        { link: jest.fn() } as unknown as TrackArtistLinksService,
      );

      await expect(counting.downloadedTrackCount(album.id)).resolves.toBe(3);
    });
  });

  // Spec 140, REQ-8
  describe('editions of an album from another catalog', () => {
    it('refuses to list or switch them and never asks MusicBrainz', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        id: 10,
        source: 'DISCOGS',
        mbid: null,
        editionMbid: null,
      });

      for (const call of [
        service.editions(10, USER),
        service.setEdition(10, { editionMbid: 'r' }, USER),
      ]) {
        await expect(call).rejects.toMatchObject({
          status: 400,
          response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED } },
        });
      }
      expect(musicBrainz.editionsOfReleaseGroup).not.toHaveBeenCalled();
      expect(musicBrainz.release).not.toHaveBeenCalled();
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('setMusicAlbumEdition', () => {
    beforeEach(() => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        id: 10,
        source: 'MUSICBRAINZ',
        mbid: ALBUM_GROUP,
        editionMbid: 'old',
      });
    });

    it('refuses a release of another release group and leaves the tracks untouched', async () => {
      musicBrainz.release.mockResolvedValue({
        mbid: 'r',
        title: 't',
        releaseGroupMbid: FOREIGN_GROUP,
        barcode: null,
        tracks: [],
      });

      await expect(
        service.setEdition(10, { editionMbid: 'r' }, USER),
      ).rejects.toMatchObject({
        status: 400,
        response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM } },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses a release MusicBrainz does not know as not in the album', async () => {
      musicBrainz.release.mockRejectedValue(musicBrainzError(404));

      await expect(
        service.setEdition(10, { editionMbid: 'nope' }, USER),
      ).rejects.toMatchObject({
        status: 400,
        response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM } },
      });
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
    });

    it('leaves the tracks untouched when MusicBrainz is unreachable', async () => {
      musicBrainz.release.mockRejectedValue(musicBrainzError(503));

      await expect(
        service.setEdition(10, { editionMbid: 'r' }, USER),
      ).rejects.toMatchObject({ status: 503 });
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
    });

    it('replaces the tracklist and the edition in one transaction for a release of the same group', async () => {
      musicBrainz.release.mockResolvedValue({
        mbid: 'new-edition',
        title: 't',
        releaseGroupMbid: ALBUM_GROUP,
        barcode: '123',
        tracks: [
          {
            recordingMbid: 'r1',
            discNumber: 2,
            position: 1,
            title: 'x',
            durationMs: null,
            artistCredit: 'Cher feat. Christina Aguilera',
            artistMbids: ['a1', 'a2'],
            recordingDisambiguation: 'live',
          },
        ],
      });
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 10,
        mbid: ALBUM_GROUP,
        artistId: 7,
        title: 't',
        primaryType: null,
        secondaryTypes: [],
        firstReleaseDate: null,
        coverUrl: null,
        editionMbid: 'new-edition',
        barcode: '123',
        genres: [],
      });

      const album = await service.setEdition(
        10,
        { editionMbid: 'new-edition' },
        USER,
      );

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.musicTrack.deleteMany).toHaveBeenCalledWith({
        where: { albumId: 10 },
      });
      expect(prisma.musicTrack.createMany).toHaveBeenCalledWith({
        data: [
          {
            albumId: 10,
            recordingMbid: 'r1',
            discNumber: 2,
            position: 1,
            title: 'x',
            durationMs: null,
            artistCredit: 'Cher feat. Christina Aguilera',
            artistMbids: ['a1', 'a2'],
            creditedArtists: [],
            recordingDisambiguation: 'live',
          },
        ],
        skipDuplicates: true,
      });
      expect(prisma.musicAlbum.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            disambiguationBackfilledAt: expect.any(Date),
          }),
        }),
      );
      expect(album.editionMbid).toBe('new-edition');
    });

    it('deletes the album download before replacing its tracks instead of refusing', async () => {
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 10,
        mbid: ALBUM_GROUP,
        artistId: 7,
        title: 't',
        primaryType: null,
        secondaryTypes: [],
        firstReleaseDate: null,
        coverUrl: null,
        editionMbid: 'old',
        barcode: null,
        genres: [],
      });
      musicBrainz.release.mockResolvedValue({
        mbid: 'new-edition',
        title: 't',
        releaseGroupMbid: ALBUM_GROUP,
        barcode: null,
        tracks: [],
      });
      const order: string[] = [];
      acquisition.unwindForAlbums.mockImplementation(
        async () => void order.push('unwind'),
      );
      prisma.musicTrack.deleteMany.mockImplementation(async () => {
        order.push('replace');
        return { count: 0 };
      });

      await service.setEdition(10, { editionMbid: 'new-edition' }, USER);

      expect(acquisition.unwindForAlbums).toHaveBeenCalledWith([10]);
      expect(order).toEqual(['unwind', 'replace']);
    });

    it('touches nothing when the chosen edition is already the current one', async () => {
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 10,
        mbid: ALBUM_GROUP,
        artistId: 7,
        title: 't',
        primaryType: null,
        secondaryTypes: [],
        firstReleaseDate: null,
        coverUrl: null,
        editionMbid: 'old',
        barcode: null,
        genres: [],
      });
      musicBrainz.release.mockResolvedValue({
        mbid: 'old',
        title: 't',
        releaseGroupMbid: ALBUM_GROUP,
        barcode: null,
        tracks: [],
      });

      await service.setEdition(10, { editionMbid: 'old' }, USER);

      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses inside the transaction, before replacing a track, when a download appeared meanwhile', async () => {
      musicBrainz.release.mockResolvedValue({
        mbid: 'new-edition',
        title: 't',
        releaseGroupMbid: ALBUM_GROUP,
        barcode: null,
        tracks: [],
      });
      acquisition.lockEdition.mockRejectedValue(
        i18nError.conflict(ERROR_KEYS.MUSIC_EDITION_LOCKED),
      );

      await expect(
        service.setEdition(10, { editionMbid: 'new-edition' }, USER),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_LOCKED } },
      });
      expect(acquisition.lockEdition).toHaveBeenCalledWith(prisma, 10);
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.update).not.toHaveBeenCalled();
    });

    it('refuses an album the caller does not own before asking MusicBrainz', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue(null);

      await expect(
        service.setEdition(10, { editionMbid: 'r' }, USER),
      ).rejects.toMatchObject({
        status: 404,
        response: { i18n: { key: ERROR_KEYS.MUSIC_NOT_AVAILABLE } },
      });
      expect(musicBrainz.release).not.toHaveBeenCalled();
    });
  });

  // Spec 142, REQ-13 AC-4 AC-13
  describe('Apple Music editions', () => {
    const ALBUM_ROW = {
      id: 10,
      source: 'ITUNES',
      sourceId: '100',
      editionSourceId: '100',
      mbid: ALBUM_GROUP,
      editionMbid: 'release-1',
      editionSource: null,
      enrichedFrom: ['MUSICBRAINZ', 'DISCOGS'],
    };
    const ROWS = [
      {
        source: 'ITUNES',
        sourceId: '100',
        storefront: 'US',
        title: 'Roots',
        releaseDate: '1996',
        trackCount: 1,
      },
      {
        source: 'ITUNES',
        sourceId: '200',
        storefront: 'JP',
        title: 'Roots (Deluxe Edition)',
        releaseDate: '1997',
        trackCount: 2,
      },
    ];
    const TRACK = {
      recordingMbid: null,
      discNumber: 1,
      position: 1,
      title: 'Bonus',
      durationMs: 1000,
      artistCredit: null,
      artistMbids: [],
      recordingDisambiguation: null,
      sourceTrackId: '5',
    };
    let editions: { findMany: jest.Mock };

    beforeEach(() => {
      editions = { findMany: jest.fn().mockResolvedValue(ROWS) };
      Object.assign(prisma, { musicAlbumEdition: editions });
      musicBrainz.editionsOfReleaseGroup.mockResolvedValue([]);
      prisma.musicAlbum.findFirst.mockResolvedValue(ALBUM_ROW);
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        ...ALBUM_ROW,
        secondaryTypes: [],
        firstReleaseDate: null,
        genres: [],
      });
      catalog.album.mockResolvedValue({ tracks: [TRACK], barcode: null });
    });

    it('lists the stored editions with their storefront', async () => {
      const list = await service.editions(10, USER);

      expect(
        list.map((e) => [e.sourceId, e.storefront, e.mbid, e.selected]),
      ).toEqual([
        ['100', 'US', null, true],
        ['200', 'JP', null, false],
      ]);
    });

    it('replaces the tracks from the edition storefront and enriches again', async () => {
      await service.setEdition(10, { editionSourceId: '200' }, USER);

      expect(catalog.album).toHaveBeenCalledWith(
        'ITUNES',
        '200',
        undefined,
        'JP',
      );
      expect(prisma.musicTrack.deleteMany).toHaveBeenCalledWith({
        where: { albumId: 10 },
      });
      expect(prisma.musicTrack.createMany.mock.calls[0][0].data).toEqual([
        { ...TRACK, creditedArtists: [], albumId: 10 },
      ]);
      expect(prisma.musicAlbum.update.mock.calls[0][0].data).toMatchObject({
        editionSourceId: '200',
        mbid: null,
        editionMbid: null,
        enrichmentCheckedAt: null,
        filingHoldSince: null,
        enrichedFrom: ['DISCOGS'],
      });
      expect(enrichment.enrich).toHaveBeenCalledWith(10);
    });

    it('is locked, with no track replaced, when a download holds the album', async () => {
      acquisition.lockEdition.mockRejectedValue(
        i18nError.conflict(ERROR_KEYS.MUSIC_EDITION_LOCKED),
      );

      await expect(
        service.setEdition(10, { editionSourceId: '200' }, USER),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_LOCKED } },
      });
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
      expect(enrichment.enrich).not.toHaveBeenCalled();
    });

    it('refuses an id that is not one of the album editions before asking Apple', async () => {
      await expect(
        service.setEdition(10, { editionSourceId: '999' }, USER),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM } },
      });
      expect(catalog.album).not.toHaveBeenCalled();
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
    });

    it('destroys nothing when Apple cannot be read', async () => {
      catalog.album.mockRejectedValue(itunesError('unavailable'));

      await expect(
        service.setEdition(10, { editionSourceId: '200' }, USER),
      ).rejects.toMatchObject({
        response: {
          i18n: {
            key: ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE,
            params: { source: 'Apple Music' },
          },
        },
      });
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
    });

    it('reads the editions from Apple for an album that has none stored', async () => {
      editions.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce(ROWS);

      await expect(service.editions(10, USER)).resolves.toHaveLength(2);

      expect(registration.readAppleEditions).toHaveBeenCalledWith(10, '100');
    });

    it('answers edition_unsupported for a SPOTIFY album with no release group', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...ALBUM_ROW,
        source: 'SPOTIFY',
        mbid: null,
      });

      for (const call of [
        service.editions(10, USER),
        service.setEdition(10, { editionSourceId: '200' }, USER),
      ]) {
        await expect(call).rejects.toMatchObject({
          response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_UNSUPPORTED } },
        });
      }
    });
  });

  // This block exists because an edition switch that goes wrong is a silent loss: the tail of
  // MusicBrainz releases replacing or duplicating the album's own editions shows two radios checked
  // or none, a release switch that unwinds before MusicBrainz answered deletes the user's download
  // for a switch that then fails, a switch back that forgets `editionSource` leaves enrichment
  // skipping the album forever, and a no-op rule that is too loose or too tight either destroys a
  // download for nothing or refuses the way back.
  // Spec 148, REQ-1 REQ-2 REQ-3 REQ-4 REQ-5
  describe('union of Apple/Spotify and MusicBrainz editions', () => {
    const OWN = {
      id: 10,
      source: 'ITUNES',
      sourceId: '100',
      editionSourceId: '100',
      mbid: ALBUM_GROUP,
      editionMbid: 'rel-2',
      editionSource: null as string | null,
      enrichedFrom: [],
      title: 'Roots',
      firstReleaseDate: '1996',
      _count: { tracks: 3 },
    };
    const APPLE_ROWS = [
      {
        source: 'ITUNES',
        sourceId: '100',
        storefront: 'US',
        title: 'Roots',
        releaseDate: '1996',
        trackCount: 1,
      },
      {
        source: 'ITUNES',
        sourceId: '200',
        storefront: 'JP',
        title: 'Roots (JP)',
        releaseDate: '1997',
        trackCount: 2,
      },
    ];
    const release = (mbid: string) => ({
      mbid,
      title: `Release ${mbid}`,
      date: '1996-01-01',
      country: 'US',
      format: 'CD',
      trackCount: 3,
      disambiguation: null,
    });
    const MB_TRACK = {
      recordingMbid: 'rec-1',
      discNumber: 1,
      position: 1,
      title: 'MB title',
      durationMs: 1000,
      artistCredit: 'Artist',
      artistMbids: ['a1'],
      recordingDisambiguation: null,
    };
    const detail = (mbid: string, group = ALBUM_GROUP) => ({
      mbid,
      title: 't',
      releaseGroupMbid: group,
      barcode: '999',
      tracks: [MB_TRACK],
    });
    const rowsOf = async () =>
      (await service.editions(10, USER)).map((e) => [
        e.source,
        e.sourceId,
        e.selected,
      ]);
    const updateData = () => prisma.musicAlbum.update.mock.calls[0][0].data;

    beforeEach(() => {
      Object.assign(prisma, {
        musicAlbumEdition: {
          findMany: jest.fn().mockResolvedValue(APPLE_ROWS),
        },
      });
      prisma.musicAlbum.findFirst.mockResolvedValue({ ...OWN });
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        ...OWN,
        secondaryTypes: [],
        genres: [],
      });
      musicBrainz.editionsOfReleaseGroup.mockResolvedValue([
        release('rel-1'),
        release('rel-2'),
      ]);
      catalog.album.mockResolvedValue({ tracks: [], barcode: null });
    });

    it('lists the own editions first and the MusicBrainz releases after them', async () => {
      expect(await rowsOf()).toEqual([
        ['ITUNES', '100', true],
        ['ITUNES', '200', false],
        ['MUSICBRAINZ', 'rel-1', false],
        ['MUSICBRAINZ', 'rel-2', false],
      ]);
    });

    it('selects only the own edition when enrichment matched a release, never the matched release', async () => {
      const selected = (await rowsOf()).filter((row) => row[2]);

      expect(selected).toEqual([['ITUNES', '100', true]]);
    });

    it('selects only the chosen release after a switch, none of the own editions', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...OWN,
        editionSource: 'MUSICBRAINZ',
      });

      const selected = (await rowsOf()).filter((row) => row[2]);

      expect(selected).toEqual([['MUSICBRAINZ', 'rel-2', true]]);
    });

    it('lists a SPOTIFY album as one own row plus the releases', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...OWN,
        source: 'SPOTIFY',
        sourceId: 'sp1',
        editionSourceId: null,
      });

      const list = await service.editions(10, USER);

      expect(list.map((e) => [e.source, e.sourceId, e.selected])).toEqual([
        ['SPOTIFY', 'sp1', true],
        ['MUSICBRAINZ', 'rel-1', false],
        ['MUSICBRAINZ', 'rel-2', false],
      ]);
      expect(list[0]).toMatchObject({
        title: 'Roots',
        date: '1996',
        trackCount: 3,
        mbid: null,
      });
    });

    it('still lists the own editions when MusicBrainz cannot be reached', async () => {
      musicBrainz.editionsOfReleaseGroup.mockRejectedValue(
        musicBrainzError(503),
      );

      expect(await rowsOf()).toEqual([
        ['ITUNES', '100', true],
        ['ITUNES', '200', false],
      ]);
    });

    it('does not swallow an Apple failure while listing', async () => {
      Object.assign(prisma, {
        musicAlbumEdition: { findMany: jest.fn().mockResolvedValue([]) },
      });
      registration.readAppleEditions.mockRejectedValue(
        itunesError('unavailable'),
      );

      await expect(service.editions(10, USER)).rejects.toMatchObject({
        response: {
          i18n: { key: ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE },
        },
      });
    });

    it('switches to a release: its tracks and MusicBrainz as the edition source, nothing else', async () => {
      musicBrainz.release.mockResolvedValue(detail('rel-1'));
      await service.setEdition(10, { editionMbid: 'rel-1' }, USER);

      expect(acquisition.unwindForAlbums).toHaveBeenCalledWith([10]);
      expect(prisma.musicTrack.createMany.mock.calls[0][0].data).toEqual([
        { ...MB_TRACK, creditedArtists: [], albumId: 10 },
      ]);
      // Spec 154, REQ-12
      expect(trackArtists.link).toHaveBeenCalledWith(10);
      expect(trackArtists.link.mock.invocationCallOrder[0]).toBeGreaterThan(
        prisma.musicTrack.createMany.mock.invocationCallOrder[0],
      );
      const data = updateData();
      expect(data).toMatchObject({
        editionMbid: 'rel-1',
        barcode: '999',
        editionSource: 'MUSICBRAINZ',
      });
      for (const kept of [
        'source',
        'sourceId',
        'title',
        'coverUrl',
        'mbid',
        'enrichmentCheckedAt',
        'editionSourceId',
      ]) {
        expect(data).not.toHaveProperty(kept);
      }
      expect(enrichment.enrich).not.toHaveBeenCalled();
    });

    it('refuses a release of another group with nothing unwound', async () => {
      musicBrainz.release.mockResolvedValue(detail('rel-1', FOREIGN_GROUP));

      await expect(
        service.setEdition(10, { editionMbid: 'rel-1' }, USER),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM } },
      });
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
    });

    it('refuses a release for an Apple album with no release group, without asking MusicBrainz', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...OWN,
        mbid: null,
        editionMbid: null,
      });

      await expect(
        service.setEdition(10, { editionMbid: 'rel-1' }, USER),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM } },
      });
      expect(musicBrainz.release).not.toHaveBeenCalled();
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
    });

    it('unwinds nothing when MusicBrainz is down, so a failed switch loses no download', async () => {
      musicBrainz.release.mockRejectedValue(musicBrainzError(503));

      await expect(
        service.setEdition(10, { editionMbid: 'rel-1' }, USER),
      ).rejects.toMatchObject({ status: 503 });
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
    });

    it('switches back to an Apple edition clearing the edition source and enriching again', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...OWN,
        editionSource: 'MUSICBRAINZ',
      });

      await service.setEdition(10, { editionSourceId: '100' }, USER);

      expect(updateData()).toMatchObject({
        editionSource: null,
        mbid: null,
        editionMbid: null,
      });
      expect(enrichment.enrich).toHaveBeenCalledWith(10);
    });

    it('switches back to a SPOTIFY album with the tracks the port reads', async () => {
      const spotifyTrack = {
        ...MB_TRACK,
        title: 'Spotify title',
        sourceTrackId: 't1',
      };
      spotifyTracks.tracksOf.mockResolvedValue([spotifyTrack]);
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...OWN,
        source: 'SPOTIFY',
        sourceId: 'sp1',
        editionSourceId: null,
        editionSource: 'MUSICBRAINZ',
      });

      await service.setEdition(10, { editionSourceId: 'sp1' }, USER);

      expect(moduleRef.get).toHaveBeenCalledWith('SPOTIFY_ALBUM_TRACKS', {
        strict: false,
      });
      expect(spotifyTracks.tracksOf).toHaveBeenCalledWith('sp1');
      expect(
        prisma.musicTrack.createMany.mock.calls[0][0].data[0],
      ).toMatchObject({
        title: 'Spotify title',
        albumId: 10,
      });
      expect(updateData()).toMatchObject({
        editionSource: null,
        mbid: null,
        editionMbid: null,
        enrichmentCheckedAt: null,
        filingHoldSince: null,
      });
      expect(enrichment.enrich).toHaveBeenCalledWith(10);
    });

    it('unwinds nothing when the Spotify page cannot be read on the way back', async () => {
      spotifyTracks.tracksOf.mockRejectedValue(
        i18nError.serviceUnavailable(ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE),
      );
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...OWN,
        source: 'SPOTIFY',
        sourceId: 'sp1',
        editionSource: 'MUSICBRAINZ',
      });

      await expect(
        service.setEdition(10, { editionSourceId: 'sp1' }, USER),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE } },
      });
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
    });

    it('refuses a Spotify id that is not the album own', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...OWN,
        source: 'SPOTIFY',
        sourceId: 'sp1',
        editionSource: 'MUSICBRAINZ',
      });

      await expect(
        service.setEdition(10, { editionSourceId: 'other' }, USER),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MUSIC_EDITION_NOT_IN_ALBUM } },
      });
      expect(spotifyTracks.tracksOf).not.toHaveBeenCalled();
    });

    // Spec 148, REQ-8
    it('refuses a switch while a search of the same album holds its claim, before reading the catalog', async () => {
      redis.exists.mockResolvedValue(1);

      await expect(
        service.setEdition(10, { editionMbid: 'rel-1' }, USER),
      ).rejects.toMatchObject({
        response: { i18n: { key: ERROR_KEYS.MUSIC_ENRICHMENT_IN_PROGRESS } },
      });
      expect(redis.exists).toHaveBeenCalledWith('music:enrich:10');
      expect(musicBrainz.release).not.toHaveBeenCalled();
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
    });

    describe('no-op rules', () => {
      const nothingTouched = () => {
        expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
        expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
      };

      it('does nothing for the own Apple edition already selected', async () => {
        await service.setEdition(10, { editionSourceId: '100' }, USER);

        nothingTouched();
      });

      it('does nothing for a SPOTIFY album already on its own edition', async () => {
        prisma.musicAlbum.findFirst.mockResolvedValue({
          ...OWN,
          source: 'SPOTIFY',
          sourceId: 'sp1',
          editionSource: null,
        });

        await service.setEdition(10, { editionSourceId: 'sp1' }, USER);

        expect(spotifyTracks.tracksOf).not.toHaveBeenCalled();
        nothingTouched();
      });

      it('does nothing for the release already selected', async () => {
        prisma.musicAlbum.findFirst.mockResolvedValue({
          ...OWN,
          editionSource: 'MUSICBRAINZ',
        });
        musicBrainz.release.mockResolvedValue(detail('rel-2'));

        await service.setEdition(10, { editionMbid: 'rel-2' }, USER);

        nothingTouched();
      });

      it('still switches to the release enrichment matched, which is not selected', async () => {
        musicBrainz.release.mockResolvedValue(detail('rel-2'));

        await service.setEdition(10, { editionMbid: 'rel-2' }, USER);

        expect(acquisition.unwindForAlbums).toHaveBeenCalledWith([10]);
        expect(updateData()).toMatchObject({ editionSource: 'MUSICBRAINZ' });
      });
    });
  });

  // This block exists because the switch now deletes files: a catalog read that fails after the
  // unwind, or the current edition treated as a different one, destroys the album's downloads and
  // library files for a switch that never happens, and answers with an unrelated error or none.
  // Spec 151, REQ-4 NFR-4 AC-6 AC-10
  describe('read before write', () => {
    const base = {
      id: 10,
      mbid: ALBUM_GROUP,
      editionMbid: 'old',
      sourceId: '100',
      editionSourceId: '100',
      editionSource: null as string | null,
      enrichedFrom: [],
      secondaryTypes: [],
      firstReleaseDate: null,
      genres: [],
    };
    const apple = { source: 'ITUNES', sourceId: '200', storefront: 'JP' };

    const onAlbum = (over: Record<string, unknown>) => {
      prisma.musicAlbum.findFirst.mockResolvedValue({ ...base, ...over });
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        ...base,
        ...over,
      });
    };
    const nothingWritten = () => {
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(prisma.musicTrack.deleteMany).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.update).not.toHaveBeenCalled();
    };

    beforeEach(() => {
      Object.assign(prisma, {
        musicAlbumEdition: { findMany: jest.fn().mockResolvedValue([apple]) },
      });
    });

    it.each([
      [
        'MusicBrainz',
        { source: 'MUSICBRAINZ' },
        { editionMbid: 'new' },
        () => musicBrainz.release.mockRejectedValue(musicBrainzError(503)),
      ],
      [
        'Apple',
        { source: 'ITUNES' },
        { editionSourceId: '200' },
        () => catalog.album.mockRejectedValue(itunesError('unavailable')),
      ],
      [
        'Spotify',
        { source: 'SPOTIFY', sourceId: 'sp1', editionSource: 'MUSICBRAINZ' },
        { editionSourceId: 'sp1' },
        () => spotifyTracks.tracksOf.mockRejectedValue(new Error('down')),
      ],
    ])(
      'writes and unwinds nothing when the %s read fails, forced or not',
      async (_, album, reference, fail) => {
        onAlbum(album);
        fail();

        await expect(
          service.setEdition(10, reference as never, USER, true),
        ).rejects.toThrow();
        nothingWritten();
      },
    );

    it.each([
      ['MusicBrainz', { source: 'MUSICBRAINZ' }, { editionMbid: 'old' }],
      [
        'Apple',
        { source: 'ITUNES', sourceId: '200', editionSourceId: '200' },
        { editionSourceId: '200' },
      ],
      [
        'Spotify',
        { source: 'SPOTIFY', sourceId: 'sp1' },
        { editionSourceId: 'sp1' },
      ],
    ])(
      'treats the current %s edition as nothing to do',
      async (_, album, reference) => {
        onAlbum(album);
        musicBrainz.release.mockResolvedValue({
          mbid: 'old',
          releaseGroupMbid: ALBUM_GROUP,
          barcode: null,
          tracks: [],
        });

        await service.setEdition(10, reference, USER);

        nothingWritten();
        expect(enrichment.enrich).not.toHaveBeenCalled();
      },
    );
  });

  // This block exists because the gate stands between a click and deleted library files: a switch
  // that unwinds, creates a run or writes tracks without the user's acceptance destroys downloads
  // and files and answers a refusal or a success; one that creates a run when nothing is filed
  // leaves the album waiting for a clean no worker will ever report.
  // Spec 151, REQ-1 REQ-2 NFR-4
  describe('replacement gate', () => {
    let fake: MusicPrismaFake;
    let gated: MusicLibraryService;
    let albumId: number;

    const tracksOf = () => fake.rows('musicTrack', { albumId });
    const runs = () => fake.rows('musicAlbumClean');
    const switchTo = (force?: boolean) =>
      gated.setEdition(albumId, { editionMbid: 'new' }, USER, force);

    beforeEach(() => {
      fake = new MusicPrismaFake();
      const album = fake.seed('musicAlbum', {
        artistId: 1,
        source: 'MUSICBRAINZ',
        mbid: ALBUM_GROUP,
        editionMbid: 'old',
        secondaryTypes: [],
        genres: [],
        genreOverrides: [],
      });
      albumId = album.id as number;
      for (const position of [1, 2]) {
        fake.seed('musicTrack', {
          albumId,
          discNumber: 1,
          position,
          title: `Old ${position}`,
        });
      }
      fake.musicAlbum.findFirst = async () => ({ ...album });
      musicBrainz.release.mockResolvedValue({
        mbid: 'new',
        releaseGroupMbid: ALBUM_GROUP,
        barcode: null,
        tracks: [{ discNumber: 1, position: 1, title: 'New' }],
      });
      gated = new MusicLibraryService(
        fake as unknown as PrismaService,
        musicBrainz as unknown as MusicBrainzClient,
        registration as unknown as MusicRegistrationService,
        acquisition as unknown as MusicAcquisitionService,
        catalog as unknown as CatalogSourcesService,
        enrichment as unknown as MusicEnrichmentService,
        moduleRef as unknown as ModuleRef,
        redis as unknown as RedisService,
        new MusicReplaceService(
          fake as unknown as PrismaService,
          acquisition as unknown as MusicAcquisitionService,
          titleStatus as unknown as TitleStatusService,
          convertQueue as unknown as MusicConvertQueueService,
        ),
        convertQueue as unknown as MusicConvertQueueService,
        titleStatus as unknown as TitleStatusService,
        { link: jest.fn() } as unknown as TrackArtistLinksService,
      );
    });

    it('refuses without force on an album with files, touching nothing', async () => {
      tracksOf()[0].filePath = 'Music/A/01.flac';

      await expect(switchTo()).rejects.toMatchObject({
        status: 409,
        response: {
          i18n: {
            key: ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED,
            params: { files: 1, inFlight: 0 },
          },
        },
      });
      expect(acquisition.unwindForAlbums).not.toHaveBeenCalled();
      expect(runs()).toHaveLength(0);
      expect(tracksOf().map((track) => track.title)).toEqual([
        'Old 1',
        'Old 2',
      ]);
    });

    it('keeps the old tracks and starts a clean over every file when forced', async () => {
      Object.assign(tracksOf()[0], { filePath: 'Music/A/01.flac' });
      Object.assign(tracksOf()[1], {
        filePath: 'Music/A/02.flac',
        fileAdopted: true,
      });

      await switchTo(true);

      expect(tracksOf().map((track) => track.title)).toEqual([
        'Old 1',
        'Old 2',
      ]);
      expect(runs()).toHaveLength(1);
      expect(runs()[0]).toMatchObject({ switchAfter: true, switched: false });
      expect(runs()[0].switchTarget).toMatchObject({
        album: { editionMbid: 'new' },
      });
      expect(
        fake.rows('musicAlbumCleanItem').map((item) => item.allowAdopted),
      ).toEqual([false, true]);
      expect(convertQueue.enqueueClean).toHaveBeenCalledTimes(2);
    });

    it('unwinds and switches at once when work is in flight and no file exists', async () => {
      tracksOf()[0].status = 'DOWNLOADING';

      await switchTo(true);

      expect(acquisition.unwindForAlbums).toHaveBeenCalledWith([albumId]);
      expect(runs()).toHaveLength(0);
      expect(tracksOf().map((track) => track.title)).toEqual(['New']);
    });

    describe('applyPendingSwitch', () => {
      let cleanId: number;

      beforeEach(async () => {
        tracksOf()[0].filePath = 'Music/A/01.flac';
        await switchTo(true);
        cleanId = runs()[0].id as number;
        tracksOf()[0].filePath = null;
      });

      it('replaces the tracklist once however often it runs at once', async () => {
        const replaced = jest.spyOn(fake.musicTrack, 'createMany');

        await Promise.all([
          gated.applyPendingSwitch(cleanId),
          gated.applyPendingSwitch(cleanId),
        ]);

        expect(replaced).toHaveBeenCalledTimes(1);
        expect(tracksOf().map((track) => track.title)).toEqual(['New']);
        expect(runs()[0]).toMatchObject({
          switched: true,
          switchTarget: null,
        });
      });

      it('keeps the old tracks and gives up when the album started downloading', async () => {
        acquisition.lockEdition.mockRejectedValue(
          i18nError.conflict(ERROR_KEYS.MUSIC_EDITION_LOCKED),
        );

        await expect(
          gated.applyPendingSwitch(cleanId),
        ).resolves.toBeUndefined();

        expect(tracksOf()).toHaveLength(2);
        expect(runs()[0]).toMatchObject({
          switched: false,
          switchTarget: null,
        });
      });

      it('abandons a malformed target without touching a track', async () => {
        runs()[0].switchTarget = {
          tracks: [{ title: 'half' }],
          album: {},
          enrichAfter: false,
        } as Prisma.JsonObject;

        await gated.applyPendingSwitch(cleanId);

        expect(tracksOf()).toHaveLength(2);
        expect(runs()[0]).toMatchObject({
          switched: false,
          switchTarget: null,
        });
      });
    });
  });

  // This block exists because the re-read before an automatic download fails silently both ways:
  // treated as an edition switch to the current edition it does nothing, and a pre-order's 3 tracks
  // are downloaded as the whole album; written without looking, it deletes the tracks that hold a
  // file or a download and orphans them, or empties an album whose catalog answered with nothing.
  // Spec 155, REQ-8 AC-9
  describe('rereadTracklist', () => {
    let fake: MusicPrismaFake;
    let rereader: MusicLibraryService;
    let albumId: number;

    const listed = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        discNumber: 1,
        position: i + 1,
        title: `Track ${i + 1}`,
        durationMs: 1000,
      }));
    const titles = () =>
      fake.rows('musicTrack', { albumId }).map((track) => track.title);
    const stored = ['Track 1', 'Track 2', 'Track 3'];

    const onAlbum = (over: Record<string, unknown>) => {
      const album = fake.seed('musicAlbum', {
        artistId: 1,
        mbid: ALBUM_GROUP,
        sourceId: 'own',
        editionMbid: null,
        editionSourceId: null,
        editionSource: null,
        enrichedFrom: [],
        secondaryTypes: [],
        genres: [],
        ...over,
      });
      albumId = album.id as number;
      for (const track of listed(3))
        fake.seed('musicTrack', { albumId, ...track });
      fake.musicAlbum.findFirst = async () => ({ ...album });
      fake.musicAlbum.findUniqueOrThrow = async () => ({ ...album });
    };
    const onApple = () => onAlbum({ source: 'ITUNES', sourceId: '100' });
    const catalogLists = (count: number) =>
      catalog.album.mockResolvedValue({ tracks: listed(count), barcode: null });

    beforeEach(() => {
      fake = new MusicPrismaFake();
      Object.assign(fake, {
        musicAlbumEdition: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ sourceId: '100', storefront: 'US' }]),
        },
      });
      rereader = new MusicLibraryService(
        fake as unknown as PrismaService,
        musicBrainz as unknown as MusicBrainzClient,
        registration as unknown as MusicRegistrationService,
        acquisition as unknown as MusicAcquisitionService,
        catalog as unknown as CatalogSourcesService,
        enrichment as unknown as MusicEnrichmentService,
        moduleRef as unknown as ModuleRef,
        redis as unknown as RedisService,
        replacer,
        convertQueue as unknown as MusicConvertQueueService,
        titleStatus as unknown as TitleStatusService,
        trackArtists as unknown as TrackArtistLinksService,
      );
    });

    it.each([
      ['Apple', { source: 'ITUNES', sourceId: '100' }],
      ['Spotify', { source: 'SPOTIFY', sourceId: 'sp1' }],
      ['MusicBrainz', { source: 'MUSICBRAINZ', editionMbid: 'rel' }],
      [
        'MusicBrainz edition of an Apple',
        { source: 'ITUNES', editionSource: 'MUSICBRAINZ', editionMbid: 'rel' },
      ],
    ])(
      'writes the longer tracklist of the current %s edition',
      async (_, album) => {
        onAlbum(album);
        catalogLists(11);
        spotifyTracks.tracksOf.mockResolvedValue(listed(11));
        musicBrainz.release.mockResolvedValue({
          mbid: 'rel',
          releaseGroupMbid: ALBUM_GROUP,
          barcode: null,
          tracks: listed(11),
        });

        await expect(rereader.rereadTracklist(albumId)).resolves.toEqual({
          trackCount: 11,
        });

        expect(titles()).toHaveLength(11);
        expect(titleStatus.recomputeMusicAlbum).toHaveBeenCalledWith(albumId);
      },
    );

    it.each([
      [
        'a filed track',
        () => {
          fake.rows('musicTrack', { albumId })[0].filePath = 'Music/A/01.flac';
        },
      ],
      [
        'a track download',
        () => {
          fake.seed('musicTrackDownload', {
            trackId: fake.rows('musicTrack', { albumId })[0].id,
          });
        },
      ],
      [
        'a source',
        () => {
          fake.seed('mediaSource', { musicAlbumId: albumId });
        },
      ],
    ])('keeps the stored tracks of an album with %s', async (_, hold) => {
      onApple();
      catalogLists(11);
      hold();

      await expect(rereader.rereadTracklist(albumId)).resolves.toEqual({
        trackCount: 3,
      });

      expect(titles()).toEqual(stored);
      expect(catalog.album).not.toHaveBeenCalled();
    });

    it('keeps the tracks when one is filed while the catalog is being read', async () => {
      onApple();
      catalog.album.mockImplementation(async () => {
        fake.rows('musicTrack', { albumId })[0].filePath = 'Music/A/01.flac';
        return { tracks: listed(11), barcode: null };
      });

      await expect(rereader.rereadTracklist(albumId)).resolves.toEqual({
        trackCount: 3,
      });

      expect(titles()).toEqual(stored);
    });

    it('answers 0 and deletes nothing when the catalog lists no track', async () => {
      onApple();
      catalogLists(0);

      await expect(rereader.rereadTracklist(albumId)).resolves.toEqual({
        trackCount: 0,
      });

      expect(titles()).toEqual(stored);
    });

    it('writes nothing when the tracklist did not change', async () => {
      onApple();
      catalogLists(3);
      const deleted = jest.spyOn(fake.musicTrack, 'deleteMany');

      await expect(rereader.rereadTracklist(albumId)).resolves.toEqual({
        trackCount: 3,
      });

      expect(deleted).not.toHaveBeenCalled();
      expect(enrichment.enrich).not.toHaveBeenCalled();
      expect(fake.rows('musicAlbum')[0].mbid).toBe(ALBUM_GROUP);
    });

    it('keeps the tracks of a Discogs album, which has no reader', async () => {
      onAlbum({ source: 'DISCOGS', mbid: null });

      await expect(rereader.rereadTracklist(albumId)).resolves.toEqual({
        trackCount: 3,
      });

      expect(titles()).toEqual(stored);
      expect(catalog.album).not.toHaveBeenCalled();
    });

    it('leaves an edition switch to the current edition doing nothing', async () => {
      onApple();
      catalogLists(11);

      await rereader.setEdition(albumId, { editionSourceId: '100' }, USER);

      expect(titles()).toEqual(stored);
      expect(catalog.album).not.toHaveBeenCalled();
    });
  });

  // Spec 180, REQ-5
  it('reads the artist directory once for a whole track list', async () => {
    const row = (id: number) => ({
      id,
      title: 'One',
      downloads: [],
      creditedArtists: [],
      trackArtists: [],
      artistOverrides: [],
      filePath: null,
      album: { compilation: false, artist: { name: 'A', genres: [] } },
    });
    prisma.musicTrack.findMany.mockResolvedValue([row(1), row(2)]);

    await service.tracksOf(10);

    expect(prisma.musicArtist.findMany).toHaveBeenCalledTimes(1);
  });
});
