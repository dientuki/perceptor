import type { Prisma } from '@prisma/client';
import { oweRetag } from './owed-retag';

// This suite exists because an owed retag is the only memory that an album's tags are stale:
// stamping the wrong user makes the sweep act in someone else's name, and marking an album whose
// only filed tracks are adopted queues a retag that can never rewrite anything. Neither raises
// an error anywhere. The fake below applies the real where clauses, so a dropped filter fails.
type Track = { albumId: number; filePath: string | null; fileAdopted: boolean };
type Owner = { albumId: number; userId: string; createdAt: Date };
type Album = {
  id: number;
  retagOwedAt: Date | null;
  retagOwedById: string | null;
};

type TrackWhere = {
  albumId: { in: number[] };
  filePath?: { not: null };
  fileAdopted?: boolean;
};
type UpdateWhere = { id: number; retagOwedAt: Date | null };

function fakeTx(tracks: Track[], owners: Owner[], albums: Album[]) {
  return {
    musicTrack: {
      findMany: ({ where }: { where: TrackWhere }) =>
        Promise.resolve(
          tracks.filter(
            (t) =>
              where.albumId.in.includes(t.albumId) &&
              (where.filePath?.not !== null || t.filePath !== null) &&
              (where.fileAdopted === undefined ||
                t.fileAdopted === where.fileAdopted),
          ),
        ),
    },
    userMusicAlbum: {
      findFirst: ({ where }: { where: { albumId: number } }) =>
        Promise.resolve(
          owners
            .filter((o) => o.albumId === where.albumId)
            .sort(
              (a, b) =>
                a.createdAt.getTime() - b.createdAt.getTime() ||
                a.userId.localeCompare(b.userId),
            )[0] ?? null,
        ),
    },
    musicAlbum: {
      updateMany: ({
        where,
        data,
      }: {
        where: UpdateWhere;
        data: Partial<Album>;
      }) => {
        const hit = albums.filter(
          (a) => a.id === where.id && a.retagOwedAt === where.retagOwedAt,
        );
        hit.forEach((a) => Object.assign(a, data));
        return Promise.resolve({ count: hit.length });
      },
    },
  } as unknown as Prisma.TransactionClient;
}

describe('oweRetag', () => {
  const owners: Owner[] = [
    { albumId: 1, userId: 'u9', createdAt: new Date('2026-02-01') },
    { albumId: 1, userId: 'u4', createdAt: new Date('2026-01-01') },
  ];
  const fresh = (): Album[] => [
    { id: 1, retagOwedAt: null, retagOwedById: null },
  ];
  const filed: Track = { albumId: 1, filePath: 'a.flac', fileAdopted: false };

  it('stamps the requested user instead of the earliest owner', async () => {
    const albums = fresh();
    const n = await oweRetag(fakeTx([filed], owners, albums), [1], 'u9');
    expect(n).toBe(1);
    expect(albums[0].retagOwedById).toBe('u9');
  });

  it('stamps the earliest owner when no requester is given', async () => {
    const albums = fresh();
    await oweRetag(fakeTx([filed], owners, albums), [1]);
    expect(albums[0].retagOwedById).toBe('u4');
  });

  it('does not mark an album whose only filed tracks are adopted', async () => {
    const albums = fresh();
    const adopted = { ...filed, fileAdopted: true };
    const n = await oweRetag(fakeTx([adopted], owners, albums), [1], 'u9');
    expect(n).toBe(0);
    expect(albums[0].retagOwedAt).toBeNull();
  });

  it('does not mark an album with no filed track', async () => {
    const albums = fresh();
    const none = { ...filed, filePath: null };
    expect(await oweRetag(fakeTx([none], owners, albums), [1], 'u9')).toBe(0);
  });

  it('keeps an existing mark', async () => {
    const albums: Album[] = [
      { id: 1, retagOwedAt: new Date(0), retagOwedById: 'u4' },
    ];
    expect(await oweRetag(fakeTx([filed], owners, albums), [1], 'u9')).toBe(0);
    expect(albums[0].retagOwedById).toBe('u4');
  });
});
