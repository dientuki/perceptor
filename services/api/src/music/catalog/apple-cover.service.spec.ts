import { MusicCatalogSource } from '@prisma/client';
import { CatalogSourceError } from '@/clients/catalog-source-error';
import { AppleCoverService } from './apple-cover.service';

const COVER = 'https://is1.mzstatic.com/image/a/3000x3000bb.jpg';
const NOW = new Date('2026-12-17T00:00:00Z');

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    source: MusicCatalogSource.MUSICBRAINZ,
    title: 'Discovery',
    barcode: null,
    coverOriginalUrl: null,
    appleCoverUrl: null,
    appleCoverCheckedAt: null,
    artist: { name: 'Daft Punk', country: 'FR' },
    editions: [],
    aliases: [],
    _count: { tracks: 14 },
    ...overrides,
  };
}

function build(album: ReturnType<typeof row>, enabled = true) {
  const prisma = {
    musicAlbum: {
      findUnique: jest.fn().mockResolvedValue(album),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const itunes = {
    album: jest.fn(),
    albumsByUpc: jest.fn().mockResolvedValue([]),
    searchAlbums: jest.fn().mockResolvedValue([]),
  };
  const sources = { isEnabled: jest.fn().mockResolvedValue(enabled) };
  const service = new AppleCoverService(
    prisma as never,
    itunes as never,
    sources as never,
  );
  return { service, prisma, itunes };
}

const hit = (overrides: Record<string, unknown> = {}) => ({
  title: 'Discovery',
  artistName: 'Daft Punk',
  trackCount: 14,
  coverOriginalUrl: COVER,
  ...overrides,
});

// This suite exists because the Apple cover lookup is remembered on the album:
// a lookup that wrote on a transport failure would mark an album "none found"
// for 30 days and file its small catalog cover with no error anywhere, and one
// that ignored the stored verdict would search iTunes once per track.
describe('AppleCoverService.resolve', () => {
  it('writes the artwork and the check time once when a strict search matches', async () => {
    const { service, prisma, itunes } = build(row());
    itunes.searchAlbums.mockResolvedValue([hit()]);
    await expect(service.resolve(7, NOW)).resolves.toBe(COVER);
    expect(prisma.musicAlbum.update).toHaveBeenCalledTimes(1);
    expect(prisma.musicAlbum.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { appleCoverUrl: COVER, appleCoverCheckedAt: NOW },
    });
  });

  it('writes nothing when the transport fails, so it is looked up again', async () => {
    const { service, prisma, itunes } = build(row());
    itunes.searchAlbums.mockRejectedValue(
      new CatalogSourceError(MusicCatalogSource.ITUNES, 'unavailable'),
    );
    await expect(service.resolve(7, NOW)).resolves.toBeNull();
    expect(prisma.musicAlbum.update).not.toHaveBeenCalled();
  });

  it('stores a none-found verdict and does not query again within 30 days', async () => {
    const { service, prisma } = build(row());
    await expect(service.resolve(7, NOW)).resolves.toBeNull();
    expect(prisma.musicAlbum.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { appleCoverUrl: null, appleCoverCheckedAt: NOW },
    });

    const recent = new Date(NOW.getTime() - 29 * 24 * 3600 * 1000);
    const again = build(row({ appleCoverCheckedAt: recent }));
    await expect(again.service.resolve(7, NOW)).resolves.toBeNull();
    expect(again.itunes.searchAlbums).not.toHaveBeenCalled();
    expect(again.prisma.musicAlbum.update).not.toHaveBeenCalled();
  });

  it('looks a none-found verdict older than 30 days up again', async () => {
    const old = new Date(NOW.getTime() - 31 * 24 * 3600 * 1000);
    const { service, itunes } = build(row({ appleCoverCheckedAt: old }));
    await service.resolve(7, NOW);
    expect(itunes.searchAlbums).toHaveBeenCalled();
  });

  it('never looks a stored artwork up again', async () => {
    const { service, itunes, prisma } = build(row({ appleCoverUrl: COVER }));
    await expect(service.resolve(7, NOW)).resolves.toBe(COVER);
    expect(itunes.searchAlbums).not.toHaveBeenCalled();
    expect(prisma.musicAlbum.update).not.toHaveBeenCalled();
  });

  it('makes no request and writes nothing while Apple Music is disabled', async () => {
    const { service, itunes, prisma } = build(row(), false);
    await expect(service.resolve(7, NOW)).resolves.toBeNull();
    expect(itunes.searchAlbums).not.toHaveBeenCalled();
    expect(itunes.albumsByUpc).not.toHaveBeenCalled();
    expect(prisma.musicAlbum.update).not.toHaveBeenCalled();
  });

  it('uses the own cover of an ITUNES album without any request', async () => {
    const { service, itunes } = build(
      row({ source: MusicCatalogSource.ITUNES, coverOriginalUrl: COVER }),
    );
    await expect(service.resolve(7, NOW)).resolves.toBe(COVER);
    expect(itunes.searchAlbums).not.toHaveBeenCalled();
  });

  it('prefers the barcode lookup over the search when exactly one collection answers', async () => {
    const { service, itunes } = build(row({ barcode: '0724384960650' }));
    itunes.albumsByUpc.mockResolvedValue([hit()]);
    await expect(service.resolve(7, NOW)).resolves.toBe(COVER);
    expect(itunes.searchAlbums).not.toHaveBeenCalled();
  });

  it('gives no cover for an ambiguous search (same album, different artwork)', async () => {
    const { service, prisma, itunes } = build(row());
    itunes.searchAlbums.mockResolvedValue([
      hit(),
      hit({
        coverOriginalUrl: 'https://is1.mzstatic.com/image/b/3000x3000bb.jpg',
      }),
    ]);
    await expect(service.resolve(7, NOW)).resolves.toBeNull();
    expect(prisma.musicAlbum.update).toHaveBeenCalledWith({
      where: { id: 7 },
      data: { appleCoverUrl: null, appleCoverCheckedAt: NOW },
    });
  });
});
