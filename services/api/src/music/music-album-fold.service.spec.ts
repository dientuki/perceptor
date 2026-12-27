import { PrismaService } from '@/prisma/prisma.service';
import { MusicPrismaFake } from '@/music-acquisition/testing/music-prisma.fake';
import { MusicAlbumFoldService } from './music-album-fold.service';

type Row = Record<string, any>;

// This suite exists because a fold that loses a collection raises nothing:
// when two Apple rows of one record are folded, the folded row's own
// collection and its editions are cascaded away with it unless they are moved
// first, so the survivor silently stops offering them as editions, and an
// alias recorded in the wrong order makes the survivor adopt the wrong
// MusicBrainz release later (Spec 150, REQ-17). It runs over the in-memory
// Prisma fake, which enforces the unique catalog keys and cascades deletes.
describe('MusicAlbumFoldService editions mode', () => {
  let prisma: MusicPrismaFake;
  let service: MusicAlbumFoldService;

  const album = (data: Row = {}): Row =>
    prisma.seed('musicAlbum', {
      artistId: 1,
      source: 'ITUNES',
      sourceId: String(1000 + prisma.tables.musicAlbum.length),
      mbid: null,
      title: 'Knockin on Heavens Door',
      primaryType: 'Album',
      secondaryTypes: [],
      firstReleaseDate: '2002-03-04',
      barcode: null,
      createdAt: new Date('2026-01-01'),
      ...data,
    });
  const track = (albumId: number, position: number, title: string): Row =>
    prisma.seed('musicTrack', {
      albumId,
      discNumber: 1,
      position,
      title,
      status: 'MISSING',
      youtubeChosenByUser: false,
      durationMs: 180_000 + position * 1000,
    });
  const tracksOf = (albumId: number, titles: string[]) =>
    titles.map((title, index) => track(albumId, index + 1, title));
  const edition = (albumId: number, source: string, sourceId: string): Row =>
    prisma.seed('musicAlbumEdition', {
      albumId,
      source,
      sourceId,
      storefront: 'GB',
      title: 'Edition',
      releaseDate: '2003',
      trackCount: 2,
    });

  const run = async (survivorId: number, foldedIds: number[]) =>
    prisma.$transaction(async (tx: any) => {
      for (const model of ['musicAlbum', 'musicAlbumEdition']) {
        const original = tx[model].findMany.bind(tx[model]);
        tx[model].findMany = (args: Row = {}) => {
          for (const entry of args.where?.OR ?? []) {
            const extra = Object.keys(entry).filter(
              (key) => key !== 'source' && key !== 'sourceId',
            );
            if (extra.length > 0) {
              throw new Error(
                `Invalid ${model}.findMany() invocation: OR entry carries ${extra.join(',')}`,
              );
            }
          }
          return original(args);
        };
      }
      const rows = await service.loadRows(tx, 1, { busy: false });
      const byId = (id: number) => rows.find((row) => row.id === id)!;
      await service.fold(tx, byId(survivorId), foldedIds.map(byId), 'editions');
    });

  const keys = (model: string, where: Row = {}) =>
    prisma
      .rows(model, where)
      .map((row: Row) => `${row.source}:${row.sourceId}`)
      .sort();

  beforeEach(() => {
    prisma = new MusicPrismaFake();
    service = new MusicAlbumFoldService();
    void (prisma as unknown as PrismaService);
  });

  it('keeps the folded rows own collection and every edition it held as editions of the survivor', async () => {
    const survivor = album({ sourceId: '1' });
    const folded = album({ sourceId: '2', firstReleaseDate: '2003-05-06' });
    tracksOf(survivor.id, ['A', 'B']);
    tracksOf(folded.id, ['A', 'B']);
    edition(folded.id, 'ITUNES', '22');

    await run(survivor.id, [folded.id]);

    expect(prisma.rows('musicAlbum').map((row: Row) => row.id)).toEqual([
      survivor.id,
    ]);
    expect(keys('musicAlbumEdition', { albumId: survivor.id })).toEqual([
      'ITUNES:2',
      'ITUNES:22',
    ]);
    const own = prisma.rows('musicAlbumEdition', { sourceId: '2' })[0];
    expect(own).toMatchObject({
      storefront: 'US',
      title: 'Knockin on Heavens Door',
      releaseDate: '2003-05-06',
      trackCount: 2,
    });
  });

  // Prisma rejects a where.OR entry that carries more than the catalog pair;
  // the fake accepts anything, so the run above guards the shape itself.
  it('looks up taken catalog ids with source and sourceId pairs only, never whole edition or alias rows', async () => {
    const survivor = album({ sourceId: '1' });
    const folded = album({ sourceId: '2', mbid: 'mb-folded' });
    tracksOf(survivor.id, ['A', 'B']);
    tracksOf(folded.id, ['A', 'B']);
    edition(folded.id, 'ITUNES', '22');
    prisma.seed('musicAlbumAlias', {
      albumId: folded.id,
      source: 'ITUNES',
      sourceId: '23',
    });

    await run(survivor.id, [folded.id]);

    expect(keys('musicAlbumAlias', { albumId: survivor.id })).toContain(
      'ITUNES:23',
    );
  });

  it('does not add a second edition when the folded row already lists its own collection', async () => {
    const survivor = album({ sourceId: '1' });
    const folded = album({ sourceId: '2' });
    tracksOf(survivor.id, ['A', 'B']);
    tracksOf(folded.id, ['A', 'B']);
    edition(folded.id, 'ITUNES', '2');

    await run(survivor.id, [folded.id]);

    expect(keys('musicAlbumEdition')).toEqual(['ITUNES:2']);
    expect(prisma.rows('musicAlbumEdition')[0].storefront).toBe('GB');
  });

  it('records the MusicBrainz id of the same-tracklist row first and never writes the survivors own', async () => {
    const survivor = album({ sourceId: '1', mbid: 'mb-own' });
    const other = album({ sourceId: '2', mbid: 'mb-other' });
    const same = album({ sourceId: '3', mbid: 'mb-same' });
    const tied = album({ sourceId: '4', mbid: 'mb-own' });
    tracksOf(survivor.id, ['A', 'B', 'C']);
    tracksOf(other.id, ['X', 'Y', 'Z', 'W']);
    tracksOf(same.id, ['A', 'B', 'C']);
    tracksOf(tied.id, ['X', 'Y', 'Z', 'W']);

    await run(survivor.id, [other.id, same.id, tied.id]);

    const aliases = prisma
      .rows('musicAlbumAlias', { source: 'MUSICBRAINZ' })
      .sort((a: Row, b: Row) => a.id - b.id)
      .map((row: Row) => row.sourceId);
    expect(aliases).toEqual(['mb-same', 'mb-other']);
    expect(prisma.rows('musicAlbum', { id: survivor.id })[0].mbid).toBe(
      'mb-own',
    );
  });

  // Spec 178, REQ-10
  it.each([
    ['QUEUED', true],
    ['RUNNING', true],
    ['COMPLETED', false],
  ])(
    'reads an album with a %s album gain as busy: %s',
    async (status, busy) => {
      const survivor = album({ sourceId: '1' });
      const folded = album({ sourceId: '2' });
      prisma.seed('musicAlbumGain', { albumId: folded.id, status });

      const rows = await prisma.$transaction(async (tx: any) =>
        service.loadRows(tx, 1, { busy: true }),
      );

      expect(
        (rows as { id: number; busy: boolean }[]).map((row) => [
          row.id,
          row.busy,
        ]),
      ).toEqual([
        [survivor.id, false],
        [folded.id, busy],
      ]);
    },
  );

  it('moves the owners and keeps the survivors tracks untouched', async () => {
    const survivor = album({ sourceId: '1' });
    const folded = album({ sourceId: '2' });
    const kept = tracksOf(survivor.id, ['A', 'B']);
    tracksOf(folded.id, ['A', 'B']);
    prisma.seed('userMusicAlbum', {
      albumId: folded.id,
      userId: 'u1',
      createdAt: new Date(2026, 0, 2),
    });

    await run(survivor.id, [folded.id]);

    expect(
      prisma
        .rows('userMusicAlbum')
        .map((row: Row) => [row.albumId, row.userId]),
    ).toEqual([[survivor.id, 'u1']]);
    expect(prisma.rows('musicTrack').map((row: Row) => row.id)).toEqual(
      kept.map((row) => row.id),
    );
  });
});
