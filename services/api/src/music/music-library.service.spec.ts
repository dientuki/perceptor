import { MusicLibraryService } from './music-library.service';
import { MusicRegistrationService } from './music-registration.service';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { itunesError } from '@/clients/itunes/errors';
import { MusicLibraryView } from './entities/music-library-view.enum';
import { MusicAlbumSort } from './entities/music-album-sort.enum';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { musicBrainzError } from '@/clients/musicbrainz/errors';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';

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
  let acquisition: {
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
      },
      musicGenre: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
      musicTrack: {
        deleteMany: jest.fn(),
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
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
    acquisition = {
      lockEdition: jest.fn().mockResolvedValue(undefined),
      assertNotRetagging: jest.fn().mockResolvedValue(undefined),
      assertNotCleaning: jest.fn().mockResolvedValue(undefined),
      unwindForAlbums: jest.fn().mockResolvedValue(undefined),
    };
    service = new MusicLibraryService(
      prisma as unknown as PrismaService,
      musicBrainz as unknown as MusicBrainzClient,
      registration as unknown as MusicRegistrationService,
      acquisition as unknown as MusicAcquisitionService,
      catalog as unknown as CatalogSourcesService,
      enrichment as unknown as MusicEnrichmentService,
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
          where: {
            id: 7,
            OR: [
              { users: { some: { userId: USER } } },
              { albums: { some: { users: { some: { userId: USER } } } } },
            ],
          },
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

    it('lists only artists with an album the caller owns and has started', async () => {
      await service.page(
        USER,
        MusicLibraryView.ARTISTS,
        MusicAlbumSort.ARTIST,
        null,
        1,
        24,
      );

      const where = { albums: { some: owned } };
      expect(prisma.musicArtist.count).toHaveBeenCalledWith({ where });
      expect(prisma.musicArtist.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
    });

    // Spec 125, REQ-23
    it('searches albums by title, artist or genre without widening the caller scope', async () => {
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
      expect(where.AND[0].OR.slice(0, 2)).toEqual([
        { title: { contains: 'beck' } },
        { artist: { name: { contains: 'beck' } } },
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
            isrcs: [],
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
            isrcs: [],
            artistCredit: 'Cher feat. Christina Aguilera',
            artistMbids: ['a1', 'a2'],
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
      isrcs: [],
      artistCredit: null,
      artistMbids: [],
      recordingDisambiguation: null,
      sourceTrackId: '5',
    };
    let editions: { findMany: jest.Mock };

    beforeEach(() => {
      editions = { findMany: jest.fn().mockResolvedValue(ROWS) };
      Object.assign(prisma, { musicAlbumEdition: editions });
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
        { ...TRACK, albumId: 10 },
      ]);
      expect(prisma.musicAlbum.update.mock.calls[0][0].data).toMatchObject({
        editionSourceId: '200',
        mbid: null,
        editionMbid: null,
        enrichmentCheckedAt: null,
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

    it('answers edition_unsupported for a SPOTIFY album', async () => {
      prisma.musicAlbum.findFirst.mockResolvedValue({
        ...ALBUM_ROW,
        source: 'SPOTIFY',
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
});
