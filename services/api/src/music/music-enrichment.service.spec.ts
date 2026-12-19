import { MusicCatalogSource, Prisma } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { itunesError } from '@/clients/itunes/errors';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { MusicCatalogLinkService } from './music-catalog-link.service';
import { coverUrl } from './cover';
import { TrackArtistLinksService } from './track-artist-links.service';

import { applyRockNacionalSafely } from './rock-nacional';

jest.mock('./rock-nacional', () => ({
  ...jest.requireActual<object>('./rock-nacional'),
  applyRockNacionalSafely: jest.fn().mockResolvedValue(undefined),
}));

const applier = jest.mocked(applyRockNacionalSafely);

const { MUSICBRAINZ, ITUNES } = MusicCatalogSource;
const MBID = '22222222-2222-2222-2222-222222222222';

const FOUND = {
  source: ITUNES,
  sourceId: '9',
  coverUrl: 'https://apple/250.jpg',
  coverOriginalUrl: 'https://apple/3000.jpg',
  genres: [
    { name: 'Rock', votes: 2 },
    { name: 'Pop', votes: 1 },
  ],
  firstReleaseDate: '2004-05-06',
};

// This suite exists because enrichment writes over catalog data with nobody
// watching: a filled MusicBrainz field replaced by another catalog's value
// changes the tags on the next filing, a network blip read as "the Cover Art
// Archive has no cover" replaces a cover that exists, and a marker stamped
// after a failure means the album is never enriched (Spec 140, REQ-13 AC-12).
describe('MusicEnrichmentService', () => {
  let service: MusicEnrichmentService;
  let row: Record<string, unknown>;
  let genreRows: number;
  let prisma: {
    musicAlbum: { findUnique: jest.Mock; updateMany: jest.Mock };
    musicGenre: { createMany: jest.Mock; findMany: jest.Mock };
    musicAlbumGenre: { count: jest.Mock; createMany: jest.Mock };
    musicAlbumGenreOverride: Record<string, jest.Mock>;
    musicAlbumAlias: { findMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let catalog: {
    enabledSources: jest.Mock;
    albumByBarcode: jest.Mock;
    appleAlbumsByBarcode?: jest.Mock;
    album?: jest.Mock;
  };
  let fetchMock: jest.SpyInstance;
  let musicBrainz: Record<string, jest.Mock>;
  let links: { link: jest.Mock };
  let redis: { set: jest.Mock; del: jest.Mock };
  let trackArtists: { link: jest.Mock };

  beforeEach(() => {
    applier.mockClear();
    genreRows = 0;
    row = {
      id: 5,
      mbid: MBID,
      source: MUSICBRAINZ,
      title: 'Roots',
      barcode: '0123',
      firstReleaseDate: null,
      coverUrl: coverUrl(MBID),
      coverOriginalUrl: null,
      enrichedFrom: [],
      enrichmentCheckedAt: null,
      artistId: 1,
      sourceId: MBID,
      editionSourceId: null,
      editionSource: null,
      editions: [],
      tracks: [],
      artist: { name: 'Beckett', source: MUSICBRAINZ, catalogLinks: [] },
    };
    prisma = {
      musicAlbum: {
        findUnique: jest.fn(async () => ({
          ...row,
          _count: { genres: genreRows },
        })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      musicGenre: {
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([
          { id: 1, name: 'Rock' },
          { id: 2, name: 'Pop' },
        ]),
      },
      musicAlbumGenre: {
        count: jest.fn(async () => genreRows),
        createMany: jest.fn(),
      },
      // Spec 144, REQ-3
      musicAlbumGenreOverride: {
        create: jest.fn(),
        createMany: jest.fn(),
        update: jest.fn(),
        upsert: jest.fn(),
        delete: jest.fn(),
        deleteMany: jest.fn(),
      },
      musicAlbumAlias: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn((fn) => fn(prisma)),
    };
    catalog = {
      enabledSources: jest.fn().mockResolvedValue([MUSICBRAINZ, ITUNES]),
      albumByBarcode: jest.fn().mockResolvedValue(FOUND),
    };
    musicBrainz = {};
    trackArtists = { link: jest.fn().mockResolvedValue(undefined) };
    links = { link: jest.fn().mockResolvedValue(true) };
    redis = {
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
    };
    fetchMock = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue({ status: 404 } as Response);
    service = new MusicEnrichmentService(
      prisma as unknown as PrismaService,
      catalog as unknown as CatalogSourcesService,
      musicBrainz as unknown as MusicBrainzClient,
      links as unknown as MusicCatalogLinkService,
      redis as unknown as RedisService,
      trackArtists as unknown as TrackArtistLinksService,
    );
  });

  afterEach(() => fetchMock.mockRestore());

  const writes = () =>
    prisma.musicAlbum.updateMany.mock.calls.map((call) => call[0].data);
  const stamped = () => writes().some((data) => 'enrichmentCheckedAt' in data);

  // Spec 175, REQ-6
  const expectRockNacionalAfterGenreWrite = () => {
    expect(applier).toHaveBeenCalledTimes(1);
    expect(applier).toHaveBeenCalledWith(prisma, expect.anything(), 1, [5]);
    const creates = prisma.musicAlbumGenre.createMany.mock.invocationCallOrder;
    expect(applier.mock.invocationCallOrder[0]).toBeGreaterThan(
      Math.max(...creates),
    );
  };

  // Spec 148, REQ-3
  it('does nothing for an album whose selected edition is a MusicBrainz release', async () => {
    row.editionSource = MUSICBRAINZ;

    await expect(service.enrich(5)).resolves.toBe(true);

    expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();
    expect(catalog.albumByBarcode).not.toHaveBeenCalled();
  });

  it('fills every empty field, guarding each write on the field still being empty', async () => {
    await service.enrich(5);

    expect(prisma.musicAlbum.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 5, coverUrl: coverUrl(MBID), coverOriginalUrl: null },
      data: {
        coverUrl: FOUND.coverUrl,
        coverOriginalUrl: FOUND.coverOriginalUrl,
      },
    });
    expect(prisma.musicAlbumGenre.createMany.mock.calls[0][0].data).toEqual([
      { genreId: 1, votes: 2, albumId: 5 },
      { genreId: 2, votes: 1, albumId: 5 },
    ]);
    expect(writes()).toContainEqual({ firstReleaseDate: '2004-05-06' });
    expect(writes()).toContainEqual({ enrichedFrom: [ITUNES] });
    expect(stamped()).toBe(true);
  });

  // Spec 175, REQ-6
  it('re-applies Rock Nacional after the empty-genres fill', async () => {
    await service.enrich(5);

    expectRockNacionalAfterGenreWrite();
  });

  it('refines a year-only date but never replaces a different one', async () => {
    row.firstReleaseDate = '1999';
    await service.enrich(5);
    expect(writes().some((data) => 'firstReleaseDate' in data)).toBe(false);

    row.firstReleaseDate = '2004';
    await service.enrich(5);
    expect(writes()).toContainEqual({ firstReleaseDate: '2004-05-06' });
  });

  it('never overwrites genres or a full date, and keeps a cover the archive has', async () => {
    genreRows = 1;
    row.firstReleaseDate = '2004-01-01';
    fetchMock.mockResolvedValue({ status: 307 });

    await service.enrich(5);

    expect(prisma.musicAlbumGenre.createMany).not.toHaveBeenCalled();
    expect(writes()).toEqual([{ enrichmentCheckedAt: expect.any(Date) }]);
  });

  it.each([
    ['a server error', () => fetchMock.mockResolvedValue({ status: 503 })],
    [
      'a network error',
      () => fetchMock.mockRejectedValue(new Error('ECONNRESET')),
    ],
  ])(
    'keeps the cover and leaves the album unchecked on %s from the archive',
    async (_, fail) => {
      fail();

      await expect(service.enrich(5)).resolves.toBe(false);

      expect(writes().some((data) => 'coverUrl' in data)).toBe(false);
      expect(stamped()).toBe(false);
    },
  );

  it('leaves the marker null when a catalog fails', async () => {
    catalog.albumByBarcode.mockRejectedValue(itunesError('unavailable'));

    await expect(service.enrich(5)).resolves.toBe(false);

    expect(writes()).toEqual([]);
  });

  // Spec 144, REQ-3 AC-4
  it('never writes the hand genre list while filling the catalog genres', async () => {
    await service.enrich(5);

    expect(prisma.musicAlbumGenre.createMany).toHaveBeenCalled();
    for (const write of Object.values(prisma.musicAlbumGenreOverride))
      expect(write).not.toHaveBeenCalled();
  });

  it('never looks a checked album up again', async () => {
    row.enrichmentCheckedAt = new Date();

    await service.enrich(5);

    expect(catalog.albumByBarcode).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  // Spec 154, REQ-10 REQ-12
  it('links the track artists only after the album is marked checked', async () => {
    await service.enrich(5);

    expect(trackArtists.link).toHaveBeenCalledWith(5);
    const stamp = prisma.musicAlbum.updateMany.mock.calls.findIndex(
      (call) => 'enrichmentCheckedAt' in call[0].data,
    );
    expect(
      prisma.musicAlbum.updateMany.mock.invocationCallOrder[stamp],
    ).toBeLessThan(trackArtists.link.mock.invocationCallOrder[0]);
  });

  // Spec 142, REQ-7 REQ-8 REQ-9 NFR-4
  describe('MusicBrainz step for an Apple album', () => {
    const RELEASE = {
      mbid: 'release-1',
      releaseGroupMbid: MBID,
      title: 'Roots',
      barcode: '999',
      tracks: [
        {
          recordingMbid: 'rec-1',
          discNumber: 1,
          position: 1,
          title: 'Mist Ache',
          durationMs: 101_000,
          artistCredit: 'Beckett feat. X',
          artistMbids: ['artist-1'],
          recordingDisambiguation: 'remix',
        },
      ],
    };

    beforeEach(() => {
      Object.assign(row, {
        mbid: null,
        source: ITUNES,
        sourceId: '9',
        editionSourceId: '9',
        barcode: null,
        firstReleaseDate: '2004',
        coverUrl: 'https://apple/250.jpg',
        coverOriginalUrl: 'https://apple/3000.jpg',
        tracks: [{ id: 41, discNumber: 1, position: 1, durationMs: 100_000 }],
        artist: {
          name: 'Beckett',
          source: ITUNES,
          catalogLinks: [{ source: MUSICBRAINZ, sourceId: 'artist-1' }],
        },
      });
      genreRows = 1;
      musicBrainz.releaseGroupsOfArtist = jest
        .fn()
        .mockResolvedValue([{ mbid: MBID, title: 'Roots' }]);
      musicBrainz.editionsOfReleaseGroup = jest
        .fn()
        .mockResolvedValue([{ mbid: 'release-1', trackCount: 1 }]);
      musicBrainz.release = jest.fn().mockResolvedValue(RELEASE);
      musicBrainz.searchAlbumReleases = jest.fn().mockResolvedValue([]);
      musicBrainz.releaseGroup = jest.fn().mockResolvedValue({
        genres: [{ name: 'Rock', votes: 3 }],
      });
      Object.assign(prisma, {
        musicTrack: { updateMany: jest.fn() },
        musicArtistGenre: { findMany: jest.fn().mockResolvedValue([]) },
      });
      Object.assign(prisma.musicAlbumGenre, {
        deleteMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      });
      prisma.musicGenre.findMany.mockResolvedValue([{ id: 1, name: 'Rock' }]);
    });

    const trackWrites = () => (prisma as any).musicTrack.updateMany;

    // Spec 154, REQ-10
    it('stores the artists MusicBrainz separates for the matched tracks', async () => {
      const artists = [
        {
          name: 'Beckett',
          mbid: 'artist-1',
          source: MUSICBRAINZ,
          sourceId: 'artist-1',
        },
        {
          name: 'X',
          mbid: 'artist-2',
          source: MUSICBRAINZ,
          sourceId: 'artist-2',
        },
      ];
      musicBrainz.release.mockResolvedValue({
        ...RELEASE,
        tracks: [{ ...RELEASE.tracks[0], artists }],
      });

      await service.enrich(5);

      expect(trackWrites().mock.calls[0][0].data.creditedArtists).toEqual(
        artists,
      );
    });

    it('fills ids, credits and genres but never a title, duration, date or cover', async () => {
      await service.enrich(5);

      expect(writes()).toContainEqual({
        mbid: MBID,
        editionMbid: 'release-1',
        barcode: '999',
      });
      expect(trackWrites()).toHaveBeenCalledWith({
        where: { id: 41 },
        data: {
          recordingMbid: 'rec-1',
          artistCredit: 'Beckett feat. X',
          artistMbids: ['artist-1'],
          recordingDisambiguation: 'remix',
        },
      });
      expect((prisma.musicAlbumGenre as any).deleteMany).toHaveBeenCalledWith({
        where: { albumId: 5, fromApple: false },
      });
      for (const data of writes()) {
        for (const field of [
          'title',
          'firstReleaseDate',
          'coverUrl',
          'coverOriginalUrl',
        ]) {
          expect(data).not.toHaveProperty(field);
        }
      }
      expect(writes()).toContainEqual({ enrichedFrom: [MUSICBRAINZ] });
      expect(stamped()).toBe(true);
    });

    // Spec 142, REQ-8 REQ-17
    it('hits a barcode that Apple resolves to the selected collection among others', async () => {
      row.artist = {
        name: 'Beckett',
        source: ITUNES,
        country: 'SE',
        catalogLinks: [],
      };
      Object.assign(prisma, {
        musicArtistCatalogLink: { findMany: jest.fn().mockResolvedValue([]) },
      });
      musicBrainz.searchAlbumReleaseGroups = jest
        .fn()
        .mockResolvedValue([
          { mbid: MBID, title: 'Roots', artistName: 'Beckett' },
        ]);
      musicBrainz.editionsOfReleaseGroup.mockResolvedValue([
        { mbid: 'release-1', trackCount: 1, barcode: '999' },
      ]);
      Object.assign(catalog, {
        appleAlbumsByBarcode: jest
          .fn()
          .mockResolvedValue([{ sourceId: '8' }, { sourceId: '9' }]),
      });

      await service.enrich(5);

      expect(writes()).toContainEqual(
        expect.objectContaining({ editionMbid: 'release-1' }),
      );
    });

    // Spec 142, REQ-17
    it('reads releases in preference order and stops at the first that passes', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
        { mbid: MBID, title: 'Roots', year: 2004 },
      ]);
      musicBrainz.editionsOfReleaseGroup.mockResolvedValue(
        [
          ['reissue', '2010-01-01', 'SE'],
          ['abroad', '2004-01-01', 'JP'],
          ['home-wrong-durations', '2004-02-01', 'SE'],
          ['home', '2004-03-01', 'SE'],
        ].map(([mbid, date, country]) => ({
          mbid,
          date,
          country,
          trackCount: 1,
        })),
      );
      musicBrainz.artist = jest.fn().mockResolvedValue({ country: 'SE' });
      musicBrainz.release.mockImplementation(async (mbid: string) => ({
        ...RELEASE,
        mbid,
        tracks: [
          {
            ...RELEASE.tracks[0],
            durationMs: mbid === 'home-wrong-durations' ? 200_000 : 101_000,
          },
        ],
      }));

      await service.enrich(5);

      expect(musicBrainz.release.mock.calls.map(([mbid]) => mbid)).toEqual([
        'home-wrong-durations',
        'home',
      ]);
      expect(writes()).toContainEqual(
        expect.objectContaining({ editionMbid: 'home' }),
      );
    });

    // Spec 142, REQ-22
    it('gives an album MusicBrainz lacks the genres of the artist other albums', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([]);
      (prisma.musicAlbumGenre as any).findMany.mockResolvedValue([
        { genreId: 2, votes: 9 },
        { genreId: 3, votes: 1 },
        { genreId: 3, votes: 1 },
      ]);

      await service.enrich(5);

      expect((prisma.musicAlbumGenre as any).deleteMany).toHaveBeenCalledWith({
        where: { albumId: 5, fromApple: false },
      });
      expect(prisma.musicAlbumGenre.createMany).toHaveBeenCalledWith({
        data: [
          { genreId: 3, votes: 2, albumId: 5 },
          { genreId: 2, votes: 1, albumId: 5 },
        ],
        skipDuplicates: true,
      });
    });

    // Spec 175, REQ-6
    it('re-applies Rock Nacional after writing the MusicBrainz genres', async () => {
      await service.enrich(5);

      expectRockNacionalAfterGenreWrite();
    });

    // Spec 175, REQ-6
    it('re-applies Rock Nacional after inheriting the artist genres', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([]);
      (prisma.musicAlbumGenre as any).findMany.mockResolvedValue([
        { genreId: 2, votes: 9 },
      ]);

      await service.enrich(5);

      expectRockNacionalAfterGenreWrite();
    });

    // Spec 148, REQ-5
    it('writes MusicBrainz genres without duplicating the flagged Apple genre', async () => {
      await service.enrich(5);

      expect(prisma.musicAlbumGenre.createMany).toHaveBeenCalledWith({
        data: [{ genreId: 1, votes: 3, albumId: 5 }],
        skipDuplicates: true,
      });
    });

    it('keeps the Apple genre when nothing is known of the artist', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([]);

      await service.enrich(5);

      expect((prisma.musicAlbumGenre as any).deleteMany).not.toHaveBeenCalled();
    });

    it('takes none when two release groups of that title pass', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
        { mbid: MBID, title: 'Roots' },
        { mbid: 'other-group', title: 'Roots' },
      ]);

      await service.enrich(5);

      expect(writes().some((data) => 'mbid' in data)).toBe(false);
    });

    it('leaves the second album of a release group unenriched without throwing', async () => {
      prisma.musicAlbum.updateMany.mockImplementation(async ({ data }) => {
        if ('mbid' in data) {
          throw new Prisma.PrismaClientKnownRequestError('Unique', {
            code: 'P2002',
            clientVersion: 'test',
          });
        }
        return { count: 1 };
      });

      await expect(service.enrich(5)).resolves.toBe(true);

      expect(trackWrites()).not.toHaveBeenCalled();
      expect(writes().some((data) => 'enrichedFrom' in data)).toBe(false);
    });

    it('never touches an Apple album registered before editions were stored', async () => {
      row.editionSourceId = null;

      await service.enrich(5);

      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
    });

    it('links an unlinked Apple artist before looking for its release', async () => {
      row.artist = { name: 'Beckett', source: ITUNES, catalogLinks: [] };
      Object.assign(prisma, {
        musicArtistCatalogLink: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ source: MUSICBRAINZ, sourceId: 'artist-1' }]),
        },
      });

      await service.enrich(5);

      expect(links.link).toHaveBeenCalledWith(1);
      expect(musicBrainz.releaseGroupsOfArtist).toHaveBeenCalledWith(
        'artist-1',
      );
    });

    // Spec 142, REQ-18 REQ-19 REQ-20
    it('matches a Spotify live album of an unlinked artist and then links the artist', async () => {
      Object.assign(row, {
        source: MusicCatalogSource.SPOTIFY,
        editionSourceId: null,
        title: 'Roots (Live In Buenos Aires / 2001)',
        artist: {
          name: 'Beckett',
          source: MusicCatalogSource.SPOTIFY,
          catalogLinks: [],
        },
      });
      catalog.enabledSources.mockResolvedValue([MUSICBRAINZ]);
      Object.assign(prisma, {
        musicArtistCatalogLink: { findMany: jest.fn().mockResolvedValue([]) },
      });
      Object.assign(links, { linkMatchedRelease: jest.fn() });
      musicBrainz.searchAlbumReleaseGroups = jest.fn().mockResolvedValue([
        {
          mbid: MBID,
          title: 'Roots',
          artistName: 'Beckett',
          artistMbid: 'artist-9',
        },
      ]);

      await service.enrich(5);

      expect(writes()).toContainEqual(
        expect.objectContaining({ editionMbid: 'release-1' }),
      );
      expect((links as any).linkMatchedRelease).toHaveBeenCalledWith(
        1,
        'artist-9',
      );
    });

    // This block exists because of the hand title (Spec 144, REQ-17 REQ-18 NFR-9): a matcher
    // reading it would search MusicBrainz for what the owner typed and silently fail or pick
    // another release, and enrichment writing it back would erase the owner's choice.
    describe('hand album title', () => {
      it('searches MusicBrainz with the catalog title and never writes the hand title', async () => {
        Object.assign(row, {
          source: MusicCatalogSource.SPOTIFY,
          editionSourceId: null,
          title: 'Roots',
          titleOverride: 'My own name for it',
          artist: {
            name: 'Beckett',
            source: MusicCatalogSource.SPOTIFY,
            catalogLinks: [],
          },
        });
        catalog.enabledSources.mockResolvedValue([MUSICBRAINZ]);
        Object.assign(prisma, {
          musicArtistCatalogLink: { findMany: jest.fn().mockResolvedValue([]) },
        });
        Object.assign(links, { linkMatchedRelease: jest.fn() });
        const search = jest.fn().mockResolvedValue([
          {
            mbid: MBID,
            title: 'Roots',
            artistName: 'Beckett',
            artistMbid: 'artist-9',
          },
        ]);
        musicBrainz.searchAlbumReleaseGroups = search;

        await service.enrich(5);

        expect(search).toHaveBeenCalled();
        expect(search.mock.calls.map(([title]) => title)).toEqual(['Roots']);
        expect(writes()).toContainEqual(
          expect.objectContaining({ editionMbid: 'release-1' }),
        );
        for (const data of writes()) {
          expect(data).not.toHaveProperty('titleOverride');
          expect(data).not.toHaveProperty('title');
        }
      });
    });

    // Spec 142, REQ-23
    it('searches and matches a title that starts with the artist name MusicBrainz leaves out', async () => {
      Object.assign(row, {
        source: MusicCatalogSource.SPOTIFY,
        editionSourceId: null,
        title: "Beckett's Roots",
        artist: {
          name: 'Beckett',
          source: MusicCatalogSource.SPOTIFY,
          catalogLinks: [],
        },
      });
      catalog.enabledSources.mockResolvedValue([MUSICBRAINZ]);
      Object.assign(prisma, {
        musicArtistCatalogLink: { findMany: jest.fn().mockResolvedValue([]) },
      });
      Object.assign(links, { linkMatchedRelease: jest.fn() });
      const search = jest.fn((title: string) =>
        Promise.resolve(
          title === 'Roots'
            ? [
                {
                  mbid: MBID,
                  title: 'Roots',
                  artistName: 'Beckett',
                  artistMbid: 'artist-9',
                },
              ]
            : [],
        ),
      );
      musicBrainz.searchAlbumReleaseGroups = search;

      await service.enrich(5);

      expect(search.mock.calls.map(([title]) => title)).toEqual([
        "Beckett's Roots",
        'Roots',
      ]);
      expect(writes()).toContainEqual(
        expect.objectContaining({ editionMbid: 'release-1' }),
      );
      expect((links as any).linkMatchedRelease).toHaveBeenCalledWith(
        1,
        'artist-9',
      );
    });

    // This block exists because a release found by a fuzzy release search is written like any
    // other match (Spec 142, REQ-26): a namesake's release or one of two possible groups puts
    // another recording's ids into the filed tags, a swallowed search failure stamps the album
    // checked so it is never enriched again, and a search made when it is not needed spends the
    // shared MusicBrainz gate, all with no error anywhere.
    describe('release-title fallback', () => {
      const TITLE =
        'The Who- The Greatest Hits & More [International Version (Edited)]';
      const HIT = {
        mbid: 'release-au',
        releaseGroupMbid: MBID,
        title: 'Greatest Hits & More',
        trackCount: 4,
        artistMbid: 'artist-1',
        artistName: 'The Who',
      };
      const DURATIONS = [100_000, 150_000, 200_000, 250_000];
      const twoDiscs = (mbid: string) => ({
        ...RELEASE,
        mbid,
        title: 'Greatest Hits & More',
        tracks: DURATIONS.map((durationMs, index) => ({
          ...RELEASE.tracks[0],
          recordingMbid: `rec-${index + 1}`,
          discNumber: index < 2 ? 1 : 2,
          position: (index % 2) + 1,
          durationMs,
        })),
      });
      const matched = () => writes().filter((data) => 'mbid' in data);

      beforeEach(() => {
        Object.assign(row, {
          title: TITLE,
          tracks: DURATIONS.map((durationMs, index) => ({
            id: 41 + index,
            discNumber: 1,
            position: index + 1,
            durationMs,
          })),
          artist: {
            name: 'The Who',
            source: ITUNES,
            country: 'GB',
            catalogLinks: [{ source: MUSICBRAINZ, sourceId: 'artist-1' }],
          },
        });
        musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
          { mbid: MBID, title: 'Greatest Hits', artistMbid: 'artist-1' },
        ]);
        musicBrainz.searchAlbumReleases.mockResolvedValue([HIT]);
        musicBrainz.release.mockImplementation(async (mbid: string) =>
          twoDiscs(mbid),
        );
      });

      // Spec 142, AC-19
      it('finds a release titled differently from its release group', async () => {
        await service.enrich(5);

        expect(musicBrainz.searchAlbumReleases.mock.calls).toEqual([
          ['Greatest Hits & More', 'The Who'],
        ]);
        expect(matched()).toEqual([
          expect.objectContaining({ mbid: MBID, editionMbid: 'release-au' }),
        ]);
        expect(
          trackWrites().mock.calls.map(([arg]: any[]) => [
            arg.where.id,
            arg.data.recordingMbid,
          ]),
        ).toEqual([
          [41, 'rec-1'],
          [42, 'rec-2'],
          [43, 'rec-3'],
          [44, 'rec-4'],
        ]);
      });

      // Spec 142, AC-20
      it('takes none when the passing releases belong to two release groups', async () => {
        musicBrainz.searchAlbumReleases.mockResolvedValue([
          HIT,
          { ...HIT, mbid: 'release-other', releaseGroupMbid: 'other-group' },
        ]);

        await service.enrich(5);

        expect(musicBrainz.release).toHaveBeenCalledTimes(2);
        expect(matched()).toEqual([]);
        expect(trackWrites()).not.toHaveBeenCalled();
      });

      // Spec 142, AC-21
      it('searches no releases for an album matched through its release group title', async () => {
        musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
          { mbid: MBID, title: 'Greatest Hits & More' },
        ]);
        musicBrainz.editionsOfReleaseGroup.mockResolvedValue([
          { mbid: 'release-au', trackCount: 4 },
        ]);

        await service.enrich(5);

        expect(matched()).toHaveLength(1);
        expect(musicBrainz.searchAlbumReleases).not.toHaveBeenCalled();
      });

      it('searches no releases when Apple resolved a barcode', async () => {
        musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
          { mbid: MBID, title: 'Greatest Hits & More' },
        ]);
        musicBrainz.editionsOfReleaseGroup.mockResolvedValue([
          { mbid: 'release-au', trackCount: 4, barcode: '999' },
        ]);
        musicBrainz.release.mockResolvedValue({
          ...twoDiscs('release-au'),
          tracks: RELEASE.tracks,
        });
        Object.assign(catalog, {
          appleAlbumsByBarcode: jest
            .fn()
            .mockResolvedValue([{ sourceId: '9' }]),
        });

        await service.enrich(5);

        expect(matched()).toHaveLength(1);
        expect(musicBrainz.searchAlbumReleases).not.toHaveBeenCalled();
      });

      it.each([
        ['by a namesake artist', { artistMbid: 'artist-namesake' }],
        ['with another track count', { trackCount: 3 }],
        ['with another title', { title: 'Greatest Hits Live' }],
      ])('ignores a release %s without reading it', async (_, difference) => {
        musicBrainz.searchAlbumReleases.mockResolvedValue([
          { ...HIT, ...difference },
        ]);

        await service.enrich(5);

        expect(musicBrainz.release).not.toHaveBeenCalled();
        expect(matched()).toEqual([]);
      });

      // Spec 142, REQ-20
      it('compares names for an unlinked artist and links it from the chosen release', async () => {
        row.artist = {
          name: 'The Who',
          source: ITUNES,
          country: 'GB',
          catalogLinks: [],
        };
        Object.assign(prisma, {
          musicArtistCatalogLink: { findMany: jest.fn().mockResolvedValue([]) },
        });
        Object.assign(links, { linkMatchedRelease: jest.fn() });
        musicBrainz.searchAlbumReleaseGroups = jest.fn().mockResolvedValue([]);
        musicBrainz.searchAlbumReleases.mockResolvedValue([
          {
            ...HIT,
            mbid: 'release-tribute',
            releaseGroupMbid: 'tribute-group',
            artistName: 'The Who Tribute',
            artistMbid: 'artist-tribute',
          },
          { ...HIT, artistName: 'Who', artistMbid: 'artist-9' },
        ]);

        await service.enrich(5);

        expect(matched()).toEqual([
          expect.objectContaining({ editionMbid: 'release-au' }),
        ]);
        expect((links as any).linkMatchedRelease).toHaveBeenCalledWith(
          1,
          'artist-9',
        );
      });

      it('leaves the album unchecked when the release search fails', async () => {
        musicBrainz.searchAlbumReleases.mockRejectedValue(
          new Error('catalog_unavailable'),
        );

        await expect(service.enrich(5)).resolves.toBe(false);

        expect(stamped()).toBe(false);
      });
    });

    // This block exists because a search again rewrites an album's identity with nobody
    // watching (Spec 148, REQ-8): a stale recording id left on a track tags the next filing with
    // another release's ids, a write that ignores a switch made meanwhile lands one release's ids
    // on another release's tracks, a search queued behind the discography queue answers the
    // button minutes late, and a failed catalog read that clears the match loses data for a blip.
    describe('search again', () => {
      const trackClears = () =>
        trackWrites().mock.calls.filter(
          ([arg]: any[]) => arg.where.albumId === 5,
        );
      const albumWriteWith = (field: string) =>
        prisma.musicAlbum.updateMany.mock.calls.find(
          ([arg]) => field in arg.data,
        )?.[0];
      const key = (error: unknown) => (error as any).response.i18n.key;

      beforeEach(() => {
        Object.assign(catalog, {
          album: jest
            .fn()
            .mockResolvedValue({ genres: [{ name: 'Rock', votes: 1 }] }),
          appleAlbumsByBarcode: jest.fn().mockResolvedValue([]),
        });
        Object.assign(prisma.musicAlbumGenre, { upsert: jest.fn() });
        row.mbid = 'old-group';
        row.editionMbid = 'old-release';
      });

      it('replaces a previous match, clears stale track ids first and flags the Apple genre', async () => {
        await service.reenrich(5);

        const guarded = albumWriteWith('editionMbid');
        expect(guarded.where).toEqual({
          id: 5,
          mbid: 'old-group',
          editionSource: null,
          editionSourceId: '9',
        });
        expect(guarded.data).toMatchObject({
          mbid: MBID,
          editionMbid: 'release-1',
          barcode: '999',
          enrichmentCheckedAt: expect.any(Date),
        });
        expect(trackClears()[0][0].data).toEqual({
          recordingMbid: null,
          artistMbids: [],
          recordingDisambiguation: null,
        });
        expect(trackWrites()).toHaveBeenCalledWith(
          expect.objectContaining({ where: { id: 41 } }),
        );
        expect((prisma.musicAlbumGenre as any).deleteMany).toHaveBeenCalledWith(
          {
            where: { albumId: 5, fromApple: false },
          },
        );
        expect((prisma.musicAlbumGenre as any).upsert).toHaveBeenCalledWith(
          expect.objectContaining({ update: { fromApple: true } }),
        );
        expect(redis.set).toHaveBeenCalledWith(
          'music:enrich:5',
          '1',
          'EX',
          expect.any(Number),
          'NX',
        );
        expect(redis.del).toHaveBeenCalledWith('music:enrich:5');
      });

      // Spec 175, REQ-6
      it('re-applies Rock Nacional after replacing a previous match', async () => {
        await service.reenrich(5);

        expectRockNacionalAfterGenreWrite();
      });

      it('writes no match as a null release group and forgets the old ids', async () => {
        musicBrainz.releaseGroupsOfArtist.mockResolvedValue([]);

        await expect(service.reenrich(5)).resolves.toBeUndefined();

        expect(albumWriteWith('mbid').data).toMatchObject({
          mbid: null,
          editionMbid: null,
        });
        expect(trackClears()).toHaveLength(1);
        expect(trackWrites()).toHaveBeenCalledTimes(1);
      });

      it('keeps everything when MusicBrainz fails and still releases the claim', async () => {
        musicBrainz.releaseGroupsOfArtist.mockRejectedValue(new Error('down'));

        await expect(service.reenrich(5)).rejects.toThrow('down');

        expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();
        expect(trackWrites()).not.toHaveBeenCalled();
        expect(redis.del).toHaveBeenCalledWith('music:enrich:5');
      });

      // Spec 148, REQ-7 REQ-8
      it('answers Apple unavailable and writes nothing when its genre cannot be read', async () => {
        catalog.album!.mockRejectedValue(itunesError('unavailable'));

        await expect(service.reenrich(5)).rejects.toMatchObject({
          response: {
            i18n: { key: ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE },
          },
        });
        expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();
        expect(
          (prisma.musicAlbumGenre as any).deleteMany,
        ).not.toHaveBeenCalled();
      });

      it('still writes the match, with no Apple genre, when Apple no longer lists the collection', async () => {
        catalog.album!.mockRejectedValue(itunesError('not_found'));

        await expect(service.reenrich(5)).resolves.toBeUndefined();

        expect(albumWriteWith('editionMbid')).toBeDefined();
        expect((prisma.musicAlbumGenre as any).upsert).not.toHaveBeenCalled();
      });

      it("drops a previous Apple genre only when Apple's genre changed", async () => {
        await service.reenrich(5);

        expect((prisma.musicAlbumGenre as any).deleteMany).toHaveBeenCalledWith(
          {
            where: { albumId: 5, fromApple: true, genreId: { not: 1 } },
          },
        );
      });

      it('keeps the genres the album has when there is no match and nothing to inherit', async () => {
        musicBrainz.releaseGroupsOfArtist.mockResolvedValue([]);

        await service.reenrich(5);

        expect(
          (prisma.musicAlbumGenre as any).deleteMany,
        ).not.toHaveBeenCalledWith({
          where: { albumId: 5, fromApple: false },
        });
        expect(prisma.musicAlbumGenre.createMany).not.toHaveBeenCalled();
      });

      it('refuses a MusicBrainz or Discogs album', async () => {
        for (const source of [MUSICBRAINZ, MusicCatalogSource.DISCOGS]) {
          row.source = source;
          await expect(service.reenrich(5)).rejects.toMatchObject({
            response: {
              i18n: { key: ERROR_KEYS.MUSIC_ENRICHMENT_UNSUPPORTED },
            },
          });
        }
        expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();
      });

      it('refuses an album whose selected edition is a MusicBrainz release', async () => {
        row.editionSource = MUSICBRAINZ;

        await expect(service.reenrich(5)).rejects.toMatchObject({
          response: {
            i18n: { key: ERROR_KEYS.MUSIC_ENRICHMENT_NOT_APPLICABLE },
          },
        });
        expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();
      });

      it('refuses while another search holds the claim, and leaves that claim alone', async () => {
        redis.set.mockResolvedValue(null);

        await expect(service.reenrich(5)).rejects.toMatchObject({
          response: { i18n: { key: ERROR_KEYS.MUSIC_ENRICHMENT_IN_PROGRESS } },
        });
        expect(redis.del).not.toHaveBeenCalled();
        expect(prisma.musicAlbum.findUnique).not.toHaveBeenCalled();
      });

      it('answers Apple unavailable when its barcode lookup fails and no release was found', async () => {
        musicBrainz.editionsOfReleaseGroup.mockResolvedValue([
          { mbid: 'release-1', trackCount: 1, barcode: '999' },
        ]);
        musicBrainz.release.mockResolvedValue({
          ...RELEASE,
          tracks: [{ ...RELEASE.tracks[0], durationMs: 900_000 }],
        });
        catalog.appleAlbumsByBarcode!.mockRejectedValue(
          new Error('apple down'),
        );

        await expect(service.reenrich(5)).rejects.toMatchObject({
          response: {
            i18n: {
              key: ERROR_KEYS.MUSIC_CATALOG_SOURCE_UNAVAILABLE,
              params: { source: 'Apple Music' },
            },
          },
        });
        expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();
      });

      it('rejects the write when a switch changed the album since the search began', async () => {
        prisma.musicAlbum.updateMany.mockResolvedValue({ count: 0 });

        await expect(service.reenrich(5)).rejects.toMatchObject({
          response: { i18n: { key: ERROR_KEYS.MUSIC_ENRICHMENT_IN_PROGRESS } },
        });
        expect(trackWrites()).not.toHaveBeenCalled();
        expect(
          (prisma.musicAlbumGenre as any).deleteMany,
        ).not.toHaveBeenCalled();
      });

      it('does not wait on a blocked enrichment queue', async () => {
        (service as unknown as { queue: Promise<unknown> }).queue = new Promise(
          () => undefined,
        );

        await expect(service.reenrich(5)).resolves.toBeUndefined();

        expect(albumWriteWith('editionMbid')).toBeDefined();
      });

      it('writes no match when the release group belongs to another album', async () => {
        prisma.musicAlbum.updateMany.mockImplementation(async ({ data }) => {
          if (typeof data.mbid === 'string') {
            throw new Prisma.PrismaClientKnownRequestError('Unique', {
              code: 'P2002',
              clientVersion: 'test',
            });
          }
          return { count: 1 };
        });

        await expect(service.reenrich(5)).resolves.toBeUndefined();

        expect(
          prisma.musicAlbum.updateMany.mock.calls.at(-1)?.[0].data,
        ).toMatchObject({
          mbid: null,
        });
        expect(links.link).not.toHaveBeenCalled();
      });
    });

    // This block exists because a folded album left with no MusicBrainz match reads as a
    // finished album with no error anywhere: it has no credits or editions (Spec 150,
    // REQ-14). The opposite failure is as quiet: a known release group that lets another
    // tracklist through writes another release's ids into the filed tags.
    describe('known release group', () => {
      const GROUP = '33333333-3333-3333-3333-333333333333';
      const ALBUM_TITLE = 'The Cover Up (Original Motion Picture Soundtrack)';
      const GROUP_TITLE =
        'The Cover Up: Original Soundtrack From the Motion Picture';
      const DURATIONS = Array.from(
        { length: 15 },
        (_, index) => 180_000 + index * 7_000,
      );
      const coverUp = (durations = DURATIONS) => ({
        ...RELEASE,
        mbid: 'cover-up-release',
        title: GROUP_TITLE,
        tracks: durations.map((durationMs, index) => ({
          ...RELEASE.tracks[0],
          recordingMbid: `rec-${index + 1}`,
          position: index + 1,
          durationMs: durationMs + 1_000,
        })),
      });
      const matched = () =>
        writes().filter((data) => typeof data.mbid === 'string');
      const group = {
        mbid: GROUP,
        title: GROUP_TITLE,
        artistMbid: 'artist-1',
        year: 2015,
        genres: [{ name: 'Rock', votes: 3 }],
      };

      beforeEach(() => {
        Object.assign(row, {
          source: MusicCatalogSource.SPOTIFY,
          sourceId: 'spotify-cover-up',
          editionSourceId: null,
          title: ALBUM_TITLE,
          tracks: DURATIONS.map((durationMs, index) => ({
            id: 41 + index,
            discNumber: 1,
            position: index + 1,
            durationMs,
          })),
          artist: {
            name: 'The Protomen',
            source: MusicCatalogSource.SPOTIFY,
            country: 'US',
            catalogLinks: [{ source: MUSICBRAINZ, sourceId: 'artist-1' }],
          },
        });
        catalog.enabledSources.mockResolvedValue([MUSICBRAINZ]);
        prisma.musicAlbumAlias.findMany.mockResolvedValue([
          { sourceId: GROUP },
        ]);
        musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group]);
        musicBrainz.releaseGroup.mockResolvedValue(group);
        musicBrainz.editionsOfReleaseGroup.mockResolvedValue([
          { mbid: 'cover-up-release', trackCount: 15 },
        ]);
        musicBrainz.release.mockResolvedValue(coverUp());
      });

      it('gives the survivor the match its own title could not find', async () => {
        await expect(service.adoptMusicBrainz(5)).resolves.toBe(true);

        expect(prisma.musicAlbumAlias.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { albumId: 5, source: MUSICBRAINZ },
          }),
        );
        expect(musicBrainz.editionsOfReleaseGroup.mock.calls).toEqual([
          [GROUP],
        ]);
        expect(matched()).toEqual([
          expect.objectContaining({
            mbid: GROUP,
            editionMbid: 'cover-up-release',
          }),
        ]);
        expect(trackWrites()).toHaveBeenCalledTimes(15);
        expect(stamped()).toBe(false);
      });

      it.each([
        ['with 14 tracks', DURATIONS.slice(0, 14)],
        [
          'with one track outside the window',
          [...DURATIONS.slice(0, 14), DURATIONS[14] + 20_000],
        ],
      ])(
        'refuses a release of the group %s and looks nowhere else',
        async (_, durations) => {
          musicBrainz.editionsOfReleaseGroup.mockResolvedValue([
            { mbid: 'cover-up-release', trackCount: durations.length },
          ]);
          musicBrainz.release.mockResolvedValue(coverUp(durations));

          await expect(service.adoptMusicBrainz(5)).resolves.toBe(false);

          expect(matched()).toEqual([]);
          expect(trackWrites()).not.toHaveBeenCalled();
          expect(musicBrainz.searchAlbumReleases).not.toHaveBeenCalled();
        },
      );

      it('searches the recorded group again on request', async () => {
        Object.assign(prisma.musicAlbumGenre, { upsert: jest.fn() });

        await service.reenrich(5);

        expect(matched()).toEqual([
          expect.objectContaining({
            mbid: GROUP,
            editionMbid: 'cover-up-release',
          }),
        ]);
      });

      it('keeps what the album has when MusicBrainz fails, and serves the next album', async () => {
        musicBrainz.releaseGroup.mockRejectedValueOnce(new Error('503'));

        await expect(service.adoptMusicBrainz(5)).rejects.toThrow('503');
        expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();

        await expect(service.adoptMusicBrainz(5)).resolves.toBe(true);
      });

      it.each([
        ['already matched', { mbid: MBID }],
        ['from Discogs', { source: MusicCatalogSource.DISCOGS }],
        ['on a MusicBrainz edition', { editionSource: MUSICBRAINZ }],
      ])('leaves an album %s untouched', async (_, difference) => {
        Object.assign(row, difference);

        await expect(service.adoptMusicBrainz(5)).resolves.toBe(false);

        expect(musicBrainz.releaseGroup).not.toHaveBeenCalled();
        expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();
        expect(trackWrites()).not.toHaveBeenCalled();
      });

      it('does nothing for an album with no recorded group', async () => {
        prisma.musicAlbumAlias.findMany.mockResolvedValue([]);

        await expect(service.adoptMusicBrainz(5)).resolves.toBe(false);

        expect(prisma.musicAlbum.updateMany).not.toHaveBeenCalled();
      });
    });
  });

  // Spec 157, REQ-3: enrichment is a serial queue, and a filing waits on it. If a
  // prioritized album does not jump the queue, or a repeat request runs an album
  // twice, the hold ends at its deadline with the tags unenriched and no error.
  describe('queue', () => {
    let order: number[];
    let release: () => void;
    let runSpy: jest.SpyInstance;

    const gateFirst = () => {
      const gate = new Promise<void>((resolve) => (release = resolve));
      runSpy.mockImplementation(async (id: number) => {
        order.push(id);
        if (order.length === 1) await gate;
        return true;
      });
    };

    beforeEach(() => {
      order = [];
      runSpy = jest.spyOn(
        service as unknown as { run: () => Promise<boolean> },
        'run',
      );
      gateFirst();
      Object.assign(row, { source: ITUNES, enrichmentCheckedAt: null });
      prisma.musicAlbum.findUnique.mockImplementation(
        async (args: { where: { id: number } }) => ({
          ...row,
          id: args.where.id,
          _count: { genres: 0 },
        }),
      );
    });

    it('runs a prioritized album before the albums queued earlier', async () => {
      const first = service.enrich(1);
      const second = service.enrich(2);
      const third = service.enrich(3);
      await service.prioritize(3);
      release();
      await Promise.all([first, second, third]);

      expect(order).toEqual([1, 3, 2]);
    });

    it('does not run an album twice when it is prioritized while running', async () => {
      const first = service.enrich(1);
      await service.prioritize(1);
      release();
      await first;

      expect(order).toEqual([1]);
    });

    it('shares the queued run when the same album is enriched again', async () => {
      const first = service.enrich(1);
      const queued = service.enrich(2);
      const again = service.enrich(2);
      release();
      await Promise.all([first, queued, again]);

      expect(order).toEqual([1, 2]);
    });

    it('adds nothing when a settled album is prioritized', async () => {
      const first = service.enrich(1);
      Object.assign(row, { enrichmentCheckedAt: new Date() });
      await service.prioritize(2);
      release();
      await first;

      expect(order).toEqual([1]);
    });
  });
});
