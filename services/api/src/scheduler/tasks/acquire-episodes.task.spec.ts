jest.mock('@tus/server', () => ({ Server: class {} }));
jest.mock('@tus/file-store', () => ({ FileStore: class {} }));

import {
  AcquireEpisodesTask,
  buildEpisodeQuery,
  MAX_EPISODES_PER_RUN,
} from './acquire-episodes.task';

// This suite defends against the ways the daily episode sweep can go wrong with no error anywhere:
// a grace boundary off by one downloads an episode on its air day (or never), a lower date bound
// leaves an old series never completed, a search that is not recorded keeps never-found episodes at
// the front so the rest are never searched (and a failed search that is recorded sends a whole
// night's episodes to the back), an episode already in flight (its own
// source, or a season pack) gets a second source, one failing episode aborts the rest of the run,
// a run where every attempt failed is recorded as SUCCESS and hides an outage, and opted-out
// episodes fill the per-run cap ahead of a wanted one. Each case is
// written to fail when the rule it covers is removed.
describe('AcquireEpisodesTask', () => {
  const NOW = new Date('2026-09-26T15:30:00.000Z');

  let prisma: {
    episode: { findMany: jest.Mock; update: jest.Mock };
    userShow: { findFirst: jest.Mock };
  };
  let indexer: { searchRanked: jest.Mock };
  let rankingContext: { forShowOwners: jest.Mock };
  let episodes: { addTorrentToEpisode: jest.Mock };
  let task: AcquireEpisodesTask;

  const candidateRow = (infoHash = 'abc') => ({
    id: 'r',
    infoHash,
    title: 'Show S01E01 1080p',
    items: [{ downloadUrl: 'http://x/1' }, { downloadUrl: null }],
    candidate: true,
    candidateRank: 1,
  });

  const episode = (id: number, overrides: Record<string, unknown> = {}) => ({
    id,
    episodeNumber: id,
    releaseDate: new Date('2026-09-20T00:00:00.000Z'),
    lastAutoSearchAt: null,
    status: 'MISSING',
    mediaSources: [],
    processJobs: [],
    season: {
      seasonNumber: 1,
      mediaSources: [],
      show: { id: 7, title: 'Show: The Sequel!' },
    },
    ...overrides,
  });

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    prisma = {
      episode: {
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
      },
      userShow: {
        findFirst: jest.fn().mockResolvedValue({ userId: 'oldest' }),
      },
    };
    indexer = { searchRanked: jest.fn().mockResolvedValue([candidateRow()]) };
    rankingContext = {
      forShowOwners: jest.fn().mockResolvedValue({
        languageRequirement: null,
        preferredGroups: [],
        allowCinemaReleases: true,
      }),
    };
    episodes = { addTorrentToEpisode: jest.fn().mockResolvedValue({}) };
    task = new AcquireEpisodesTask(
      prisma as never,
      indexer as never,
      rankingContext as never,
      episodes as never,
    );
  });

  afterEach(() => jest.useRealTimers());

  it('builds the query the UI prefills', () => {
    expect(buildEpisodeQuery('Show: The  Sequel!', 1, 2)).toBe(
      'Show The Sequel S01E02',
    );
    expect(buildEpisodeQuery('X', 12, 103)).toBe('X S12E103');
  });

  it('selects episodes at least one full UTC day old, with no lower bound and no file', async () => {
    await task.run();
    const where = prisma.episode.findMany.mock.calls[0][0].where;
    expect(where.releaseDate).toEqual({
      not: null,
      lte: new Date('2026-09-25T00:00:00.000Z'),
    });
    expect(where.filePath).toBeNull();
    expect(where.mediaServerPresentAt).toBeNull();
    expect(where.season.seasonNumber).toEqual({ not: 0 });
    expect(where.season.show).toEqual({
      users: { some: { autoAcquire: true } },
    });
  });

  // Spec 109, REQ-15
  it('does not let opted-out episodes consume the per-run cap ahead of a wanted one', async () => {
    const optedOut = Array.from({ length: MAX_EPISODES_PER_RUN + 1 }, (_, i) =>
      episode(i + 1, {
        releaseDate: new Date(Date.UTC(2026, 8, 2 + (i % 20))),
        optedOut: true,
      }),
    );
    const wanted = episode(900, {
      releaseDate: new Date('2026-09-24T00:00:00.000Z'),
    });
    prisma.episode.findMany.mockImplementation(
      async (args: {
        where: {
          season: { show: { users: { some: { autoAcquire?: boolean } } } };
        };
      }) =>
        [...optedOut, wanted].filter(
          (row) =>
            !(row as { optedOut?: boolean }).optedOut ||
            args.where.season.show.users.some.autoAcquire === undefined,
        ),
    );

    await task.run();

    expect(episodes.addTorrentToEpisode.mock.calls.map((c) => c[0])).toEqual([
      900,
    ]);
  });

  it('looks the attaching owner up among opted-in owners only', async () => {
    prisma.episode.findMany.mockResolvedValue([episode(1)]);
    await task.run();
    expect(prisma.userShow.findFirst.mock.calls[0][0].where).toEqual({
      showId: 7,
      autoAcquire: true,
    });
    expect(episodes.addTorrentToEpisode.mock.calls[0][2]).toBe('oldest');
  });

  it('selects and attaches an episode that aired in 2018', async () => {
    const old = episode(1, {
      releaseDate: new Date('2018-03-01T00:00:00.000Z'),
    });
    prisma.episode.findMany.mockImplementation(
      async (args: { where: { releaseDate: { gte?: Date; lte: Date } } }) => {
        const { gte, lte } = args.where.releaseDate;
        return [old].filter(
          (row) =>
            (row.releaseDate as Date) <= lte &&
            (!gte || (row.releaseDate as Date) >= gte),
        );
      },
    );

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 1 });
  });

  // Spec 073, REQ-14
  it('searches a newly aired episode before an older backlog', async () => {
    const backlog = Array.from({ length: MAX_EPISODES_PER_RUN }, (_, i) =>
      episode(i + 1, { releaseDate: new Date('2018-03-01T00:00:00.000Z') }),
    );
    prisma.episode.findMany.mockResolvedValue([
      ...backlog,
      episode(900, { releaseDate: new Date('2026-09-25T00:00:00.000Z') }),
    ]);

    await task.run();

    expect(episodes.addTorrentToEpisode.mock.calls[0][0]).toBe(900);
  });

  it('records the search when it returned no candidate', async () => {
    prisma.episode.findMany.mockResolvedValue([episode(1)]);
    indexer.searchRanked.mockResolvedValue([]);
    await task.run();
    expect(prisma.episode.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { lastAutoSearchAt: NOW },
    });
  });

  it('does not record a search that threw', async () => {
    prisma.episode.findMany.mockResolvedValue([episode(1)]);
    indexer.searchRanked.mockRejectedValue(new Error('indexer down'));
    await expect(task.run()).rejects.toThrow();
    expect(prisma.episode.update).not.toHaveBeenCalled();
  });

  it('records the search when the attach throws', async () => {
    prisma.episode.findMany.mockResolvedValue([episode(1)]);
    episodes.addTorrentToEpisode.mockRejectedValue(new Error('refused'));
    await expect(task.run()).rejects.toThrow();
    expect(prisma.episode.update).toHaveBeenCalledTimes(1);
  });

  it('reaches the 21st episode on the second run when the first 20 are never found', async () => {
    const rows = Array.from({ length: MAX_EPISODES_PER_RUN + 1 }, (_, i) =>
      episode(i + 1, {
        releaseDate: new Date('2018-03-01T00:00:00.000Z'),
      }),
    );
    prisma.episode.findMany.mockImplementation(async () =>
      rows.map((row) => ({ ...row })),
    );
    prisma.episode.update.mockImplementation(
      async (args: {
        where: { id: number };
        data: { lastAutoSearchAt: Date };
      }) => {
        Object.assign(rows[args.where.id - 1], args.data);
      },
    );
    indexer.searchRanked.mockImplementation(async (query: string) =>
      query.endsWith('S01E21') ? [candidateRow()] : [],
    );

    await expect(task.run()).resolves.toEqual({ itemsProcessed: 0 });
    jest.setSystemTime(new Date('2026-09-27T15:30:00.000Z'));
    await expect(task.run()).resolves.toEqual({ itemsProcessed: 1 });

    expect(episodes.addTorrentToEpisode.mock.calls.map((c) => c[0])).toEqual([
      21,
    ]);
  });

  it('skips an episode that has its own live source', async () => {
    prisma.episode.findMany.mockResolvedValue([
      episode(1, { mediaSources: [{ status: 'DOWNLOADING' }] }),
    ]);
    const result = await task.run();
    expect(result.itemsProcessed).toBe(0);
    expect(indexer.searchRanked).not.toHaveBeenCalled();
  });

  it('skips an aired episode whose season has a pack in flight', async () => {
    prisma.episode.findMany.mockResolvedValue([
      episode(1, {
        season: {
          seasonNumber: 1,
          mediaSources: [{ status: 'DOWNLOADING' }],
          show: { id: 7, title: 'Show' },
        },
      }),
    ]);
    await task.run();
    expect(indexer.searchRanked).not.toHaveBeenCalled();
    expect(episodes.addTorrentToEpisode).not.toHaveBeenCalled();
  });

  it('attaches the rank-1 candidate as the oldest owner with force false', async () => {
    prisma.episode.findMany.mockResolvedValue([episode(1)]);
    indexer.searchRanked.mockResolvedValue([
      { ...candidateRow('second'), candidateRank: 2 },
      candidateRow('first'),
    ]);
    const result = await task.run();
    expect(result.itemsProcessed).toBe(1);
    expect(indexer.searchRanked).toHaveBeenCalledWith(
      'Show The Sequel S01E01',
      expect.anything(),
    );
    expect(episodes.addTorrentToEpisode).toHaveBeenCalledWith(
      1,
      {
        infoHash: 'first',
        urls: ['http://x/1'],
        releaseTitle: 'Show S01E01 1080p',
        force: false,
      },
      'oldest',
    );
  });

  it('leaves an episode alone when no candidate exists and does not fail the run', async () => {
    prisma.episode.findMany.mockResolvedValue([episode(1)]);
    indexer.searchRanked.mockResolvedValue([
      { ...candidateRow(), candidate: false, candidateRank: null },
    ]);
    const result = await task.run();
    expect(result.itemsProcessed).toBe(0);
    expect(episodes.addTorrentToEpisode).not.toHaveBeenCalled();
  });

  it('caps the run at 20 episodes', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => episode(i + 1));
    prisma.episode.findMany.mockResolvedValue(rows);
    const result = await task.run();
    expect(result.itemsProcessed).toBe(MAX_EPISODES_PER_RUN);
    expect(episodes.addTorrentToEpisode.mock.calls.map((c) => c[0])).toEqual(
      rows.slice(0, MAX_EPISODES_PER_RUN).map((r) => r.id),
    );
  });

  it('resolves the ranking context once per series', async () => {
    prisma.episode.findMany.mockResolvedValue([
      episode(1),
      episode(2),
      episode(3),
    ]);
    await task.run();
    expect(rankingContext.forShowOwners).toHaveBeenCalledTimes(1);
  });

  it('keeps going after one episode fails and counts only what attached', async () => {
    prisma.episode.findMany.mockResolvedValue([episode(1), episode(2)]);
    episodes.addTorrentToEpisode.mockRejectedValueOnce(
      new Error('qbittorrent refused'),
    );
    const result = await task.run();
    expect(result.itemsProcessed).toBe(1);
    expect(episodes.addTorrentToEpisode).toHaveBeenCalledTimes(2);
  });

  it('throws when every attempted episode failed', async () => {
    prisma.episode.findMany.mockResolvedValue([episode(1), episode(2)]);
    indexer.searchRanked.mockRejectedValue(new Error('indexer down'));
    await expect(task.run()).rejects.toThrow(/all 2 attempted/);
  });

  it('succeeds with zero when nothing was eligible', async () => {
    await expect(task.run()).resolves.toEqual({ itemsProcessed: 0 });
  });

  // Spec 176, REQ-5
  it('narrows the single-series run to that series and keeps the grace and the limit', async () => {
    prisma.episode.findMany.mockResolvedValue(
      Array.from({ length: 30 }, (_, i) => episode(i + 1)),
    );

    await expect(task.runForShow(7)).resolves.toEqual({
      itemsProcessed: MAX_EPISODES_PER_RUN,
    });

    const where = prisma.episode.findMany.mock.calls[0][0].where;
    expect(where.season.show).toEqual({
      id: 7,
      users: { some: { autoAcquire: true } },
    });
    expect(where.releaseDate.lte).toEqual(new Date('2026-09-25T00:00:00.000Z'));
    expect(episodes.addTorrentToEpisode).toHaveBeenCalledTimes(
      MAX_EPISODES_PER_RUN,
    );
  });

  // Spec 176, NFR-2
  it('runs a single-series search only after the sweep in progress, even one that fails', async () => {
    let fail!: () => void;
    prisma.episode.findMany.mockImplementationOnce(
      () =>
        new Promise((_, reject) => (fail = () => reject(new Error('db down')))),
    );

    const sweep = task.run();
    const single = task.runForShow(7);
    const swept = expect(sweep).rejects.toThrow('db down');
    await jest.advanceTimersByTimeAsync(0);
    expect(prisma.episode.findMany).toHaveBeenCalledTimes(1);

    fail();
    await swept;
    await expect(single).resolves.toEqual({ itemsProcessed: 0 });
    expect(prisma.episode.findMany).toHaveBeenCalledTimes(2);
  });
});
