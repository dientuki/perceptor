import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { itunesError } from '@/clients/itunes/errors';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { coverUrl } from './cover';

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
    $transaction: jest.Mock;
  };
  let catalog: { enabledSources: jest.Mock; albumByBarcode: jest.Mock };
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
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
      artist: { name: 'Beckett', catalogLinks: [] },
    };
    prisma = {
      musicAlbum: {
        findUnique: jest.fn(async () => ({ ...row, _count: { genres: genreRows } })),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      musicGenre: {
        createMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([
          { id: 1, name: 'Rock' },
          { id: 2, name: 'Pop' },
        ]),
      },
      musicAlbumGenre: { count: jest.fn(async () => genreRows), createMany: jest.fn() },
      $transaction: jest.fn((fn) => fn(prisma)),
    };
    catalog = {
      enabledSources: jest.fn().mockResolvedValue([MUSICBRAINZ, ITUNES]),
      albumByBarcode: jest.fn().mockResolvedValue(FOUND),
    };
    fetchMock = jest.spyOn(global, 'fetch').mockResolvedValue({ status: 404 } as Response);
    service = new MusicEnrichmentService(
      prisma as unknown as PrismaService,
      catalog as unknown as CatalogSourcesService,
      {} as MusicBrainzClient,
    );
  });

  afterEach(() => fetchMock.mockRestore());

  const writes = () => prisma.musicAlbum.updateMany.mock.calls.map((call) => call[0].data);
  const stamped = () => writes().some((data) => 'enrichmentCheckedAt' in data);

  it('fills every empty field, guarding each write on the field still being empty', async () => {
    await service.enrich(5);

    expect(prisma.musicAlbum.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 5, coverUrl: coverUrl(MBID), coverOriginalUrl: null },
      data: { coverUrl: FOUND.coverUrl, coverOriginalUrl: FOUND.coverOriginalUrl },
    });
    expect(prisma.musicAlbumGenre.createMany.mock.calls[0][0].data).toEqual([
      { genreId: 1, votes: 2, albumId: 5 },
      { genreId: 2, votes: 1, albumId: 5 },
    ]);
    expect(writes()).toContainEqual({ firstReleaseDate: '2004-05-06' });
    expect(writes()).toContainEqual({ enrichedFrom: [ITUNES] });
    expect(stamped()).toBe(true);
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
    fetchMock.mockResolvedValue({ status: 307 } as Response);

    await service.enrich(5);

    expect(prisma.musicAlbumGenre.createMany).not.toHaveBeenCalled();
    expect(writes()).toEqual([{ enrichmentCheckedAt: expect.any(Date) }]);
  });

  it.each([
    ['a server error', () => fetchMock.mockResolvedValue({ status: 503 } as Response)],
    ['a network error', () => fetchMock.mockRejectedValue(new Error('ECONNRESET'))],
  ])('keeps the cover and leaves the album unchecked on %s from the archive', async (_, fail) => {
    fail();

    await expect(service.enrich(5)).resolves.toBe(false);

    expect(writes().some((data) => 'coverUrl' in data)).toBe(false);
    expect(stamped()).toBe(false);
  });

  it('leaves the marker null when a catalog fails', async () => {
    catalog.albumByBarcode.mockRejectedValue(itunesError('unavailable'));

    await expect(service.enrich(5)).resolves.toBe(false);

    expect(writes()).toEqual([]);
  });

  it('never looks a checked album up again', async () => {
    row.enrichmentCheckedAt = new Date();

    await service.enrich(5);

    expect(catalog.albumByBarcode).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });
});
