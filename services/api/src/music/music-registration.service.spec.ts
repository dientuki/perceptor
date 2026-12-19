import { Prisma } from '@prisma/client';
import { MusicRegistrationService } from './music-registration.service';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import {
  MbArtist,
  MbEdition,
  MbReleaseDetail,
  MbReleaseGroup,
} from '@/clients/musicbrainz/types';
import { musicBrainzError } from '@/clients/musicbrainz/errors';
import { ArtistImagesService } from './artist-images.service';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { itunesError } from '@/clients/itunes/errors';
import { discogsError } from '@/clients/discogs/errors';
import { MusicCatalogLinkService } from './music-catalog-link.service';
import { TrackArtistLinksService } from './track-artist-links.service';

import { applyRockNacionalSafely } from './rock-nacional';

jest.mock('./rock-nacional', () => ({
  ...jest.requireActual<object>('./rock-nacional'),
  applyRockNacionalSafely: jest.fn().mockResolvedValue(undefined),
}));

const applier = jest.mocked(applyRockNacionalSafely);

const ARTIST_MBID = '11111111-1111-1111-1111-111111111111';
const GROUP_NEW = 'aaaaaaaa-0000-0000-0000-000000000001';
const GROUP_HELD = 'aaaaaaaa-0000-0000-0000-000000000002';
const GROUP_INTERVIEW = 'aaaaaaaa-0000-0000-0000-000000000003';
const GROUP_BROKEN = 'aaaaaaaa-0000-0000-0000-000000000004';
const CLAIM = 'music:discography:7';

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
  catalogLinks: [{ source: 'MUSICBRAINZ', sourceId: ARTIST_MBID }],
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
        artistCredit: 'Cher feat. Christina Aguilera',
        artistMbids: ['a1', 'a2'],
        recordingDisambiguation: null,
        artists: [],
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

