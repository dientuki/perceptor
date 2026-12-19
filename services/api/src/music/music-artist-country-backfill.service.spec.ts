import { NotFoundException } from '@nestjs/common';
import { MusicCatalogSource } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import {
  ARTIST_COUNTRY_BACKFILL_DONE_KEY,
  MusicArtistCountryBackfillService,
} from './music-artist-country-backfill.service';

// Artists linked to MusicBrainz before the linker copied the country keep an
// empty one forever, since nothing reads it again; a pass stamped done after a
// MusicBrainz failure would leave them that way for good, and a pass with no
// stamp asks MusicBrainz about every one on every boot (Spec 142, REQ-3 REQ-16).
describe('MusicArtistCountryBackfillService', () => {
  let prisma: {
    setting: { findUnique: jest.Mock; upsert: jest.Mock };
    musicArtist: { findMany: jest.Mock; updateMany: jest.Mock };
  };
  let musicBrainz: { artist: jest.Mock };
  let service: MusicArtistCountryBackfillService;

  const countries: Record<string, string | null> = {
    'mb-soda': 'AR',
    'mb-none': null,
  };

  beforeEach(() => {
    prisma = {
      setting: {
        findUnique: jest.fn().mockResolvedValue(null),
        upsert: jest.fn(),
      },
      musicArtist: {
        findMany: jest.fn().mockResolvedValue([
          { id: 63, mbid: 'mb-soda', catalogLinks: [] },
          { id: 64, mbid: null, catalogLinks: [{ sourceId: 'mb-none' }] },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    musicBrainz = {
      artist: jest.fn((mbid: string) =>
        mbid in countries
          ? Promise.resolve({ country: countries[mbid] })
          : Promise.reject(new NotFoundException()),
      ),
    };
    service = new MusicArtistCountryBackfillService(
      prisma as unknown as PrismaService,
      musicBrainz as unknown as MusicBrainzClient,
    );
  });

  it('fills the country of a linked artist that has none, and stamps the pass', async () => {
    await service.backfill();

    const [{ where }] = prisma.musicArtist.findMany.mock.calls[0] as [
      { where: { country: unknown; source: unknown } },
    ];
    expect(where.country).toBeNull();
    expect(where.source).toEqual({ not: MusicCatalogSource.MUSICBRAINZ });
    expect(musicBrainz.artist).toHaveBeenCalledWith('mb-none');
    expect(prisma.musicArtist.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.musicArtist.updateMany).toHaveBeenCalledWith({
      where: { id: 63, country: null },
      data: { country: 'AR' },
    });
    expect(prisma.setting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { key: ARTIST_COUNTRY_BACKFILL_DONE_KEY },
      }),
    );
  });

  // Spec 175, NFR-1
  it('writes no genre link while filling an AR country', async () => {
    const genreWrites = {
      musicAlbumGenre: { createMany: jest.fn(), create: jest.fn() },
      musicArtistGenre: { createMany: jest.fn(), create: jest.fn() },
      musicGenre: { createMany: jest.fn(), create: jest.fn() },
    };
    Object.assign(prisma, genreWrites);

    await service.backfill();

    expect(prisma.musicArtist.updateMany).toHaveBeenCalledWith({
      where: { id: 63, country: null },
      data: { country: 'AR' },
    });
    for (const model of Object.values(genreWrites)) {
      for (const write of Object.values(model)) {
        expect(write).not.toHaveBeenCalled();
      }
    }
  });

  it('stamps the pass when MusicBrainz no longer knows an artist', async () => {
    prisma.musicArtist.findMany.mockResolvedValue([
      { id: 70, mbid: 'mb-gone', catalogLinks: [] },
    ]);

    await service.backfill();

    expect(prisma.setting.upsert).toHaveBeenCalled();
  });

  it('leaves the pass unstamped when MusicBrainz fails, so the next boot retries', async () => {
    musicBrainz.artist.mockRejectedValueOnce(new Error('503'));

    await service.backfill();

    expect(prisma.musicArtist.updateMany).not.toHaveBeenCalled();
    expect(prisma.setting.upsert).not.toHaveBeenCalled();
  });

  it('asks MusicBrainz nothing once the pass ran', async () => {
    prisma.setting.findUnique.mockResolvedValue({ value: '2026-12-18' });

    await service.backfill();

    expect(prisma.musicArtist.findMany).not.toHaveBeenCalled();
    expect(musicBrainz.artist).not.toHaveBeenCalled();
  });
});
