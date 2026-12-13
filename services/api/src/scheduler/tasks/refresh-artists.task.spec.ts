/**
 * This test exists because otherwise a wrong batch size, order or filter fails
 * with no error anywhere: the run reads SUCCESS while the catalogs receive
 * every artist at once, an unfollowed artist is read, the same recent artists
 * are read again and the oldest ones never, or a held claim eats the day's
 * only slot. The fake applies the `where` and `orderBy` the task sends, so
 * dropping either is visible.
 */
// Spec 145, REQ-3 REQ-4 REQ-5 AC-2 AC-10
import { RefreshArtistsTask } from './refresh-artists.task';

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

type Artist = {
  id: number;
  discographySyncedAt: Date | null;
  discographyAttemptedAt: Date | null;
  followers: number;
};

const artist = (
  id: number,
  syncedDaysAgo: number | null,
  followers = 1,
  attemptedDaysAgo = syncedDaysAgo,
): Artist => ({
  id,
  discographySyncedAt: syncedDaysAgo === null ? null : daysAgo(syncedDaysAgo),
  discographyAttemptedAt:
    attemptedDaysAgo === null ? null : daysAgo(attemptedDaysAgo),
  followers,
});

function build(artists: Artist[]) {
  const matches = (row: Artist, where: any) =>
    (!where.users || row.followers > 0) &&
    (!where.OR ||
      where.OR.some(({ discographySyncedAt: wanted }: any) =>
        wanted === null
          ? row.discographySyncedAt === null
          : row.discographySyncedAt !== null &&
            row.discographySyncedAt < wanted.lt,
      ));
  const prisma = {
    musicArtist: {
      count: jest.fn(
        async ({ where }) =>
          artists.filter((row) => matches(row, where)).length,
      ),
      findMany: jest.fn(async ({ where, orderBy }) => {
        const rows = artists.filter((row) => matches(row, where));
        rows.sort((a, b) => {
          for (const clause of orderBy ?? []) {
            const [field, rule] = Object.entries<any>(clause)[0];
            const x = (a as any)[field];
            const y = (b as any)[field];
            if (x === y) continue;
            if (x === null || y === null) {
              return (x === null ? -1 : 1) * (rule.nulls === 'first' ? 1 : -1);
            }
            const diff = Number(x) - Number(y);
            if (diff !== 0) return diff;
          }
          return 0;
        });
        return rows;
      }),
    },
  };
  const registration = {
    claimDiscography: jest.fn().mockResolvedValue(true),
    syncDiscographyClaimed: jest.fn().mockResolvedValue(true),
  };
  const task = new RefreshArtistsTask(prisma as never, registration as never);
  const read = () =>
    registration.syncDiscographyClaimed.mock.calls.map(([id]) => id);
  return { task, registration, read };
}

const due = (count: number) =>
  Array.from({ length: count }, (_, i) => artist(i + 1, 40));

describe('RefreshArtistsTask', () => {
  it.each([
    [30, 1],
    [31, 2],
    [300, 10],
  ])('reads, with %i followed artists, %i per run', async (followed, batch) => {
    const { task, read } = build(due(followed));

    await expect(task.run()).resolves.toEqual({ itemsProcessed: batch });

    expect(read()).toHaveLength(batch);
  });

  it('makes no call when nobody is followed', async () => {
    const { task, registration } = build([artist(1, null, 0)]);

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 0 });

    expect(registration.claimDiscography).not.toHaveBeenCalled();
    expect(registration.syncDiscographyClaimed).not.toHaveBeenCalled();
  });

  it('reads never-attempted artists first, then the oldest attempt, and only followed artists past 30 days', async () => {
    const rows = [
      artist(1, 40),
      artist(2, 90),
      artist(3, null),
      artist(4, 10),
      artist(5, null, 0),
      ...Array.from({ length: 90 }, (_, i) => artist(100 + i, 1)),
    ];
    const { task, read } = build(rows);

    await task.run();

    expect(read()).toEqual([3, 2, 1]);
  });

  it('sends an artist whose last read failed behind the ones waiting longer', async () => {
    const { task, read } = build([
      artist(1, null, 1, 1),
      artist(2, 40),
      artist(3, null),
    ]);

    await task.run();

    expect(read()).toEqual([3]);

    const next = build([artist(1, null, 1, 1), artist(2, 40)]);
    await next.task.run();

    expect(next.read()).toEqual([2]);
  });

  it('skips a held claim without counting it, taking the next due artist', async () => {
    const { task, registration, read } = build([
      artist(1, 90),
      artist(2, 60),
      artist(3, 40),
    ]);
    registration.claimDiscography.mockImplementation(
      async (id: number) => id !== 1,
    );

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 1 });

    expect(read()).toEqual([2]);
  });

  it.each(['throws', 'reports an incomplete sync'])(
    'still reads the second artist when the first %s, and fails with both counts',
    async (mode) => {
      const { task, registration, read } = build(due(31));
      if (mode === 'throws') {
        registration.syncDiscographyClaimed.mockRejectedValueOnce(
          new Error('catalog down'),
        );
      } else {
        registration.syncDiscographyClaimed.mockResolvedValueOnce(false);
      }

      await expect(task.run()).rejects.toThrow(
        'refresh_artists: 1 of 2 failed, 1 succeeded',
      );

      expect(read()).toEqual([1, 2]);
    },
  );

  it('never reads two artists at once', async () => {
    const { task, registration } = build(due(90));
    let running = 0;
    let peak = 0;
    registration.syncDiscographyClaimed.mockImplementation(async () => {
      peak = Math.max(peak, ++running);
      await Promise.resolve();
      running--;
      return true;
    });

    await task.run();

    expect(peak).toBe(1);
  });
});