function p2003(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Foreign key failed', {
    code: 'P2003',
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
// arbitrary genre forever (Spec 128, REQ-12 NFR-6). An album or artist written
// without its catalog reference or registration link is never found again by the
// next add, which creates it a second time (Spec 140, NFR-5). A catalog id
// folded into another row and not read back from its alias is registered again
// by the next add, so the duplicate returns with no error (Spec 150, REQ-6). An
// album another catalog already registered that is created instead of joined is
// listed twice with no error (Spec 150, REQ-4).
describe('MusicRegistrationService', () => {
  let service: MusicRegistrationService;
  let prisma: Record<string, Record<string, jest.Mock>> & {
    $transaction: jest.Mock;
  };
  let redis: { set: jest.Mock; expire: jest.Mock; del: jest.Mock };
  let musicBrainz: Record<string, jest.Mock>;
  let images: { lookup: jest.Mock };
  let catalog: Record<
    'isEnabled' | 'artist' | 'album' | 'enabledSources' | 'albumsOfArtist',
    jest.Mock
  >;
  let links: { link: jest.Mock };
  let enrichment: { enrich: jest.Mock; adoptMusicBrainz: jest.Mock };

  beforeEach(() => {
    applier.mockClear();
    images = { lookup: jest.fn().mockResolvedValue('checked') };
    catalog = {
      isEnabled: jest.fn().mockResolvedValue(true),
      artist: jest.fn(),
      album: jest.fn(),
      enabledSources: jest.fn().mockResolvedValue(['MUSICBRAINZ']),
      albumsOfArtist: jest.fn().mockResolvedValue([]),
    };
    links = { link: jest.fn().mockResolvedValue(true) };
    enrichment = {
      enrich: jest.fn().mockResolvedValue(true),
      adoptMusicBrainz: jest.fn().mockResolvedValue(true),
    };
    prisma = {
      musicArtist: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn().mockResolvedValue({ id: 7 }),
        update: jest.fn().mockResolvedValue({}),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      musicAlbum: {
        findUnique: jest.fn().mockResolvedValue(null),
        findUniqueOrThrow: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      musicArtistCatalogLink: { findUnique: jest.fn().mockResolvedValue(null) },
      musicGenre: {
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      userMusicArtist: {
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      userMusicAlbum: { createMany: jest.fn() },
      musicDevice: { updateMany: jest.fn() },
      musicAlbumEdition: {
        findUnique: jest.fn().mockResolvedValue(null),
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn(),
      },
      musicAlbumAlias: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        createMany: jest.fn(),
      },
      $transaction: jest.fn(),
    } as never;
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    prisma.musicAlbum.create.mockImplementation(async ({ data }) => ({
      id: 100 + Number(data.mbid.slice(-1)),
    }));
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
      editionsOfReleaseGroup: jest.fn(async (groupMbid: string) => [
        edition(`ed-${groupMbid}`),
      ]),
      release: jest.fn(async (mbid: string) => release(mbid, mbid.slice(3))),
    };
    service = new MusicRegistrationService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      musicBrainz as unknown as MusicBrainzClient,
      images as unknown as ArtistImagesService,
      catalog as unknown as CatalogSourcesService,
      enrichment as unknown as MusicEnrichmentService,
      links as unknown as MusicCatalogLinkService,
      { link: jest.fn() } as unknown as TrackArtistLinksService,
    );
  });

  // This block exists because the album's genre links are written inside the
  // create transaction and an artist row is created with no album yet: without
  // a call after each, an Argentine rock album or artist registers without Rock
  // Nacional and nothing ever adds it later (Spec 175, REQ-6).
  describe('Rock Nacional on registration', () => {
    it('applies the rule to the new album of its artist after the create', async () => {
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });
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

      expect(applier).toHaveBeenCalledWith(prisma, expect.anything(), 7, [101]);
      expect(applier.mock.invocationCallOrder[0]).toBeGreaterThan(
        prisma.musicAlbum.create.mock.invocationCallOrder[0],
      );
    });

    it('applies the rule to every album of a newly created artist', async () => {
      await service.addArtist(ARTIST_MBID, 'user-a');

      expect(applier).toHaveBeenCalledWith(prisma, expect.anything(), 7, 'all');
    });

    it('applies nothing for an artist another registration created first', async () => {
      prisma.musicArtistCatalogLink.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ artistId: 7 });
      prisma.musicArtist.create.mockRejectedValue(p2002());

      await service.addArtist(ARTIST_MBID, 'user-b');

      expect(applier).not.toHaveBeenCalledWith(
        prisma,
        expect.anything(),
        7,
        'all',
      );
    });
  });

  // Spec 142, REQ-21
  describe('the artist of an Apple collection', () => {
    const namesake = (id: number, name: string, ...sources: string[]) => ({
      id,
      name,
      catalogLinks: sources.map((source) => ({ source })),
    });

    it('links a registered namesake first and uses it when it is that Apple artist', async () => {
      prisma.musicArtist.findMany.mockResolvedValue([
        namesake(21, 'Beckett', 'MUSICBRAINZ'),
      ]);
      prisma.musicArtistCatalogLink.findUnique.mockImplementation(async () =>
        links.link.mock.calls.length ? { artistId: 21 } : null,
      );

      await expect(service.findAppleArtistId('55', 'BECKETT')).resolves.toBe(
        21,
      );

      expect(links.link).toHaveBeenCalledWith(21);
    });

    it('takes no namesake that does not link to that id, or already has another one', async () => {
      prisma.musicArtist.findMany.mockResolvedValue([
        namesake(21, 'Beckett', 'MUSICBRAINZ'),
        namesake(22, 'Beckett', 'ITUNES'),
        namesake(23, 'Beck'),
      ]);

      await expect(
        service.findAppleArtistId('55', 'Beckett'),
      ).resolves.toBeNull();

      expect(links.link.mock.calls).toEqual([[21]]);
    });
  });

  // Spec 130, REQ-1
  describe('artist images on registration', () => {
    it('starts exactly one image lookup for an artist it creates', async () => {
      await service.addArtist(ARTIST_MBID, 'user-a');

      expect(images.lookup).toHaveBeenCalledTimes(1);
      expect(images.lookup).toHaveBeenCalledWith(7);
    });

    it('starts no image lookup when another registration created the artist first', async () => {
      prisma.musicArtistCatalogLink.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ artistId: 7 });
      prisma.musicArtist.create.mockRejectedValue(p2002());

      await service.addArtist(ARTIST_MBID, 'user-b');

      expect(images.lookup).not.toHaveBeenCalled();
    });

    it('starts no image lookup for an artist already registered', async () => {
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });

      await service.addArtist(ARTIST_MBID, 'user-b');

      expect(images.lookup).not.toHaveBeenCalled();
    });

    it('still registers the artist when the lookup never settles', async () => {
      images.lookup.mockReturnValue(new Promise(() => undefined));

      const artist = await service.addArtist(ARTIST_MBID, 'user-a');

      expect(artist.id).toBe(7);
    });
  });

  // Spec 142, REQ-16
  describe('the default MusicBrainz edition on registration', () => {
    const editions = [
      { ...edition('ed-reissue'), date: '2014', trackCount: 3 },
      { ...edition('ed-abroad'), country: 'US', trackCount: 2 },
      edition('ed-home'),
    ];

    beforeEach(() => {
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));
      musicBrainz.editionsOfReleaseGroup.mockResolvedValue(editions);
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 101,
        secondaryTypes: [],
        firstReleaseDate: null,
        genres: [],
      });
    });

    it('uses the original year and the country of a new artist', async () => {
      await service.addAlbum(GROUP_NEW, 'user-a');

      expect(musicBrainz.release).toHaveBeenCalledWith('ed-home');
    });

    it('reads the country of an Apple artist from its MusicBrainz link', async () => {
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        source: 'ITUNES',
        country: null,
      });

      await service.addAlbum(GROUP_NEW, 'user-a');

      expect(musicBrainz.release).toHaveBeenCalledWith('ed-home');
    });
  });

  describe('a concurrent create of the same row', () => {
    it('joins the artist the other registration created instead of failing', async () => {
      prisma.musicArtistCatalogLink.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ artistId: 7 });
      prisma.musicArtist.create.mockRejectedValue(p2002());

      const artist = await service.addArtist(ARTIST_MBID, 'user-b');

      expect(artist.id).toBe(7);
      expect(prisma.userMusicArtist.createMany).toHaveBeenCalledWith({
        data: [{ userId: 'user-b', artistId: 7 }],
        skipDuplicates: true,
      });
    });

    it('joins the album the other registration created and links the caller to it', async () => {
      prisma.musicAlbum.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 55 });
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });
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

  // Spec 142, NFR-4
  it('joins the Apple album already holding the release group instead of creating a second', async () => {
    prisma.musicAlbum.findUnique.mockImplementation(async ({ where }) =>
      where.mbid === GROUP_NEW ? { id: 42 } : null,
    );
    prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
      id: 42,
      secondaryTypes: [],
      firstReleaseDate: null,
      genres: [],
    });

    await expect(service.addAlbum(GROUP_NEW, 'user-b')).resolves.toMatchObject({
      id: 42,
    });

    expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
  });

  // Spec 140, NFR-5
  describe('rows are identified by (source, sourceId)', () => {
    const byReference = {
      source_sourceId: { source: 'MUSICBRAINZ', sourceId: GROUP_NEW },
    };

    it('re-reads the album a concurrent create of the same reference won', async () => {
      prisma.musicAlbum.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 55 });
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 55,
        secondaryTypes: [],
        firstReleaseDate: null,
        genres: [],
      });
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));
      prisma.$transaction.mockRejectedValue(p2002());

      await expect(
        service.addAlbum(GROUP_NEW, 'user-b'),
      ).resolves.toMatchObject({ id: 55 });

      expect(prisma.musicAlbum.findUnique).toHaveBeenNthCalledWith(3, {
        where: byReference,
        select: { id: true },
      });
    });

    it('writes the reference on the album and the registration link with the artist', async () => {
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 101,
        secondaryTypes: [],
        firstReleaseDate: null,
        genres: [],
      });

      await service.addAlbum(GROUP_NEW, 'user-a');

      expect(prisma.musicAlbum.create.mock.calls[0][0].data).toMatchObject({
        source: 'MUSICBRAINZ',
        sourceId: GROUP_NEW,
        enrichedFrom: [],
      });
      expect(
        prisma.musicArtist.create.mock.calls[0][0].data.catalogLinks.create,
      ).toMatchObject({
        source: 'MUSICBRAINZ',
        sourceId: ARTIST_MBID,
        linkedBy: 'REGISTRATION',
      });
    });
  });

  // Spec 168, NFR-4
  describe('an album created while its artist is being merged away', () => {
    beforeEach(() => {
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        id: 101,
        mbid: GROUP_NEW,
        artistId: 8,
        title: 'x',
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: null,
        coverUrl: null,
        editionMbid: 'e',
        barcode: null,
        genres: [],
      });
    });

    it('lands the album on the survivor after one foreign-key failure', async () => {
      prisma.musicArtistCatalogLink.findUnique
        .mockResolvedValueOnce({ artistId: 7 })
        .mockResolvedValue({ artistId: 8 });
      prisma.musicAlbum.create.mockRejectedValueOnce(p2003());

      await service.addAlbum(GROUP_NEW, 'user-a');

      const artistIds = prisma.musicAlbum.create.mock.calls.map(
        ([args]) => args.data.artistId,
      );
      expect(artistIds).toEqual([7, 8]);
    });

    it('rethrows a second foreign-key failure instead of looping', async () => {
      prisma.musicArtistCatalogLink.findUnique
        .mockResolvedValueOnce({ artistId: 7 })
        .mockResolvedValue({ artistId: 8 });
      prisma.musicAlbum.create.mockRejectedValue(p2003());

      await expect(service.addAlbum(GROUP_NEW, 'user-a')).rejects.toMatchObject(
        { code: 'P2003' },
      );
      expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(2);
    });

    it('rethrows when the artist reference no longer resolves', async () => {
      prisma.musicArtistCatalogLink.findUnique
        .mockResolvedValueOnce({ artistId: 7 })
        .mockResolvedValue(null);
      prisma.musicAlbum.create.mockRejectedValue(p2003());

      await expect(service.addAlbum(GROUP_NEW, 'user-a')).rejects.toMatchObject(
        { code: 'P2003' },
      );
      expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(1);
    });

    it('rethrows when the caller has no artist reference', async () => {
      prisma.musicAlbum.create.mockRejectedValue(p2003());

      await expect(
        service.addSpotifyAlbum(
          {
            source: 'SPOTIFY',
            sourceId: 's1',
            sourceUrl: null,
            mbid: GROUP_NEW,
            editionMbid: null,
            title: 'x',
            artistName: 'a',
            artistSourceId: '1',
            primaryType: 'Album',
            secondaryTypes: [],
            firstReleaseDate: null,
            barcode: null,
            coverUrl: null,
            coverOriginalUrl: null,
            genres: [],
            tracks: [],
          } as never,
          7,
          'user-a',
        ),
      ).rejects.toMatchObject({ code: 'P2003' });
      expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('addAlbum', () => {
    it('writes no artist and no album when reading the album content fails', async () => {
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));
      musicBrainz.editionsOfReleaseGroup.mockRejectedValue(
        musicBrainzError(503),
      );

      await expect(service.addAlbum(GROUP_NEW, 'user-a')).rejects.toMatchObject(
        { status: 503 },
      );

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

  // This block exists because a genre link written without `fromApple` on an Apple album
  // makes the next enrichment delete Apple's genre as if MusicBrainz had written it, and a
  // flag applied to any other source makes it survive every enrichment, so the file is
  // tagged with a stale genre and nothing logs it (Spec 148, REQ-7).
  describe("which genre links are flagged as Apple's", () => {
    const content = (source: string) =>
      ({
        mbid: null,
        source,
        sourceId: 'x1',
        sourceUrl: null,
        title: 'T',
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: null,
        coverUrl: null,
        coverOriginalUrl: null,
        editionMbid: null,
        barcode: null,
        genres: [{ name: 'Rock', votes: 1 }],
        tracks: [{ ...release('x', 'y').tracks[0], sourceTrackId: 't1' }],
      }) as never;
    const written = async (source: string) => {
      prisma.musicGenre.findMany.mockResolvedValue([{ id: 30, name: 'rock' }]);
      prisma.musicAlbum.create.mockResolvedValue({ id: 1 });
      await (service as any).createAlbum(7, content(source), {
        ownerIds: ['u'],
      });
      return prisma.musicAlbum.create.mock.calls[0][0].data.genres.createMany
        .data;
    };

    it("flags the genre of an ITUNES album as Apple's", async () => {
      expect(await written('ITUNES')).toEqual([
        { genreId: 30, votes: 1, fromApple: true },
      ]);
    });

    it.each(['MUSICBRAINZ', 'DISCOGS'])(
      'does not flag the genre of a %s album',
      async (source) => {
        const data = await written(source);
        expect(data).toEqual([{ genreId: 30, votes: 1 }]);
        expect(data[0].fromApple).toBeUndefined();
      },
    );
  });

  describe('the compilation flag', () => {
    it.each([
      [true, 'Various Artists'],
      [false, 'Howard Shore'],
    ])(
      'stores %s for an Apple collection by %s',
      async (compilation, artistName) => {
        catalog.album.mockResolvedValue({
          source: 'ITUNES',
          sourceId: '900',
          sourceUrl: null,
          mbid: null,
          editionMbid: null,
          title: 'Burlesque',
          primaryType: 'Album',
          secondaryTypes: [],
          firstReleaseDate: '2010',
          barcode: null,
          coverUrl: null,
          coverOriginalUrl: null,
          genres: [],
          artistName,
          artistSourceId: '36270',
          compilation,
          tracks: [
            {
              recordingMbid: null,
              discNumber: 1,
              position: 1,
              title: 'Express',
              durationMs: 1000,
              artistCredit: 'Christina Aguilera',
              artistMbids: [],
              artists: [
                {
                  name: 'Christina Aguilera',
                  mbid: null,
                  source: 'ITUNES',
                  sourceId: '259398',
                },
              ],
              recordingDisambiguation: null,
            },
          ],
        });
        prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
          artistId: 7,
        });
        prisma.musicAlbum.create.mockResolvedValue({ id: 300 });
        prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
          ...ARTIST_ROW,
          secondaryTypes: [],
          enrichedFrom: [],
          firstReleaseDate: '2010',
        });

        await service.registerAppleCollection('900', 'US', 'user-a');

        const { data } = prisma.musicAlbum.create.mock.calls[0][0];
        expect(data.compilation).toBe(compilation);
        expect(data.tracks.createMany.data[0].creditedArtists).toEqual([
          {
            name: 'Christina Aguilera',
            mbid: null,
            source: 'ITUNES',
            sourceId: '259398',
          },
        ]);
      },
    );
  });

  // Spec 142, REQ-8: Apple gives some Various Artists albums an artist id its own lookup does not resolve
  describe('an Apple collection whose artist the catalog cannot look up', () => {
    const appleAlbum = (artistName: string) => ({
      source: 'ITUNES',
      sourceId: '254632798',
      sourceUrl: null,
      mbid: null,
      editionMbid: null,
      title: 'Transformers: The Movie (Original Motion Picture Soundtrack)',
      primaryType: 'Album',
      secondaryTypes: ['Compilation'],
      firstReleaseDate: '1986-08-08',
      barcode: null,
      coverUrl: null,
      coverOriginalUrl: null,
      genres: [],
      artistName,
      artistSourceId: '80204262',
      compilation: true,
      tracks: [
        {
          recordingMbid: null,
          discNumber: 1,
          position: 1,
          title: 'Autobot/Decepticon Battle',
          durationMs: 1000,
          artistCredit: 'Vince DiCola',
          artistMbids: [],
          artists: [],
          recordingDisambiguation: null,
        },
      ],
    });

    beforeEach(() => {
      prisma.musicAlbum.create.mockResolvedValue({ id: 300 });
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        secondaryTypes: [],
        enrichedFrom: [],
        firstReleaseDate: '1986-08-08',
      });
    });

    it('registers the artist from the album when Apple does not know the id', async () => {
      catalog.album.mockResolvedValue(appleAlbum('Various Artists'));
      catalog.artist.mockRejectedValue(itunesError('not_found'));

      await service.registerAppleCollection('254632798', 'US', 'user-a');

      expect(prisma.musicArtist.create.mock.calls[0][0].data.name).toBe(
        'Various Artists',
      );
      expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(1);
    });

    it('still refuses when the album names no artist to fall back on', async () => {
      catalog.album.mockResolvedValue(appleAlbum(' '));
      catalog.artist.mockRejectedValue(itunesError('not_found'));

      await expect(
        service.registerAppleCollection('254632798', 'US', 'user-a'),
      ).rejects.toBeDefined();

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    it('does not hide an unavailable catalog behind the fallback', async () => {
      catalog.album.mockResolvedValue(appleAlbum('Various Artists'));
      catalog.artist.mockRejectedValue(itunesError('unavailable'));

      await expect(
        service.registerAppleCollection('254632798', 'US', 'user-a'),
      ).rejects.toBeDefined();

      expect(prisma.musicArtist.create).not.toHaveBeenCalled();
    });
  });

  describe('addArtist on an already-synced artist', () => {
    it('links the caller to its music albums only and starts no fetch', async () => {
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });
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
      prisma.userMusicArtist.findMany.mockResolvedValue([
        { userId: 'user-a' },
        { userId: 'user-b' },
      ]);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(prisma.userMusicAlbum.createMany).toHaveBeenCalledWith({
        data: [
          { userId: 'user-a', albumId: 101 },
          { userId: 'user-b', albumId: 101 },
        ],
        skipDuplicates: true,
      });
    });

    it('never fetches or writes a non-music release group', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
        group(GROUP_INTERVIEW, ['Interview']),
      ]);

      await service.syncDiscography(7);

      expect(musicBrainz.editionsOfReleaseGroup).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    it('writes the rest when one group fails, leaves the artist unsynced, and releases the claim', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
        group(GROUP_BROKEN),
        group(GROUP_NEW),
      ]);
      musicBrainz.editionsOfReleaseGroup.mockImplementation(
        async (groupMbid: string) => {
          if (groupMbid === GROUP_BROKEN) throw musicBrainzError(503);
          return [edition(`ed-${groupMbid}`)];
        },
      );

      await expect(service.syncDiscography(7)).resolves.toBe(false);

      expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(1);
      expect(prisma.musicAlbum.create.mock.calls[0][0].data.mbid).toBe(
        GROUP_NEW,
      );
      expect(prisma.musicArtist.update).not.toHaveBeenCalled();
      expect(redis.del).toHaveBeenCalledWith(CLAIM);
    });

    it('stamps discographySyncedAt once every group is written, refreshing the claim after each', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
        group(GROUP_NEW),
        group(GROUP_HELD),
      ]);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(redis.expire).toHaveBeenCalledTimes(3);
      expect(prisma.musicArtist.update).toHaveBeenCalledWith({
        where: { id: 7 },
        data: { discographySyncedAt: expect.any(Date) },
      });
    });

    it('starts no fetch while another holds the claim, and leaves that claim alone', async () => {
      redis.set.mockResolvedValue(null);

      await expect(service.syncDiscography(7)).resolves.toBe(false);

      expect(redis.set).toHaveBeenCalledWith(
        CLAIM,
        '1',
        'EX',
        expect.any(Number),
        'NX',
      );
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
      expect(redis.del).not.toHaveBeenCalled();
    });

    it('starts no second fetch from addArtist while the claim is held', async () => {
      redis.set.mockResolvedValue(null);

      await service.addArtist(ARTIST_MBID, 'user-a');
      await flush();

      expect(redis.set).toHaveBeenCalledWith(
        CLAIM,
        '1',
        'EX',
        expect.any(Number),
        'NX',
      );
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
    });
  });

  // Spec 140, REQ-12 AC-9
  describe('merged discography', () => {
    function summary(
      source: string,
      sourceId: string,
      title: string,
      secondaryTypes: string[] = [],
    ) {
      return {
        source,
        sourceId,
        sourceUrl: null,
        mbid: null,
        title,
        artistName: 'The Black Mages',
        artistSourceId: '55',
        artistMbid: null,
        primaryType: 'Album',
        secondaryTypes,
        firstReleaseDate: '2024-01-01',
        year: 2024,
        barcode: null,
        coverUrl: null,
        coverOriginalUrl: null,
        genres: [],
      };
    }

    const created = () =>
      prisma.musicAlbum.create.mock.calls.map(([{ data }]) => [
        data.source,
        data.sourceId,
      ]);

    beforeEach(() => {
      let nextId = 100;
      prisma.musicAlbum.create.mockImplementation(async () => ({
        id: ++nextId,
      }));
      catalog.enabledSources.mockResolvedValue([
        'MUSICBRAINZ',
        'DISCOGS',
        'ITUNES',
      ]);
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        catalogLinks: [
          { source: 'ITUNES', sourceId: '55' },
          { source: 'MUSICBRAINZ', sourceId: ARTIST_MBID },
          { source: 'DISCOGS', sourceId: '9' },
        ],
      });
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_NEW)]);
      const titles: Record<string, string> = {
        '900': 'Group 1 (Remastered)',
        '901': 'Only Discogs',
        '902': 'Only Apple',
        'master:0': 'Group 1',
        'master:1': 'Only Discogs',
      };
      catalog.album.mockImplementation(
        async (source: string, sourceId: string) => ({
          ...summary(source, sourceId, titles[sourceId]),
          editionMbid: null,
          tracks: [],
        }),
      );
    });

    const everyCatalog = async (source: string) =>
      source === 'DISCOGS'
        ? [
            summary('DISCOGS', 'master:0', 'Group 1'),
            summary('DISCOGS', 'master:1', 'Only Discogs'),
          ]
        : [
            summary('ITUNES', '900', 'Group 1 (Remastered)'),
            summary('ITUNES', '901', 'Only Discogs'),
            summary('ITUNES', '902', 'Only Apple'),
          ];

    // Spec 150, REQ-5 AC-11
    it('registers no Discogs album from a linked Discogs artist, and still links it', async () => {
      catalog.albumsOfArtist.mockImplementation(everyCatalog);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(links.link).toHaveBeenCalledWith(7);
      expect(
        catalog.albumsOfArtist.mock.calls.map(([source]) => source),
      ).not.toContain('DISCOGS');
      expect(musicBrainz.releaseGroupsOfArtist.mock.calls).toEqual([
        [ARTIST_MBID],
      ]);
      expect(created().map(([source]) => source)).not.toContain('DISCOGS');
    });

    // Spec 142, REQ-1
    it('registers the union once, the highest-priority catalog giving the identity', async () => {
      catalog.albumsOfArtist.mockImplementation(everyCatalog);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(links.link.mock.invocationCallOrder[0]).toBeLessThan(
        catalog.albumsOfArtist.mock.invocationCallOrder[0],
      );
      expect(created()).toEqual([
        ['ITUNES', '900'],
        ['ITUNES', '901'],
        ['ITUNES', '902'],
      ]);
    });

    // Spec 142, REQ-2 AC-12
    it('gives MusicBrainz the identity when iTunes is switched off', async () => {
      catalog.enabledSources.mockResolvedValue(['MUSICBRAINZ', 'DISCOGS']);
      catalog.albumsOfArtist.mockImplementation(everyCatalog);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(created()).toEqual([['MUSICBRAINZ', GROUP_NEW]]);
      expect(catalog.albumsOfArtist).not.toHaveBeenCalled();
    });

    it('drops an album only its detail reveals as non-music', async () => {
      catalog.albumsOfArtist.mockResolvedValue([
        summary('ITUNES', '903', 'Talk'),
      ]);
      catalog.album.mockResolvedValue({
        ...summary('ITUNES', '903', 'Talk', ['Interview']),
        editionMbid: null,
        tracks: [],
      });

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(created()).toEqual([['MUSICBRAINZ', GROUP_NEW]]);
    });

    // Spec 142, REQ-1
    it('registers the rest and leaves the artist unsynced when one catalog is down', async () => {
      catalog.albumsOfArtist.mockRejectedValue(itunesError('unavailable'));

      await expect(service.syncDiscography(7)).resolves.toBe(false);

      expect(created()).toEqual([['MUSICBRAINZ', GROUP_NEW]]);
      expect(prisma.musicArtist.updateMany).toHaveBeenCalledWith({
        where: { id: 7 },
        data: {
          discographySyncedAt: null,
          discographyAttemptedAt: expect.any(Date),
        },
      });
      expect(prisma.musicArtist.update).not.toHaveBeenCalled();
    });

    it('leaves the artist unsynced when a catalog could not even be linked', async () => {
      links.link.mockResolvedValue(false);

      await expect(service.syncDiscography(7)).resolves.toBe(false);

      expect(prisma.musicArtist.update).not.toHaveBeenCalled();
    });
  });

  // Spec 142, REQ-4 REQ-5 REQ-6 NFR-4
  describe('Apple-first discography and editions', () => {
    type Row = Record<string, any>;
    let albums: Row[];
    let listings: Record<string, Row[]>;

    function collection(
      sourceId: string,
      title: string,
      storefront = 'US',
      extra: Row = {},
    ) {
      return {
        source: 'ITUNES',
        sourceId,
        sourceUrl: null,
        mbid: null,
        title,
        artistName: 'The Black Mages',
        artistSourceId: '55',
        artistMbid: null,
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: '2004-01-01',
        year: 2004,
        barcode: null,
        coverUrl: null,
        coverOriginalUrl: null,
        genres: [],
        storefront,
        trackCount: 10,
        ...extra,
      };
    }

    const held = (album: Row, ids: string[]) =>
      album.source === 'ITUNES' &&
      (ids.includes(album.sourceId) ||
        album.editions.some((e: Row) => ids.includes(e.sourceId)));

    const appleArtist = (country: string | null) =>
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        source: 'MUSICBRAINZ',
        country,
        catalogLinks: [
          { source: 'ITUNES', sourceId: '55' },
          { source: 'MUSICBRAINZ', sourceId: ARTIST_MBID },
        ],
      });

    beforeEach(() => {
      albums = [];
      listings = {};
      appleArtist(null);
      catalog.enabledSources.mockResolvedValue(['MUSICBRAINZ', 'ITUNES']);
      catalog.albumsOfArtist.mockImplementation(
        async (
          _source: string,
          _id: string,
          _priority: string,
          storefront: string,
        ) => listings[storefront] ?? [],
      );
      catalog.album.mockImplementation(
        async (
          _source: string,
          sourceId: string,
          _priority: string,
          storefront = 'US',
        ) => {
          const found = (listings[storefront] ?? []).find(
            (row) => row.sourceId === sourceId,
          );
          if (!found) throw itunesError('not_found');
          return {
            ...found,
            editionMbid: null,
            tracks: [
              {
                ...release('x', 'y').tracks[0],
                sourceTrackId: `t-${sourceId}`,
              },
            ],
          };
        },
      );
      prisma.musicAlbum.create.mockImplementation(async ({ data }) => {
        const row = {
          ...data,
          id: albums.length + 1,
          editions: data.editions?.createMany.data ?? [],
          aliases: [],
          _count: { tracks: data.tracks.createMany.data.length },
        };
        albums.push(row);
        return { id: row.id };
      });
      prisma.musicAlbum.findMany.mockImplementation(async ({ where }) => {
        if (where.OR?.[0].sourceId.in) {
          return albums.filter((album) => held(album, where.OR[0].sourceId.in));
        }
        if (where.OR) return [];
        if (where.id) return albums.filter((album) => album.id === where.id);
        return albums.map((album) => ({
          ...album,
          tracks: album.tracks?.createMany.data ?? [],
          aliases: album.aliases ?? [],
        }));
      });
      prisma.musicAlbum.findUnique.mockImplementation(async ({ where }) => {
        if (where.id) return albums.find((a) => a.id === where.id) ?? null;
        if (where.mbid)
          return albums.find((a) => a.mbid === where.mbid) ?? null;
        const { source, sourceId } = where.source_sourceId;
        return (
          albums.find((a) => a.source === source && a.sourceId === sourceId) ??
          null
        );
      });
      prisma.musicAlbum.findUniqueOrThrow.mockImplementation(
        async ({ where }) => ({
          ...albums.find((album) => album.id === where.id),
          genres: [],
        }),
      );
      prisma.musicAlbumEdition.findUnique.mockImplementation(
        async ({ where }) => {
          const { sourceId } = where.source_sourceId;
          const album = albums.find((a) =>
            a.editions.some((e: Row) => e.sourceId === sourceId),
          );
          return album ? { albumId: album.id } : null;
        },
      );
      prisma.musicAlbumEdition.createMany.mockImplementation(
        async ({ data }) => {
          for (const row of data)
            albums.find((a) => a.id === row.albumId)!.editions.push(row);
        },
      );
    });

    const registered = () =>
      albums.map((album) => [
        album.source,
        album.sourceId,
        album.editions.map(
          (edition: Row) => `${edition.sourceId}@${edition.storefront}`,
        ),
      ]);

    it('gives an album MusicBrainz also knows the Apple identity, once', async () => {
      listings.US = [collection('900', 'Group 1')];
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_NEW)]);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(registered()).toEqual([['ITUNES', '900', ['900@US']]]);
      expect(albums[0].editionSourceId).toBe('900');
      expect(albums[0].tracks.createMany.data[0].sourceTrackId).toBe('t-900');
    });

    it('registers one album for a standard and a deluxe, the standard selected', async () => {
      listings.US = [
        collection('901', 'Ghostlights (Deluxe Edition)'),
        collection('900', 'Ghostlights'),
      ];

      await service.syncDiscography(7);

      expect(registered()).toEqual([['ITUNES', '900', ['901@US', '900@US']]]);
      expect(albums[0].title).toBe('Ghostlights');
    });

    it('adds a deluxe published later as an edition, never as a second album', async () => {
      listings.US = [collection('900', 'Ghostlights')];
      await service.syncDiscography(7);

      listings.US = [
        ...listings.US,
        collection('901', 'Ghostlights (Deluxe Edition)'),
      ];
      await service.syncDiscography(7);

      expect(registered()).toEqual([['ITUNES', '900', ['900@US', '901@US']]]);
    });

    it('joins by title when Apple no longer lists the collection the album came from', async () => {
      listings.US = [collection('900', 'Ghostlights')];
      await service.syncDiscography(7);

      listings.US = [collection('902', 'Ghostlights (Remastered)')];
      await service.syncDiscography(7);

      expect(registered()).toEqual([['ITUNES', '900', ['900@US', '902@US']]]);
    });

    it('gives an album registered before editions its own row with the new one', async () => {
      albums.push({
        id: 1,
        source: 'ITUNES',
        sourceId: '900',
        title: 'Ghostlights',
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: '2004-01-01',
        barcode: null,
        editions: [],
        aliases: [],
        _count: { tracks: 10 },
      });
      listings.US = [
        collection('900', 'Ghostlights'),
        collection('901', 'Ghostlights (Deluxe Edition)'),
      ];

      await service.syncDiscography(7);

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
      expect(albums[0].editions.map((e: Row) => e.sourceId).sort()).toEqual([
        '900',
        '901',
      ]);
    });

    it('also reads the artist country storefront, one row per collection id', async () => {
      appleArtist('JP');
      listings.US = [collection('900', 'Ghostlights')];
      listings.JP = [
        collection('900', 'Ghostlights', 'JP'),
        collection('950', 'Darkness', 'JP'),
      ];

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(registered()).toEqual([
        ['ITUNES', '900', ['900@US']],
        ['ITUNES', '950', ['950@JP']],
      ]);
      expect(catalog.album).toHaveBeenCalledWith(
        'ITUNES',
        '950',
        'background',
        'JP',
      );
    });

    it('asks MusicBrainz for the country of an artist registered from Apple', async () => {
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        source: 'ITUNES',
        country: null,
        catalogLinks: [
          { source: 'ITUNES', sourceId: '55' },
          { source: 'MUSICBRAINZ', sourceId: ARTIST_MBID },
        ],
      });
      listings.JP = [collection('950', 'Darkness', 'JP')];

      await service.syncDiscography(7);

      expect(registered()).toEqual([['ITUNES', '950', ['950@JP']]]);
    });

    it('keeps the country MusicBrainz answered for an artist registered from Apple', async () => {
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        source: 'ITUNES',
        country: null,
        catalogLinks: [
          { source: 'ITUNES', sourceId: '55' },
          { source: 'MUSICBRAINZ', sourceId: ARTIST_MBID },
        ],
      });

      await service.syncDiscography(7);

      expect(prisma.musicArtist.updateMany).toHaveBeenCalledWith({
        where: { id: 7, country: null },
        data: { country: 'JP' },
      });
    });

    // Spec 142, REQ-16
    it.each(['MUSICBRAINZ', 'ITUNES'])(
      'selects the edition of the artist country for a %s artist',
      async (source) => {
        prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
          ...ARTIST_ROW,
          source,
          country: source === 'MUSICBRAINZ' ? 'JP' : null,
          catalogLinks: [
            { source: 'ITUNES', sourceId: '55' },
            { source: 'MUSICBRAINZ', sourceId: ARTIST_MBID },
          ],
        });
        listings.US = [collection('900', 'Ghostlights')];
        listings.JP = [collection('950', 'Ghostlights', 'JP')];

        await service.syncDiscography(7);

        expect(registered()).toEqual([['ITUNES', '950', ['900@US', '950@JP']]]);
      },
    );

    it('looks an album Apple lacks up in the MusicBrainz release country before using MusicBrainz', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_NEW)]);
      listings.JP = [collection('950', 'Group 1', 'JP')];

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(registered()).toEqual([['ITUNES', '950', ['950@JP']]]);
    });

    it('registers from MusicBrainz when the release country lacks it too', async () => {
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_NEW)]);

      await service.syncDiscography(7);

      expect(catalog.albumsOfArtist).toHaveBeenCalledWith(
        'ITUNES',
        '55',
        'background',
        'JP',
      );
      expect(registered()).toEqual([['MUSICBRAINZ', GROUP_NEW, []]]);
    });

    it('returns the album already holding a collection as an edition', async () => {
      listings.US = [
        collection('900', 'Ghostlights'),
        collection('901', 'Ghostlights (Deluxe Edition)'),
      ];
      await service.syncDiscography(7);

      const album = await service.registerAppleCollection(
        '901',
        'US',
        'user-b',
      );

      expect(album.id).toBe(1);
      expect(albums).toHaveLength(1);
      expect(prisma.userMusicAlbum.createMany).toHaveBeenLastCalledWith({
        data: [{ userId: 'user-b', albumId: 1 }],
        skipDuplicates: true,
      });
    });

    it.each([
      [false, '900'],
      [true, '901'],
    ])(
      'with selectCollection %s selects edition %s of a new album',
      async (selectCollection, selected) => {
        listings.US = [
          collection('900', 'Ghostlights'),
          collection('901', 'Ghostlights (Deluxe Edition)'),
        ];
        prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
          artistId: 7,
        });

        await service.registerAppleCollection('901', 'US', 'user-a', {
          selectCollection,
        });

        expect(albums[0]).toMatchObject({
          sourceId: '900',
          editionSourceId: selected,
        });
        expect(albums[0].tracks.createMany.data[0].sourceTrackId).toBe(
          `t-${selected}`,
        );
        expect(albums[0].editions).toHaveLength(2);
      },
    );
  });

  // Spec 145, REQ-6 NFR-4 AC-4
  describe('a re-read never links an album the artist already holds', () => {
    type Row = Record<string, any>;
    let albums: Row[];
    let owners: Set<string>;
    let followers: string[];

    function album(
      id: number,
      source: string,
      sourceId: string,
      title: string,
      extra: Row = {},
    ) {
      return {
        id,
        mbid: source === 'MUSICBRAINZ' ? sourceId : null,
        source,
        sourceId,
        title,
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: '2004',
        barcode: null,
        editions: [] as Row[],
        aliases: [] as Row[],
        tracks: [] as Row[],
        _count: { tracks: 1 },
        ...extra,
      };
    }

    function listed(source: string, sourceId: string, title: string) {
      return {
        source,
        sourceId,
        sourceUrl: null,
        mbid: null,
        title,
        artistName: 'The Black Mages',
        artistSourceId: '55',
        artistMbid: null,
        primaryType: 'Album',
        secondaryTypes: [],
        firstReleaseDate: '2004',
        year: 2004,
        barcode: null,
        coverUrl: null,
        coverOriginalUrl: null,
        genres: [],
      };
    }

    const linkTo = (source: string, sourceId: string) => {
      catalog.enabledSources.mockResolvedValue([source]);
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        catalogLinks: [{ source, sourceId }],
      });
    };

    beforeEach(() => {
      albums = [];
      owners = new Set();
      followers = ['user-a'];
      prisma.userMusicArtist.findMany.mockImplementation(async () =>
        followers.map((userId) => ({ userId })),
      );
      prisma.userMusicArtist.createMany.mockImplementation(async ({ data }) => {
        followers.push(...data.map((row: Row) => row.userId));
      });
      prisma.userMusicAlbum.createMany.mockImplementation(async ({ data }) => {
        for (const row of data) owners.add(`${row.userId}:${row.albumId}`);
      });
      prisma.musicAlbum.findMany.mockImplementation(async ({ where }) => {
        if (where.OR?.[0].sourceId.in) {
          const ids = where.OR[0].sourceId.in;
          return albums.filter(
            (a) => a.source === 'ITUNES' && ids.includes(a.sourceId),
          );
        }
        if (where.OR) return [];
        return [...albums];
      });
      prisma.musicAlbum.findUnique.mockImplementation(async ({ where }) => {
        if (where.id) return albums.find((a) => a.id === where.id) ?? null;
        if (where.mbid)
          return albums.find((a) => a.mbid === where.mbid) ?? null;
        const { source, sourceId } = where.source_sourceId;
        return (
          albums.find((a) => a.source === source && a.sourceId === sourceId) ??
          null
        );
      });
    });

    const expectUntouched = () => {
      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
      expect([...owners]).toEqual([]);
    };

    it('for a MusicBrainz release group', async () => {
      albums = [album(42, 'MUSICBRAINZ', GROUP_HELD, 'Group 2')];
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_HELD)]);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expectUntouched();
    });

    it('for an Apple collection that joins it', async () => {
      linkTo('ITUNES', '55');
      albums = [album(42, 'ITUNES', '900', 'Ghostlights')];
      catalog.albumsOfArtist.mockResolvedValue([
        listed('ITUNES', '900', 'Ghostlights'),
      ]);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expectUntouched();
    });

    it('for another catalog merged into it', async () => {
      linkTo('ITUNES', '55');
      albums = [album(42, 'MUSICBRAINZ', GROUP_HELD, 'Ghostlights')];
      catalog.albumsOfArtist.mockResolvedValue([
        listed('ITUNES', '900', 'Ghostlights'),
      ]);

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(enrichment.enrich).toHaveBeenCalledWith(42, expect.anything());
      expectUntouched();
    });

    // Spec 145, REQ-7 NFR-4 AC-5
    describe('the release date of a held album', () => {
      const dated = (date: string) => ({
        ...listed('ITUNES', '900', 'Renamed'),
        firstReleaseDate: date,
      });
      const written = () =>
        prisma.musicAlbum.updateMany.mock.calls.map(([args]) => args);
      const write = (id: number, from: string | null, to: string) => ({
        where: { id, firstReleaseDate: from },
        data: { firstReleaseDate: to },
      });

      it.each([
        ['MUSICBRAINZ', GROUP_HELD],
        ['ITUNES', '900'],
      ])(
        'takes the more precise one its own %s listing carries, and nothing else',
        async (source, sourceId) => {
          albums = [album(42, source, sourceId, 'Group 2')];
          if (source === 'MUSICBRAINZ') {
            musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
              {
                ...group(GROUP_HELD),
                title: 'Renamed',
                firstReleaseDate: '2004-03-14',
              },
            ]);
          } else {
            linkTo(source, '55');
            catalog.albumsOfArtist.mockResolvedValue([
              {
                ...listed(source, sourceId, 'Group 2'),
                firstReleaseDate: '2004-03-14',
              },
            ]);
          }

          await expect(service.syncDiscography(7)).resolves.toBe(true);

          expect(written()).toEqual([write(42, '2004', '2004-03-14')]);
          expect(catalog.album).not.toHaveBeenCalled();
          expect(musicBrainz.release).not.toHaveBeenCalled();
          expectUntouched();
        },
      );

      it('keeps a day when its catalog now lists only the year', async () => {
        linkTo('ITUNES', '55');
        albums = [
          album(42, 'ITUNES', '900', 'Renamed', {
            firstReleaseDate: '2004-03-14',
          }),
        ];
        catalog.albumsOfArtist.mockResolvedValue([dated('2004')]);

        await service.syncDiscography(7);

        expect(written()).toEqual([]);
      });

      it('ignores the date of a catalog that is not the source of the album', async () => {
        albums = [album(42, 'ITUNES', '900', 'Group 2', { mbid: GROUP_HELD })];
        musicBrainz.releaseGroupsOfArtist.mockResolvedValue([
          { ...group(GROUP_HELD), firstReleaseDate: '2004-03-14' },
        ]);

        await service.syncDiscography(7);

        expect(written()).toEqual([]);
      });

      it('takes the date of its own collection, never of a later edition', async () => {
        linkTo('ITUNES', '55');
        albums = [
          album(42, 'ITUNES', '900', 'Ghostlights', {
            firstReleaseDate: '2004-01-01',
          }),
        ];
        catalog.albumsOfArtist.mockResolvedValue([
          {
            ...listed('ITUNES', '901', 'Ghostlights (Deluxe Edition)'),
            firstReleaseDate: '2009-09-09',
          },
          {
            ...listed('ITUNES', '900', 'Ghostlights'),
            firstReleaseDate: '2004-01-01',
          },
        ]);

        await service.syncDiscography(7);

        expect(written()).toEqual([]);
      });
    });

    it('while a new follower still receives every album held before they followed', async () => {
      albums = [
        album(42, 'MUSICBRAINZ', GROUP_HELD, 'Group 2'),
        album(43, 'ITUNES', '900', 'Ghostlights'),
      ];
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_HELD)]);
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });

      await service.addArtist(ARTIST_MBID, 'user-b');
      await flush();

      expect([...owners].sort()).toEqual(['user-b:42', 'user-b:43']);
    });
  });

  // Spec 145, REQ-9 REQ-10 AC-6 AC-7
  describe('refreshArtist', () => {
    beforeEach(() => {
      prisma.userMusicArtist.findFirst.mockResolvedValue({ userId: 'user-a' });
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue(ARTIST_ROW);
    });

    const failureOf = (promise: Promise<unknown>) =>
      promise.then(
        () => {
          throw new Error('expected a refusal');
        },
        (error) => error.getResponse().i18n.key,
      );

    it('refuses while the claim is held and starts no sync', async () => {
      redis.set.mockResolvedValue(null);

      await expect(failureOf(service.refreshArtist(7, 'user-a'))).resolves.toBe(
        'error.music.discography_refresh_in_progress',
      );
      await flush();

      expect(prisma.musicArtist.updateMany).not.toHaveBeenCalled();
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
      expect(redis.del).not.toHaveBeenCalled();
    });

    it('refuses a caller who does not follow the artist, claiming and starting nothing', async () => {
      prisma.userMusicArtist.findFirst.mockResolvedValue(null);

      await expect(failureOf(service.refreshArtist(7, 'user-x'))).resolves.toBe(
        'error.music.not_available',
      );
      await flush();

      expect(prisma.userMusicArtist.findFirst.mock.calls[0][0].where).toEqual({
        artistId: 7,
        userId: 'user-x',
      });
      expect(redis.set).not.toHaveBeenCalled();
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
    });

    it('returns the artist as pending before the re-read finishes', async () => {
      let row = {
        ...ARTIST_ROW,
        discographySyncedAt: new Date() as Date | null,
      };
      prisma.musicArtist.updateMany.mockImplementation(async ({ data }) => {
        row = { ...row, ...data };
        return { count: 1 };
      });
      prisma.musicArtist.findUniqueOrThrow.mockImplementation(async () => row);
      musicBrainz.releaseGroupsOfArtist.mockReturnValue(new Promise(() => {}));

      const artist = await service.refreshArtist(7, 'user-a');
      await flush();

      expect(artist.discographySyncedAt).toBeNull();
      expect(musicBrainz.releaseGroupsOfArtist).toHaveBeenCalledTimes(1);
      expect(redis.set).toHaveBeenCalledTimes(1);
    });

    it('releases the claim when it cannot mark the artist pending', async () => {
      prisma.musicArtist.updateMany.mockRejectedValue(
        new Error('database gone'),
      );

      await expect(service.refreshArtist(7, 'user-a')).rejects.toThrow(
        'database gone',
      );

      expect(redis.del).toHaveBeenCalledWith(CLAIM);
    });
  });

  describe('a claim left by a previous process', () => {
    function fakeRedis(keys: string[]) {
      const store = new Set(keys);
      return {
        store,
        scan: jest.fn(
          async (_cursor: string, _match: string, pattern: string) => {
            const prefix = pattern.replace(/\*$/, '');
            return ['0', [...store].filter((key) => key.startsWith(prefix))];
          },
        ),
        del: jest.fn(
          async (...del: string[]) =>
            del.filter((key) => store.delete(key)).length,
        ),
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
        catalog as unknown as CatalogSourcesService,
        enrichment as unknown as MusicEnrichmentService,
        links as unknown as MusicCatalogLinkService,
        { link: jest.fn() } as unknown as TrackArtistLinksService,
      );
      prisma.userMusicArtist.findFirst.mockResolvedValue({ userId: 'user-a' });

      await service.onApplicationBootstrap();
      await service.resumeIfPending({ id: 7, discographySyncedAt: null });
      await flush();

      expect(musicBrainz.releaseGroupsOfArtist).toHaveBeenCalledWith(
        ARTIST_MBID,
      );
      expect(store.store.has('show:hydrate:603')).toBe(true);
    });
  });

  // Spec 150, REQ-3 REQ-4 REQ-6 AC-5 AC-10
  describe('one album across catalogs', () => {
    type Row = Record<string, any>;
    let albums: Row[];
    let aliases: Row[];
    let listing: Row[];

    const track = (title: string, durationMs: number, position = 1) => ({
      title,
      durationMs,
      discNumber: 1,
      position,
    });

    function held(
      id: number,
      source: string,
      sourceId: string,
      title: string,
      extra: Row = {},
    ) {
      return {
        id,
        mbid: source === 'MUSICBRAINZ' ? sourceId : null,
        source,
        sourceId,
        title,
        primaryType: 'Single',
        secondaryTypes: [],
        firstReleaseDate: '2024',
        barcode: null,
        tracks: [track('Veridis Quo', 345_000)],
        ...extra,
      };
    }

    function apple(
      sourceId: string,
      title: string,
      durationMs = 345_000,
      extra: Row = {},
    ) {
      return {
        source: 'ITUNES',
        sourceId,
        sourceUrl: null,
        mbid: null,
        editionMbid: null,
        title,
        artistName: 'The Black Mages',
        artistSourceId: '55',
        artistMbid: null,
        primaryType: 'Single',
        secondaryTypes: [],
        firstReleaseDate: '2001-01-01',
        year: 2001,
        barcode: null,
        coverUrl: null,
        coverOriginalUrl: null,
        genres: [],
        storefront: 'US',
        trackCount: 1,
        tracks: [track(title, durationMs)],
        ...extra,
      };
    }

    const aliasIds = () =>
      aliases.map((a) => `${a.source}:${a.sourceId}>${a.albumId}`);
    const ownerships = () =>
      prisma.userMusicAlbum.createMany.mock.calls.flatMap(([{ data }]) =>
        data.map((row: Row) => `${row.userId}:${row.albumId}`),
      );
    const withAliases = (album: Row) => ({
      ...album,
      aliases: aliases.filter((alias) => alias.albumId === album.id),
    });

    beforeEach(() => {
      albums = [];
      aliases = [];
      listing = [];
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });
      prisma.userMusicArtist.findMany.mockResolvedValue([{ userId: 'user-a' }]);
      catalog.enabledSources.mockResolvedValue(['MUSICBRAINZ', 'ITUNES']);
      catalog.albumsOfArtist.mockImplementation(async () => listing);
      catalog.album.mockImplementation(
        async (_source: string, sourceId: string) =>
          listing.find((row) => row.sourceId === sourceId),
      );
      prisma.musicArtist.findUniqueOrThrow.mockResolvedValue({
        ...ARTIST_ROW,
        catalogLinks: [
          { source: 'ITUNES', sourceId: '55' },
          { source: 'MUSICBRAINZ', sourceId: ARTIST_MBID },
        ],
      });
      prisma.musicAlbum.create.mockImplementation(async ({ data }) => {
        const row = {
          ...data,
          id: 500 + albums.length,
          tracks: data.tracks.createMany.data,
        };
        albums.push(row);
        return { id: row.id };
      });
      prisma.musicAlbum.findMany.mockImplementation(async ({ where }) => {
        if (where.OR?.[0].sourceId?.in) {
          return albums
            .filter(
              (a) =>
                a.source === 'ITUNES' &&
                where.OR[0].sourceId.in.includes(a.sourceId),
            )
            .map((a) => ({
              ...a,
              editions: [],
              _count: { tracks: a.tracks.length },
            }));
        }
        if (where.OR) {
          return albums.filter((a) =>
            where.OR.some(
              (id: Row) => id.source === a.source && id.sourceId === a.sourceId,
            ),
          );
        }
        return albums.map(withAliases);
      });
      prisma.musicAlbum.findUnique.mockImplementation(async ({ where }) => {
        const found = albums.find((a) => {
          if (where.id) return a.id === where.id;
          if (where.mbid) return a.mbid === where.mbid;
          const { source, sourceId } = where.source_sourceId;
          return a.source === source && a.sourceId === sourceId;
        });
        return found ? withAliases(found) : null;
      });
      prisma.musicAlbum.findUniqueOrThrow.mockImplementation(
        async ({ where }) => ({
          ...albums.find((a) => a.id === where.id),
          genres: [],
        }),
      );
      prisma.musicAlbumAlias.findUnique.mockImplementation(
        async ({ where }) =>
          aliases.find(
            (a) =>
              a.source === where.source_sourceId.source &&
              a.sourceId === where.source_sourceId.sourceId,
          ) ?? null,
      );
      prisma.musicAlbumAlias.findFirst.mockImplementation(
        async ({ where }) =>
          aliases.find(
            (a) =>
              a.source === where.source &&
              where.sourceId.in.includes(a.sourceId),
          ) ?? null,
      );
      prisma.musicAlbumAlias.createMany.mockImplementation(async ({ data }) => {
        aliases.push(...data);
      });
      musicBrainz.releaseGroup.mockResolvedValue({
        ...group(GROUP_NEW),
        title: 'Veridis Quo',
        primaryType: 'Single',
      });
      musicBrainz.release.mockImplementation(async (mbid: string) => ({
        ...release(mbid, GROUP_NEW),
        tracks: [
          {
            ...release('x', 'y').tracks[0],
            title: 'Veridis Quo',
            durationMs: 345_000,
          },
        ],
      }));
    });

    const addApple = () =>
      service.addAlbumByReference(
        { source: 'ITUNES', sourceId: '900' },
        'user-b',
      );

    it('adds an iTunes album with the tracklist of a MusicBrainz row to that row', async () => {
      albums = [held(42, 'MUSICBRAINZ', GROUP_HELD, 'Veridis Quo')];
      listing = [apple('900', 'Veridis Quo')];

      await expect(addApple()).resolves.toMatchObject({ id: 42 });

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
      expect(aliasIds()).toEqual(['ITUNES:900>42']);
      expect(ownerships()).toEqual(['user-b:42']);
      expect(enrichment.adoptMusicBrainz).not.toHaveBeenCalled();
    });

    it('adds an iTunes album with the title, year and track count of a row to it', async () => {
      albums = [
        held(42, 'MUSICBRAINZ', GROUP_HELD, 'Veridis Quo', {
          firstReleaseDate: '2001',
        }),
      ];
      listing = [apple('900', 'Veridis Quo', 200_000)];

      await expect(addApple()).resolves.toMatchObject({ id: 42 });

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
      expect(aliasIds()).toEqual(['ITUNES:900>42']);
    });

    const trackList = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        track(`Song ${index + 1}`, 200_000 + index * 10_000, index + 1),
      );
    const standard = (extra: Row = {}) =>
      held(42, 'ITUNES', '700', 'Discovery', {
        primaryType: 'Album',
        firstReleaseDate: '2001',
        tracks: trackList(3),
        ...extra,
      });

    it('keeps a Spotify deluxe album apart from the standard row', async () => {
      albums = [standard()];
      const deluxe = {
        ...apple('sp-1', 'Discovery (Deluxe Edition)'),
        source: 'SPOTIFY' as const,
        primaryType: 'Album',
        tracks: trackList(4),
      };

      const album = await service.addSpotifyAlbum(deluxe as never, 7, 'user-b');

      expect(album.id).not.toBe(42);
      expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(1);
      expect(aliasIds()).toEqual([]);
    });

    it('keeps an iTunes single apart from the album of the same name', async () => {
      albums = [
        standard({
          source: 'MUSICBRAINZ',
          sourceId: GROUP_HELD,
          mbid: GROUP_HELD,
        }),
      ];
      listing = [apple('900', 'Discovery - Single', 100_000)];

      const album = await addApple();

      expect(album.id).not.toBe(42);
      expect(aliasIds()).toEqual([]);
    });

    it('joins by an equal barcode although the track counts differ', async () => {
      albums = [
        standard({
          source: 'MUSICBRAINZ',
          sourceId: GROUP_HELD,
          barcode: '0724384960650',
        }),
      ];
      listing = [
        apple('900', 'Discovery (Deluxe Edition)', 100_000, {
          barcode: '724384960650',
        }),
      ];

      await expect(addApple()).resolves.toMatchObject({ id: 42 });

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    it('keeps a later MusicBrainz release of the same title but another recording apart', async () => {
      albums = [held(42, 'MUSICBRAINZ', GROUP_HELD, 'Veridis Quo')];
      listing = [apple('900', 'Veridis Quo', 200_000)];

      await expect(addApple()).resolves.toMatchObject({ id: 501 });
    });

    it.each([
      ['is of the same catalog', held(42, 'ITUNES', '111', 'Another Title')],
      [
        'already took a collection of that catalog',
        held(42, 'MUSICBRAINZ', GROUP_HELD, 'Veridis Quo'),
      ],
    ])('never joins a row that %s', async (_, row) => {
      albums = [row];
      if (row.source !== 'ITUNES')
        aliases = [{ source: 'ITUNES', sourceId: '111', albumId: 42 }];
      listing = [apple('900', 'Veridis Quo')];

      const album = await addApple();

      expect(album.id).not.toBe(42);
      expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(1);
    });

    it('gives an iTunes row the release group added over it and asks for its match', async () => {
      albums = [
        held(42, 'ITUNES', '900', 'Veridis Quo', { firstReleaseDate: '2001' }),
      ];

      await expect(
        service.addAlbum(GROUP_NEW, 'user-b'),
      ).resolves.toMatchObject({ id: 42 });

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
      expect(aliasIds()).toEqual([`MUSICBRAINZ:${GROUP_NEW}>42`]);
      expect(enrichment.adoptMusicBrainz).toHaveBeenCalledWith(42);
    });

    it('never gives a second release group to a row already matched to one', async () => {
      albums = [held(42, 'ITUNES', '900', 'Veridis Quo', { mbid: GROUP_HELD })];

      const album = await service.addAlbum(GROUP_NEW, 'user-b');

      expect(album.id).not.toBe(42);
      expect(aliasIds()).toEqual([]);
    });

    it('links no follower when a discography fetch finds the album under another catalog', async () => {
      albums = [held(42, 'MUSICBRAINZ', GROUP_HELD, 'Veridis Quo')];
      listing = [apple('900', 'Veridis Quo')];

      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
      expect(aliasIds()).toEqual(['ITUNES:900>42']);
      expect(ownerships()).toEqual([]);
    });

    it('records the ids a discography fetch merges by title', async () => {
      albums = [
        held(42, 'MUSICBRAINZ', GROUP_HELD, 'Veridis Quo', {
          firstReleaseDate: '2001',
        }),
      ];
      listing = [apple('900', 'Veridis Quo', 200_000)];
      await service.syncDiscography(7);

      albums.push(
        held(43, 'ITUNES', '700', 'Group 1', { primaryType: 'Album' }),
      );
      listing = [];
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_NEW)]);
      await service.syncDiscography(7);

      expect(aliasIds()).toEqual([
        'ITUNES:900>42',
        `MUSICBRAINZ:${GROUP_NEW}>43`,
      ]);
      expect(enrichment.adoptMusicBrainz).toHaveBeenCalledWith(43);
    });

    it('creates nothing when the discography is read again after a fold', async () => {
      albums = [
        held(42, 'MUSICBRAINZ', GROUP_HELD, 'The Nexus', { tracks: [] }),
        held(43, 'ITUNES', '700', 'The Cover Up', { tracks: [] }),
      ];
      aliases = [
        { source: 'ITUNES', sourceId: '900', albumId: 42 },
        { source: 'MUSICBRAINZ', sourceId: GROUP_NEW, albumId: 43 },
      ];
      listing = [apple('900', 'Veridis Quo'), apple('700', 'The Cover Up')];
      musicBrainz.releaseGroupsOfArtist.mockResolvedValue([group(GROUP_NEW)]);

      await expect(service.syncDiscography(7)).resolves.toBe(true);
      await expect(service.syncDiscography(7)).resolves.toBe(true);

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    it('lands another edition of a folded collection on the survivor', async () => {
      albums = [
        held(42, 'MUSICBRAINZ', GROUP_HELD, 'The Nexus', { tracks: [] }),
      ];
      aliases = [{ source: 'ITUNES', sourceId: '901', albumId: 42 }];
      listing = [
        apple('900', 'Veridis Quo'),
        apple('901', 'Veridis Quo (Deluxe Edition)'),
      ];

      await expect(addApple()).resolves.toMatchObject({ id: 42 });

      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
      expect(ownerships()).toEqual(['user-b:42']);
    });

    // Spec 150, REQ-15 AC-17
    describe('iTunes collections with one tracklist (0.4.0)', () => {
      const songs = (count: number, scale = 1) =>
        Array.from({ length: count }, (_, index) =>
          track(
            `Song ${index + 1}`,
            Math.round((200_000 + index * 10_000) * scale),
            index + 1,
          ),
        );
      const collection = (sourceId: string, extra: Row = {}) =>
        apple(sourceId, 'COWBOY BEBOP Greatest Hits', 345_000, {
          primaryType: 'Album',
          artistSourceId: '99',
          trackCount: 3,
          tracks: songs(3),
          ...extra,
        });
      const stored = (extra: Row = {}) =>
        held(42, 'ITUNES', '700', 'Tank! The! Best!', {
          primaryType: 'Album',
          tracks: songs(3),
          editions: [],
          ...extra,
        });
      const editionIds = () =>
        prisma.musicAlbumEdition.createMany.mock.calls.flatMap(([{ data }]) =>
          data.map((row: Row) => `${row.sourceId}>${row.albumId}`),
        );

      beforeEach(() => {
        prisma.musicAlbumEdition.createMany.mockResolvedValue({ count: 0 });
        prisma.musicAlbum.findUniqueOrThrow.mockImplementation(
          async ({ where }) => {
            const row = albums.find((a) => a.id === where.id)!;
            return {
              ...row,
              editions: row.editions ?? [],
              _count: { tracks: row.tracks.length },
              genres: [],
            };
          },
        );
      });

      it('adds a collection with the tracklist of another Apple artist as an edition of that row', async () => {
        albums = [stored()];
        listing = [collection('900')];

        await expect(addApple()).resolves.toMatchObject({ id: 42 });

        expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
        expect(editionIds().sort()).toEqual(['700>42', '900>42']);
        expect(ownerships()).toEqual(['user-b:42']);
      });

      it('never joins two rows of a catalog other than iTunes', async () => {
        albums = [
          held(42, 'MUSICBRAINZ', GROUP_HELD, 'Tank! the! Best!', {
            primaryType: 'Album',
            tracks: songs(3),
          }),
        ];
        musicBrainz.releaseGroup.mockResolvedValue({
          ...group(GROUP_NEW),
          title: 'Tank! the! Best!',
          primaryType: 'Album',
        });
        musicBrainz.release.mockImplementation(async (mbid: string) => ({
          ...release(mbid, GROUP_NEW),
          tracks: songs(3).map((t) => ({
            ...release('x', 'y').tracks[0],
            ...t,
          })),
        }));

        const album = await service.addAlbum(GROUP_NEW, 'user-b');

        expect(album.id).not.toBe(42);
        expect(prisma.musicAlbumEdition.createMany).not.toHaveBeenCalled();
      });

      it('keeps a collection whose durations fall outside the window as its own row', async () => {
        albums = [stored()];
        listing = [collection('900', { tracks: songs(3, 1.5) })];

        const album = await addApple();

        expect(album.id).not.toBe(42);
        expect(prisma.musicAlbum.create).toHaveBeenCalledTimes(1);
        expect(editionIds()).not.toContain('900>42');
      });

      it('leaves the tracks and the current edition of the existing row alone', async () => {
        albums = [stored({ editionSourceId: '700' })];
        listing = [collection('900')];

        await addApple();

        const writes = prisma.musicAlbum.updateMany.mock.calls.flatMap(
          ([args]) => Object.keys(args.data),
        );
        expect(writes).not.toContain('editionSourceId');
        expect(albums[0].tracks).toEqual(songs(3));
        expect(albums[0].editionSourceId).toBe('700');
      });
    });
  });

  // Spec 140, REQ-7 REQ-8 REQ-10 AC-8 AC-11
  describe('registration by catalog reference', () => {
    const ALBUM_ROW = {
      id: 100,
      mbid: null,
      source: 'ITUNES',
      sourceId: '900',
      sourceUrl: null,
      enrichedFrom: [],
      secondaryTypes: [],
      firstReleaseDate: '2024-01-01',
      genres: [],
    };
    const DETAIL = {
      source: 'ITUNES',
      sourceId: '900',
      sourceUrl: 'https://music.apple.com/us/album/900',
      mbid: null,
      editionMbid: null,
      title: 'New',
      artistName: 'Beckett',
      artistSourceId: '55',
      primaryType: 'Album',
      secondaryTypes: [],
      firstReleaseDate: '2024-01-01',
      barcode: null,
      coverUrl: 'https://apple/250.jpg',
      coverOriginalUrl: 'https://apple/3000.jpg',
      genres: [],
      tracks: [],
    };

    beforeEach(() => {
      catalog.album.mockResolvedValue(DETAIL);
      prisma.musicAlbum.create.mockResolvedValue({ id: 100 });
      prisma.musicAlbum.findUniqueOrThrow.mockResolvedValue(ALBUM_ROW);
    });

    it.each([
      ['nothing', {}],
      [
        'mbid and a source',
        { mbid: ARTIST_MBID, source: 'ITUNES' as const, sourceId: '1' },
      ],
      ['a source alone', { source: 'ITUNES' as const }],
      ['a sourceId alone', { sourceId: '1' }],
    ])(
      'refuses a reference with %s before asking any catalog',
      async (_, reference) => {
        for (const add of [
          service.addAlbumByReference(reference, 'user-a'),
          service.addArtistByReference(reference, 'user-a'),
        ]) {
          await expect(add).rejects.toMatchObject({
            response: {
              i18n: { key: 'error.music.invalid_catalog_reference' },
            },
          });
        }
        expect(catalog.album).not.toHaveBeenCalled();
        expect(musicBrainz.artist).not.toHaveBeenCalled();
      },
    );

    it('treats source MUSICBRAINZ exactly as an mbid', async () => {
      const spy = jest.spyOn(service, 'addArtist');
      await service.addArtistByReference({ mbid: ARTIST_MBID }, 'user-a');
      await service.addArtistByReference(
        { source: 'MUSICBRAINZ', sourceId: ARTIST_MBID },
        'user-a',
      );

      expect(spy.mock.calls).toEqual([
        [ARTIST_MBID, 'user-a'],
        [ARTIST_MBID, 'user-a'],
      ]);
      expect(catalog.isEnabled).not.toHaveBeenCalled();
    });

    it('refuses a disabled source and writes nothing', async () => {
      catalog.isEnabled.mockResolvedValue(false);

      await expect(
        service.addAlbumByReference(
          { source: 'ITUNES', sourceId: '900' },
          'user-a',
        ),
      ).rejects.toMatchObject({
        response: { i18n: { key: 'error.music.catalog_source_disabled' } },
      });
      expect(catalog.album).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    // Spec 150, REQ-7 AC-9
    it('links the caller to a registered Spotify album although Spotify is never enabled', async () => {
      catalog.isEnabled.mockResolvedValue(false);
      prisma.musicAlbum.findUnique.mockResolvedValue({ id: 100 });

      await expect(
        service.addAlbumByReference(
          { source: 'SPOTIFY', sourceId: 'sp-1' },
          'user-a',
        ),
      ).resolves.toMatchObject({ id: 100 });

      expect(prisma.userMusicAlbum.createMany.mock.calls[0][0].data).toEqual([
        { userId: 'user-a', albumId: 100 },
      ]);
      expect(catalog.album).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    // Spec 150, REQ-7
    it('still refuses an unregistered Spotify album', async () => {
      catalog.isEnabled.mockResolvedValue(false);

      await expect(
        service.addAlbumByReference(
          { source: 'SPOTIFY', sourceId: 'sp-1' },
          'user-a',
        ),
      ).rejects.toMatchObject({
        response: { i18n: { key: 'error.music.catalog_source_disabled' } },
      });
      expect(prisma.userMusicAlbum.createMany).not.toHaveBeenCalled();
    });

    // Spec 150, REQ-6
    it('resolves a folded catalog id to the album holding its alias', async () => {
      prisma.musicAlbumAlias.findUnique.mockResolvedValue({ albumId: 100 });
      musicBrainz.releaseGroup.mockResolvedValue(group(GROUP_NEW));

      await expect(
        service.addAlbum(GROUP_NEW, 'user-a'),
      ).resolves.toMatchObject({ id: 100 });

      expect(prisma.musicAlbumAlias.findUnique).toHaveBeenCalledWith({
        where: {
          source_sourceId: { source: 'MUSICBRAINZ', sourceId: GROUP_NEW },
        },
        select: { albumId: true },
      });
      expect(prisma.userMusicAlbum.createMany.mock.calls[0][0].data).toEqual([
        { userId: 'user-a', albumId: 100 },
      ]);
      expect(musicBrainz.releaseGroup).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    // Spec 150, REQ-7
    it('links the caller to an album holding that iTunes id only as an edition', async () => {
      catalog.isEnabled.mockResolvedValue(false);
      prisma.musicAlbumEdition.findUnique.mockResolvedValue({ albumId: 100 });

      await expect(
        service.addAlbumByReference(
          { source: 'ITUNES', sourceId: '901' },
          'user-a',
        ),
      ).resolves.toMatchObject({ id: 100 });

      expect(prisma.userMusicAlbum.createMany.mock.calls[0][0].data).toEqual([
        { userId: 'user-a', albumId: 100 },
      ]);
      expect(catalog.album).not.toHaveBeenCalled();
    });

    it('follows an artist registered from a Spotify link without asking any catalog', async () => {
      catalog.isEnabled.mockResolvedValue(false);
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });

      await service.addArtistByReference(
        { source: 'SPOTIFY', sourceId: 'sp-1' },
        'user-a',
      );

      expect(prisma.userMusicArtist.createMany.mock.calls[0][0].data).toEqual([
        { userId: 'user-a', artistId: 7 },
      ]);
      expect(catalog.artist).not.toHaveBeenCalled();
    });

    it.each([
      [itunesError('not_found'), 404, { key: 'error.music.not_found' }],
      [
        itunesError('unavailable'),
        503,
        {
          key: 'error.music.catalog_source_unavailable',
          params: { source: 'Apple Music' },
        },
      ],
      [
        discogsError('unauthorized'),
        503,
        { key: 'error.music.discogs_unauthorized' },
      ],
    ])('maps %s and writes no row', async (failure, status, i18n) => {
      catalog.album.mockRejectedValue(failure);

      await expect(
        service.addAlbumByReference(
          { source: failure.source, sourceId: '900' },
          'user-a',
        ),
      ).rejects.toMatchObject({ status, response: { i18n } });
      expect(prisma.musicArtist.create).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.create).not.toHaveBeenCalled();
    });

    it('attaches the album to the artist already holding the link, with no MBID', async () => {
      prisma.musicArtistCatalogLink.findUnique.mockResolvedValue({
        artistId: 7,
      });

      await service.addAlbumByReference(
        { source: 'ITUNES', sourceId: '900' },
        'user-a',
      );

      expect(catalog.artist).not.toHaveBeenCalled();
      expect(prisma.musicAlbum.create.mock.calls[0][0].data).toMatchObject({
        artistId: 7,
        mbid: null,
        editionMbid: null,
        source: 'ITUNES',
        sourceId: '900',
        coverOriginalUrl: 'https://apple/3000.jpg',
      });
      // Spec 142, REQ-8
      expect(enrichment.enrich).toHaveBeenCalledTimes(1);
    });

    it('registers the artist from the same source, unfollowed, when nobody holds the link', async () => {
      catalog.artist.mockResolvedValue({
        source: 'ITUNES',
        sourceId: '55',
        sourceUrl: null,
        mbid: null,
        name: 'Beckett',
        sortName: 'Beckett',
        disambiguation: null,
        artistType: null,
        country: null,
        genres: [],
      });

      await service.addAlbumByReference(
        { source: 'ITUNES', sourceId: '900' },
        'user-a',
      );

      expect(catalog.artist).toHaveBeenCalledWith(
        'ITUNES',
        '55',
        undefined,
        'US',
      );
      expect(
        prisma.musicArtist.create.mock.calls[0][0].data.catalogLinks.create,
      ).toMatchObject({
        source: 'ITUNES',
        sourceId: '55',
        linkedBy: 'REGISTRATION',
      });
      expect(prisma.userMusicArtist.createMany).not.toHaveBeenCalled();
    });
  });

  describe('resumeIfPending', () => {
    it('resumes an unsynced artist someone follows', async () => {
      prisma.userMusicArtist.findFirst.mockResolvedValue({ userId: 'user-a' });

      await service.resumeIfPending({ id: 7, discographySyncedAt: null });
      await flush();

      expect(musicBrainz.releaseGroupsOfArtist).toHaveBeenCalledWith(
        ARTIST_MBID,
      );
    });

    it('never fetches the discography of an artist nobody follows', async () => {
      await service.resumeIfPending({ id: 7, discographySyncedAt: null });
      await flush();

      expect(redis.set).not.toHaveBeenCalled();
      expect(musicBrainz.releaseGroupsOfArtist).not.toHaveBeenCalled();
    });
  });
});
