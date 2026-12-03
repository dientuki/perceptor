const calls: string[] = [];
const addCalls: Array<{
  name: string;
  data: unknown;
  opts: Record<string, unknown> & { jobId: string };
}> = [];
let existingJob: { remove: jest.Mock } | undefined;

jest.mock('bullmq', () => ({
  ...jest.requireActual('bullmq'),
  Queue: jest.fn().mockImplementation(() => ({
    getJob: jest.fn((id: string) => {
      calls.push(`getJob:${id}`);
      return Promise.resolve(existingJob);
    }),
    add: jest.fn(
      (name: string, data: unknown, opts: Record<string, unknown> & { jobId: string }) => {
        calls.push(`add:${opts.jobId}`);
        addCalls.push({ name, data, opts });
        return Promise.resolve({ id: opts.jobId });
      },
    ),
    close: jest.fn().mockResolvedValue(undefined),
  })),
}));

import { Job } from 'bullmq';
import { MusicQueueService } from './music-queue.service';
import { RedisService } from '@/redis/redis.service';

const fakeQueue = {
  toKey: (k: string) => k,
  qualifiedName: 'bull:music',
  opts: {},
} as never;

const validate = (name: string, data: unknown, opts: { jobId: string }) => {
  const job = new Job(fakeQueue, name, data, opts) as unknown as {
    validateOptions(d: { data: string }): void;
  };
  job.validateOptions({ data: '{}' });
};

// A music job id is derived from the track download id, so a Retry or the boot requeue (Spec 126,
// NFR-3) re-adds an id BullMQ may still hold. BullMQ treats `add` with a known jobId as a silent
// no-op: without removing the old entry first, the track sits QUEUED forever and no log says why.
// A BullMQ `attempts` budget would also re-run a failed YouTube download behind the user's back,
// which is exactly what the YouTube block hold exists to stop (Spec 126, REQ-13); retries are a
// user's Retry or the boot requeue, never BullMQ's. The id is checked with BullMQ's own
// validator, since a rejected id is swallowed by the producer too.
describe('MusicQueueService.enqueue', () => {
  const service = () => new MusicQueueService({} as RedisService);

  beforeEach(() => {
    calls.length = 0;
    addCalls.length = 0;
    existingJob = undefined;
  });

  it('removes an existing music-track-<id> job before adding it again', async () => {
    existingJob = {
      remove: jest.fn(() => {
        calls.push('remove');
        return Promise.resolve();
      }),
    };

    await service().enqueue(42);

    expect(calls).toEqual(['getJob:music-track-42', 'remove', 'add:music-track-42']);
  });

  it('adds the job with the id-only payload and no BullMQ attempts', async () => {
    await expect(service().enqueue(42)).resolves.toBe(true);

    expect(addCalls).toHaveLength(1);
    const { name, data, opts } = addCalls[0];
    expect(name).toBe('music-track');
    expect(data).toEqual({ trackDownloadId: 42 });
    expect(opts.jobId).toBe('music-track-42');
    expect(opts).not.toHaveProperty('attempts');
    expect(opts).not.toHaveProperty('backoff');
    expect(() => validate(name, data, opts)).not.toThrow();
  });
});
