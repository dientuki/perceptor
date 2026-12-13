/**
 * This test exists because otherwise a wrong selection fails with no error anywhere: the run reads
 * SUCCESS while it downloads an album nobody ticked, a back-catalogue one, or more than the YouTube
 * pacing can take, in the name of a user who ticked later or not at all; or it skips the tracklist
 * re-read and files a pre-order's 3 tracks as the whole album. The fake applies the `where` and the
 * owner `where`/`orderBy` the task sends, so dropping any of them is visible.
 */
// Spec 155, REQ-6 REQ-7 REQ-8 REQ-9 REQ-10 NFR-4 AC-2 AC-3 AC-5 AC-10
import { AcquireMusicTask } from './acquire-music.task';

type Owner = {
  userId: string;
  autoAcquire: boolean;
  autoAcquireAt: Date | null;
};

type Album = {
  id: number;
  firstReleaseDate: string;
  status: string;
  createdAt: Date;
  users: Owner[];
};

const ticked = (userId: string, at = '2027-01-01'): Owner => ({
  userId,
  autoAcquire: true,
  autoAcquireAt: new Date(at),
});
const unticked = (userId: string): Owner => ({
  userId,
  autoAcquire: false,
  autoAcquireAt: null,
});

const album = (
  id: number,
  firstReleaseDate: string,
  over: Partial<Album> = {},
): Album => ({
  id,
  firstReleaseDate,
  status: 'MISSING',
  createdAt: new Date('2027-03-20T10:00:00Z'),
  users: [ticked('user-a')],
  ...over,
});

function build(albums: Album[]) {
  const prisma = {
    musicAlbum: {
      findMany: jest.fn(async ({ where, select }) =>
        albums
          .filter(
            (row) =>
              (!where.users ||
                row.users.some(
                  (o) => o.autoAcquire === where.users.some.autoAcquire,
                )) &&
              (!where.status || row.status === where.status) &&
              (!where.firstReleaseDate ||
                row.firstReleaseDate <= where.firstReleaseDate.lte),
          )
          .map((row) => {
            const owners = row.users.filter(
              (o) =>
                !select.users.where ||
                o.autoAcquire === select.users.where.autoAcquire,
            );
            if (select.users.orderBy) {
              const sign =
                select.users.orderBy[0].autoAcquireAt === 'desc' ? -1 : 1;
              owners.sort(
                (a, b) =>
                  sign * (Number(a.autoAcquireAt) - Number(b.autoAcquireAt)),
              );
            }
            return { ...row, users: owners };
          }),
      ),
    },
  };
  const acquisition = { acquireAlbum: jest.fn().mockResolvedValue({}) };
  const library = {
    rereadTracklist: jest.fn().mockResolvedValue({ trackCount: 11 }),
  };
  const task = new AcquireMusicTask(
    prisma as never,
    acquisition as never,
    library as never,
  );
  const acquired = () => acquisition.acquireAlbum.mock.calls.map(([id]) => id);
  return { task, acquisition, library, acquired };
}

describe('AcquireMusicTask', () => {
  beforeEach(() =>
    jest.useFakeTimers({ now: new Date('2027-03-20T09:00:00Z') }),
  );
  afterEach(() => jest.useRealTimers());

  it('never acquires an album nobody ticked', async () => {
    const { task, acquisition } = build([
      album(1, '2027-03-14'),
      album(2, '2027-03-14', { users: [unticked('user-a')] }),
    ]);

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 1 });

    expect(acquisition.acquireAlbum.mock.calls).toEqual([[1, 'user-a', true]]);
  });

  it('waits two days after the release and never takes a partial date or an old one', async () => {
    const { task, acquired } = build([
      album(1, '2027-03-19'),
      album(2, '2027-03-18'),
      album(3, '2027-03'),
      album(4, '2027'),
      album(5, '2027-02-17'),
    ]);

    await task.run();

    expect(acquired()).toEqual([2]);
  });

  it('acquires the 10 oldest of 12 due albums', async () => {
    const days = [12, 3, 11, 4, 10, 5, 9, 6, 8, 7, 2, 1];
    const { task, acquired } = build(
      days.map((day, i) =>
        album(i + 1, `2027-03-${String(day).padStart(2, '0')}`),
      ),
    );

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 10 });

    expect(acquired()).toEqual([12, 11, 2, 4, 6, 8, 10, 9, 7, 5]);
  });

  it('skips an album that is no longer MISSING', async () => {
    const { task, acquired } = build([
      album(1, '2027-03-14', { status: 'ERROR' }),
      album(2, '2027-03-14', { status: 'DOWNLOADING' }),
    ]);

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 0 });

    expect(acquired()).toEqual([]);
  });

  it('acquires in the name of the earliest ticker', async () => {
    const { task, acquisition } = build([
      album(1, '2027-03-14', {
        users: [
          unticked('never'),
          ticked('later', '2027-03-02'),
          ticked('first', '2027-03-01'),
        ],
      }),
    ]);

    await task.run();

    expect(acquisition.acquireAlbum).toHaveBeenCalledWith(1, 'first', true);
  });

  it('keeps going after a refused album and fails the run with both counts', async () => {
    const { task, acquisition, acquired } = build([
      album(1, '2027-03-12'),
      album(2, '2027-03-13'),
      album(3, '2027-03-14'),
    ]);
    acquisition.acquireAlbum.mockImplementation(async (id: number) => {
      if (id === 2) throw new Error('a torrent is active');
    });

    await expect(task.run()).rejects.toThrow(
      'acquire_music: 1 of 3 failed, 2 succeeded',
    );

    expect(acquired()).toEqual([1, 2, 3]);
  });

  it('re-reads the tracklist only of an album registered before its release day', async () => {
    const { task, library, acquired } = build([
      album(1, '2027-03-14', { createdAt: new Date('2027-03-13T23:00:00Z') }),
      album(2, '2027-03-14', { createdAt: new Date('2027-03-14T01:00:00Z') }),
    ]);

    await task.run();

    expect(library.rereadTracklist.mock.calls).toEqual([[1]]);
    expect(acquired()).toEqual([1, 2]);
  });

  it('does not acquire an album whose catalog lists no track', async () => {
    const { task, library, acquired } = build([
      album(1, '2027-03-14', { createdAt: new Date('2027-01-01') }),
    ]);
    library.rereadTracklist.mockResolvedValue({ trackCount: 0 });

    await expect(task.run()).rejects.toThrow(
      'acquire_music: 1 of 1 failed, 0 succeeded',
    );

    expect(acquired()).toEqual([]);
  });
});
