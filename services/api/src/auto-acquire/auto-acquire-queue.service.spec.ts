const queue = {
  add: jest.fn().mockResolvedValue({}),
  remove: jest.fn().mockResolvedValue(1),
  close: jest.fn().mockResolvedValue(undefined),
};
const worker = {
  on: jest.fn(),
  close: jest.fn().mockResolvedValue(undefined),
};

jest.mock('bullmq', () => ({
  Queue: jest.fn(() => queue),
  Worker: jest.fn(() => worker),
}));

import { Worker } from 'bullmq';
import { AutoAcquireQueueService } from './auto-acquire-queue.service';

// This suite defends against the ways a five-minute search can be lost with no error anywhere:
// a job id that is not one per title (two searches, or a cancel that removes nothing), a finished
// job left in Redis so its id blocks every later search of that title, a consumer started before
// its handler exists so an overdue job is taken and dropped at boot, and a shutdown that waits for
// a search and lets it finish as done. BullMQ is faked: the unit run has no Redis.
describe('AutoAcquireQueueService', () => {
  let service: AutoAcquireQueueService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AutoAcquireQueueService();
  });

  it.each([
    ['movie', 36, 'movie-36'],
    ['show', 7, 'show-7'],
  ] as const)('schedules a %s once per title', async (kind, id, jobId) => {
    await service.schedule(kind, id);

    expect(queue.add).toHaveBeenCalledWith(
      'search',
      { kind, id },
      {
        jobId,
        delay: 5 * 60 * 1000,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  });

  it('cancels by the same id', async () => {
    await service.cancel('movie', 36);
    expect(queue.remove).toHaveBeenCalledWith('movie-36');
  });

  it('starts no consumer before the handler is set', async () => {
    await service.schedule('movie', 1);
    expect(Worker).not.toHaveBeenCalled();

    const handler = jest.fn().mockResolvedValue(undefined);
    service.setHandler(handler);

    expect(Worker).toHaveBeenCalledTimes(1);
    const [name, processor, options] = (Worker as unknown as jest.Mock).mock
      .calls[0];
    expect(name).toBe('auto-acquire');
    expect(options).toMatchObject({ concurrency: 1 });
    await processor({ data: { kind: 'movie', id: 1 } });
    expect(handler).toHaveBeenCalledWith({ kind: 'movie', id: 1 });
  });

  it('closes without waiting for a search in progress', async () => {
    service.setHandler(jest.fn());
    await service.onModuleDestroy();
    expect(worker.close).toHaveBeenCalledWith(true);
    expect(queue.close).toHaveBeenCalled();
  });
});
