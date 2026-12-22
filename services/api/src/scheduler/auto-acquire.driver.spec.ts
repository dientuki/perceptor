jest.mock('@tus/server', () => ({ Server: class {} }));
jest.mock('@tus/file-store', () => ({ FileStore: class {} }));
jest.mock('./wait-for-indexer', () => ({ waitForIndexer: jest.fn() }));

import { Logger } from '@nestjs/common';

import { AutoAcquireJob } from '@/auto-acquire/auto-acquire-queue.service';
import { AutoAcquireDriver } from './auto-acquire.driver';
import { SchedulerService } from './scheduler.service';
import { waitForIndexer } from './wait-for-indexer';

// This suite defends against a search that silently never happens or breaks the nightly one: a
// disabled task or media type that searches anyway, an unreachable indexer that is searched or left
// hanging, a thrown search that reaches BullMQ unlogged, and a search recorded as a run of the
// scheduled task, which would make the boot catch-up believe the nightly sweep already happened.
// The real SchedulerService decides what is active, over a fake database.
describe('AutoAcquireDriver', () => {
  const wait = waitForIndexer as jest.Mock;

  let settings: Record<string, string>;
  let prisma: {
    scheduledTaskRun: { create: jest.Mock; update: jest.Mock };
  };
  let movies: { runForMovie: jest.Mock };
  let episodes: { runForShow: jest.Mock };
  let handle: (job: AutoAcquireJob) => Promise<void>;
  let log: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    wait.mockReset().mockResolvedValue(true);
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    settings = {
      schedule_acquire_movies_enabled: 'true',
      schedule_acquire_episodes_enabled: 'true',
    };
    prisma = { scheduledTaskRun: { create: jest.fn(), update: jest.fn() } };
    movies = {
      runForMovie: jest.fn().mockResolvedValue({ itemsProcessed: 1 }),
    };
    episodes = {
      runForShow: jest.fn().mockResolvedValue({ itemsProcessed: 3 }),
    };
    const scheduler = new SchedulerService(
      prisma as never,
      { getMap: jest.fn(async () => settings) } as never,
      {} as never,
      {} as never,
    );
    const queue = {
      setHandler: jest.fn((handler: typeof handle) => (handle = handler)),
    };
    new AutoAcquireDriver(
      queue as never,
      scheduler,
      {} as never,
      movies as never,
      episodes as never,
    ).onApplicationBootstrap();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    expect(prisma.scheduledTaskRun.create).not.toHaveBeenCalled();
    expect(prisma.scheduledTaskRun.update).not.toHaveBeenCalled();
  });

  it('searches the film and logs what was attached', async () => {
    await handle({ kind: 'movie', id: 36 });
    expect(movies.runForMovie).toHaveBeenCalledWith(36);
    expect(episodes.runForShow).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('Searched movie 36: 1 source(s) attached');
  });

  it('searches the series', async () => {
    await handle({ kind: 'show', id: 7 });
    expect(episodes.runForShow).toHaveBeenCalledWith(7);
    expect(movies.runForMovie).not.toHaveBeenCalled();
  });

  it.each([
    ['movie', 'schedule_acquire_movies_enabled', 'false'],
    ['show', 'schedule_acquire_episodes_enabled', 'false'],
    ['movie', 'movies_enabled', 'false'],
    ['show', 'shows_enabled', 'false'],
  ] as const)(
    'does nothing for a %s when %s is %s',
    async (kind, key, value) => {
      settings[key] = value;
      await handle({ kind, id: 1 });
      expect(wait).not.toHaveBeenCalled();
      expect(movies.runForMovie).not.toHaveBeenCalled();
      expect(episodes.runForShow).not.toHaveBeenCalled();
    },
  );

  it('does nothing when the task is disabled during the wait for the indexer', async () => {
    wait.mockImplementation(async () => {
      settings.schedule_acquire_movies_enabled = 'false';
      return true;
    });
    await handle({ kind: 'movie', id: 1 });
    expect(movies.runForMovie).not.toHaveBeenCalled();
  });

  it('drops the search when the indexer never answers', async () => {
    wait.mockResolvedValue(false);
    await handle({ kind: 'movie', id: 36 });
    expect(movies.runForMovie).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('movie 36'));
  });

  it('logs and swallows a search that throws', async () => {
    episodes.runForShow.mockRejectedValue(new Error('indexer down'));
    await expect(handle({ kind: 'show', id: 7 })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(
      'Search for show 7 failed: indexer down',
    );
  });
});
