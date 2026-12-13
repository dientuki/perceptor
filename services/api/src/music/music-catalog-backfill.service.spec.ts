import {
  MAX_CONSECUTIVE_FAILURES,
  MusicCatalogBackfillService,
} from './music-catalog-backfill.service';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicRegistrationService } from './music-registration.service';
import { MusicEnrichmentService } from './music-enrichment.service';

interface ArtistRow {
  id: number;
  followed: boolean;
  catalogLinksCheckedAt: Date | null;
}

interface AlbumRow {
  id: number;
  enrichmentCheckedAt: Date | null;
}

// This suite exists because the catalog boot pass fails with nothing to notice:
// one that re-reads checked rows spends the iTunes and Discogs quotas on every
// restart, one that keeps going against a catalog that is down hammers it for
// the whole library, and one that checks artists nobody follows registers
// discographies nobody asked for (Spec 140, REQ-14 AC-2).
describe('MusicCatalogBackfillService', () => {
  let artists: ArtistRow[];
  let albums: AlbumRow[];
  let registration: { syncDiscography: jest.Mock };
  let enrichment: { enrich: jest.Mock };
  let service: MusicCatalogBackfillService;

  beforeEach(() => {
    artists = [];
    albums = [];
    const prisma = {
      musicArtist: {
        findMany: jest.fn(async ({ where }) =>
          artists.filter(
            (row) =>
              row.catalogLinksCheckedAt === where.catalogLinksCheckedAt &&
              (!where.users || row.followed),
          ),
        ),
      },
      musicAlbum: {
        findMany: jest.fn(async ({ where }) =>
          albums.filter(
            (row) => row.enrichmentCheckedAt === where.enrichmentCheckedAt,
          ),
        ),
      },
    };
    registration = {
      syncDiscography: jest.fn(async (id: number) => {
        artists.find((row) => row.id === id)!.catalogLinksCheckedAt =
          new Date();
        return true;
      }),
    };
    enrichment = {
      enrich: jest.fn(async (id: number) => {
        albums.find((row) => row.id === id)!.enrichmentCheckedAt = new Date();
        return true;
      }),
    };
    service = new MusicCatalogBackfillService(
      prisma as unknown as PrismaService,
      registration as unknown as MusicRegistrationService,
      enrichment as unknown as MusicEnrichmentService,
    );
  });

  const artist = (id: number, extra: Partial<ArtistRow> = {}) =>
    artists.push({ id, followed: true, catalogLinksCheckedAt: null, ...extra });
  const album = (id: number, enrichmentCheckedAt: Date | null = null) =>
    albums.push({ id, enrichmentCheckedAt });

  it('checks followed artists and unchecked albums once, and nothing on the next boot', async () => {
    artist(1);
    album(10);

    await service.backfill();
    await service.backfill();

    expect(registration.syncDiscography.mock.calls).toEqual([[1]]);
    expect(enrichment.enrich.mock.calls).toEqual([[10]]);
  });

  it('skips a stamped row and an artist nobody follows', async () => {
    artist(1, { catalogLinksCheckedAt: new Date() });
    artist(2, { followed: false });
    album(10, new Date());

    await service.backfill();

    expect(registration.syncDiscography).not.toHaveBeenCalled();
    expect(enrichment.enrich).not.toHaveBeenCalled();
  });

  it('stops the whole pass after five consecutive failures', async () => {
    for (let id = 1; id <= MAX_CONSECUTIVE_FAILURES + 2; id++) artist(id);
    album(10);
    registration.syncDiscography.mockResolvedValue(false);

    await service.backfill();

    expect(registration.syncDiscography).toHaveBeenCalledTimes(
      MAX_CONSECUTIVE_FAILURES,
    );
    expect(enrichment.enrich).not.toHaveBeenCalled();
  });

  it('keeps going when failures are not consecutive', async () => {
    for (let id = 1; id <= MAX_CONSECUTIVE_FAILURES * 2; id++) album(id);
    enrichment.enrich.mockImplementation(async (id: number) => {
      if (id % 2 === 0) throw new Error('down');
      return true;
    });

    await service.backfill();

    expect(enrichment.enrich).toHaveBeenCalledTimes(
      MAX_CONSECUTIVE_FAILURES * 2,
    );
  });
});
