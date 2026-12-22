jest.mock('@tus/server', () => ({ Server: class {} }));
jest.mock('@tus/file-store', () => ({ FileStore: class {} }));

import { ModuleRef } from '@nestjs/core';
import { SchedulerRegistry } from '@nestjs/schedule';
import { ScheduledTaskOutcome } from '@prisma/client';

import { PrismaService } from '@/prisma/prisma.service';
import { SettingsService } from '@/settings/settings.service';
import { IndexerService } from '@/indexer/indexer.service';
import { AcquireEpisodesTask } from './tasks/acquire-episodes.task';
import { AcquireMoviesTask } from './tasks/acquire-movies.task';
import { SchedulerCatchUpService } from './scheduler-catch-up.service';
import { SchedulerService } from './scheduler.service';

// This suite defends against searches that silently never happen on a machine that is off
// overnight, or that repeat on every restart and hammer the indexers. Neither raises an error
// anywhere, so the real SchedulerService runs over an in-memory run table and the assertions are
// on which handlers ran and which rows were written.
interface Run {
  id: number;
  taskId: string;
  startedAt: Date;
  finishedAt: Date | null;
  outcome: ScheduledTaskOutcome;
}

interface Where {
  taskId?: string;
  outcome?: ScheduledTaskOutcome;
}

describe('SchedulerCatchUpService', () => {
  const at = (day: number, hour: number, minute = 0) =>
    new Date(2026, 11, day, hour, minute);
  const NOW = at(22, 8);

  let runs: Run[];
  let settings: Record<string, string>;
  let order: string[];
  let movies: { run: jest.Mock };
  let episodes: { run: jest.Mock };
  let other: { run: jest.Mock };
  let status: jest.Mock;
  let scheduler: SchedulerService;
  let catchUp: SchedulerCatchUpService;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    runs = [];
    order = [];
    settings = {
      schedule_acquire_movies_enabled: 'true',
      schedule_acquire_movies_cron: '0 23 * * *',
      schedule_acquire_episodes_enabled: 'true',
      schedule_acquire_episodes_cron: '30 23 * * *',
    };

    const handler = (name: string) => ({
      run: jest.fn(() => {
        order.push(name);
        return Promise.resolve({ itemsProcessed: 0 });
      }),
    });
    movies = handler('movies');
    episodes = handler('episodes');
    other = handler('other');
    status = jest
      .fn()
      .mockResolvedValue({ configuredIndexers: 1, reachable: true });

    const matching = (where: Where) =>
      runs
        .filter(
          (run) =>
            (!where.taskId || run.taskId === where.taskId) &&
            (!where.outcome || run.outcome === where.outcome),
        )
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    const prisma = {
      scheduledTaskRun: {
        findFirst: ({ where }: { where: Where }) =>
          Promise.resolve(matching(where)[0] ?? null),
        findMany: () => Promise.resolve([]),
        create: ({ data }: { data: Partial<Run> }) => {
          const run = {
            id: runs.length + 1,
            startedAt: new Date(),
            finishedAt: null,
            ...data,
          } as Run;
          runs.push(run);
          return Promise.resolve(run);
        },
        update: ({ where, data }: { where: { id: number }; data: Run }) =>
          Promise.resolve(
            Object.assign(
              runs.find((run) => run.id === where.id)!,
              data,
            ),
          ),
      },
    } as unknown as PrismaService;
    const settingsService = {
      getMap: () => Promise.resolve({ ...settings }),
    } as unknown as SettingsService;
    const moduleRef = {
      get: (type: unknown) => {
        if (type === AcquireMoviesTask) return movies;
        if (type === AcquireEpisodesTask) return episodes;
        return other;
      },
    } as unknown as ModuleRef;

    scheduler = new SchedulerService(
      prisma,
      settingsService,
      {} as SchedulerRegistry,
      moduleRef,
    );
    catchUp = new SchedulerCatchUpService(prisma, settingsService, scheduler, {
      status,
    } as unknown as IndexerService);
  });

  afterEach(() => {
    catchUp.onModuleDestroy();
    jest.useRealTimers();
  });

  function ran(
    taskId: string,
    startedAt: Date,
    outcome: ScheduledTaskOutcome = ScheduledTaskOutcome.SUCCESS,
  ) {
    runs.push({
      id: runs.length + 1,
      taskId,
      startedAt,
      finishedAt: startedAt,
      outcome,
    });
  }

  async function boot(ms = 0) {
    catchUp.onApplicationBootstrap();
    await jest.advanceTimersByTimeAsync(ms);
  }

  it.each([
    ['one missed night', 20],
    ['three missed nights', 18],
  ])('runs each task once after %s, films first', async (_name, day) => {
    ran('acquire_movies', at(day, 23));
    ran('acquire_episodes', at(day, 23, 30));

    await boot();

    expect(order).toEqual(['movies', 'episodes']);
  });

  it('runs nothing and never calls the indexer when nothing was missed', async () => {
    ran('acquire_movies', at(21, 23));
    ran('acquire_episodes', at(21, 23, 30));

    await boot();

    expect(order).toEqual([]);
    expect(status).not.toHaveBeenCalled();
    expect(runs).toHaveLength(2);
  });

  it('does not let a later FAILED run hide a missed occurrence', async () => {
    delete settings.schedule_acquire_episodes_enabled;
    ran('acquire_movies', at(20, 23));
    ran('acquire_movies', at(21, 23), ScheduledTaskOutcome.FAILED);

    await boot();

    expect(order).toEqual(['movies']);
  });

  it('treats a task that never ran as missed', async () => {
    await boot();

    expect(order).toEqual(['movies', 'episodes']);
  });

  it('never runs a disabled task, a disabled media type or another task', async () => {
    settings.schedule_acquire_episodes_enabled = 'false';
    settings.movies_enabled = 'false';
    settings.schedule_refresh_movies_enabled = 'true';
    settings.schedule_refresh_movies_cron = '0 4 * * *';

    await boot();

    expect(order).toEqual([]);
    expect(status).not.toHaveBeenCalled();
    expect(runs).toEqual([]);
  });

  it('treats an invalid cron expression as not missed', async () => {
    settings.schedule_acquire_movies_cron = 'nightly';
    settings.schedule_acquire_episodes_cron = 'nightly';

    await boot();

    expect(order).toEqual([]);
  });

  it('does not repeat a tick that completed during the wait', async () => {
    status.mockResolvedValueOnce({ configuredIndexers: 0, reachable: false });
    await boot();

    await scheduler.runTask('acquire_movies', 'cron');
    await jest.advanceTimersByTimeAsync(60_000);

    expect(movies.run).toHaveBeenCalledTimes(1);
    expect(episodes.run).toHaveBeenCalledTimes(1);
  });

  it('does not repeat or record a SKIPPED run for a tick still running', async () => {
    status.mockResolvedValueOnce({ configuredIndexers: 0, reachable: false });
    movies.run.mockReturnValue(new Promise(() => {}));
    await boot();

    void scheduler.runTask('acquire_movies', 'cron');
    await jest.advanceTimersByTimeAsync(60_000);

    expect(movies.run).toHaveBeenCalledTimes(1);
    expect(runs.map((run) => run.outcome)).not.toContain(
      ScheduledTaskOutcome.SKIPPED,
    );
  });

  it('starts episodes only after films finish', async () => {
    let finish!: () => void;
    movies.run.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve({ itemsProcessed: 0 });
      }),
    );

    await boot();
    expect(episodes.run).not.toHaveBeenCalled();

    finish();
    await jest.advanceTimersByTimeAsync(0);
    expect(episodes.run).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'never answers',
      () => Promise.resolve({ configuredIndexers: 0, reachable: false }),
    ],
    ['hangs', () => new Promise(() => {})],
  ])(
    'runs and records nothing when the indexer %s',
    async (_name, answer: () => Promise<unknown>) => {
      status.mockImplementation(answer);

      await boot(15 * 60_000);

      expect(order).toEqual([]);
      expect(runs).toEqual([]);
      expect(jest.getTimerCount()).toBe(0);
    },
  );

  it('returns from the boot hook before the wait ends', () => {
    status.mockReturnValue(new Promise(() => {}));

    expect(catchUp.onApplicationBootstrap()).toBeUndefined();
    expect(order).toEqual([]);
  });
});
