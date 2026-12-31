const calls: string[] = [];
const addCalls: Array<{
  name: string;
  data: unknown;
  opts: Record<string, unknown> & { jobId: string };
}> = [];
const held = new Map<string, { remove: jest.Mock }>();

const holdJob = (id: string) => {
  held.set(id, {
    remove: jest.fn(() => {
      calls.push(`job.remove:${id}`);
      held.delete(id);
      return Promise.resolve();
    }),
  });
};

jest.mock('bullmq', () => ({
  ...jest.requireActual('bullmq'),
  Queue: jest.fn().mockImplementation(() => ({
    getJob: jest.fn((id: string) => {
      calls.push(`getJob:${id}`);
      return Promise.resolve(held.get(id));
    }),
    add: jest.fn(
      (
        name: string,
        data: unknown,
        opts: Record<string, unknown> & { jobId: string },
      ) => {
        calls.push(`add:${opts.jobId}`);
        addCalls.push({ name, data, opts });
        if (!held.has(opts.jobId)) holdJob(opts.jobId);
        return Promise.resolve({ id: opts.jobId });
      },
    ),
    addBulk: jest.fn(
      (
        jobs: Array<{
          name: string;
          data: unknown;
          opts: Record<string, unknown> & { jobId: string };
        }>,
      ) => {
        addCalls.push(...jobs);
        return Promise.resolve([]);
      },
    ),
    remove: jest.fn((id: string) => {
      calls.push(`remove:${id}`);
      held.delete(id);
      return Promise.resolve(1);
    }),
    close: jest.fn().mockResolvedValue(undefined),
  })),
}));

import { Job } from 'bullmq';
import { MusicConvertQueueService } from './music-convert-queue.service';
import { RedisService } from '@/redis/redis.service';

const fakeQueue = {
  toKey: (k: string) => k,
  qualifiedName: 'bull:music-convert',
  opts: {},
} as never;

const validate = (name: string, data: unknown, opts: { jobId: string }) => {
  const job = new Job(fakeQueue, name, data, opts) as unknown as {
    validateOptions(d: { data: string }): void;
  };
  job.validateOptions({ data: '{}' });
};

// A conversion job id is derived from the track download id, and every stop path (Discard, Delete
// and the correction, Spec 127, REQ-11) withdraws by recomputing that id. If enqueue and withdraw
// disagree on it, the withdraw removes nothing and the queued conversion still runs against a row
// that was just discarded, writing a file into a folder that was just cleaned, with no error
// anywhere. The boot pass and the orphan requeue (Spec 127, NFR-1 NFR-2) re-add an id BullMQ may
// still hold, which BullMQ treats as a silent no-op unless the old entry is removed first. The
// cancel message must reach the channel the worker subscribes to, or a running conversion is never
// interrupted. The filing job (Spec 128, REQ-2) shares the queue: if its name differs from the
// worker's `music-file` the worker never routes it and the track sits converted forever, and if its
// id collided with the conversion's, enqueueing one would silently remove the other. The torrent
// scan (Spec 131, REQ-7) rides the same queue with a source-keyed payload: a `trackDownloadId` in
// its place would make the worker ask for details of a source that does not exist, and a job id
// shared with a conversion of the same number would let one withdraw the other.
describe('MusicConvertQueueService', () => {
  const publish = jest.fn().mockResolvedValue(1);
  const service = () =>
    new MusicConvertQueueService({ publish } as unknown as RedisService);

  beforeEach(() => {
    calls.length = 0;
    addCalls.length = 0;
    held.clear();
    publish.mockClear();
  });

  it('adds the job under music-convert-<id> with the id-only payload and no BullMQ attempts', async () => {
    await expect(service().enqueue(42)).resolves.toBe(true);

    expect(addCalls).toHaveLength(1);
    const { name, data, opts } = addCalls[0];
    expect(name).toBe('music-convert');
    expect(data).toEqual({ trackDownloadId: 42 });
    expect(opts.jobId).toBe('music-convert-42');
    expect(opts).not.toHaveProperty('attempts');
    expect(() => validate(name, data, opts)).not.toThrow();
  });

  it('removes an existing music-convert-<id> job before adding it again', async () => {
    holdJob('music-convert-42');

    await service().enqueue(42);

    expect(calls).toEqual([
      'getJob:music-convert-42',
      'job.remove:music-convert-42',
      'add:music-convert-42',
    ]);
  });

  it('withdraws the job enqueue created for the same id', async () => {
    const queue = service();
    await queue.enqueue(42);
    expect(held.has('music-convert-42')).toBe(true);

    await expect(queue.withdraw(42)).resolves.toBe(true);

    expect(held.has('music-convert-42')).toBe(false);
    expect(calls).toContain('remove:music-convert-42');
  });

  it('publishes the cancel message on music-convert:cancel', async () => {
    await service().publishCancel(42);

    expect(publish).toHaveBeenCalledWith(
      'music-convert:cancel',
      JSON.stringify({ trackDownloadId: 42 }),
    );
  });

  it('adds the filing under music-file-<id> with the id-only payload', async () => {
    await expect(service().enqueueFiling(42)).resolves.toBe(true);

    expect(addCalls).toHaveLength(1);
    const { name, data, opts } = addCalls[0];
    expect(name).toBe('music-file');
    expect(data).toEqual({ trackDownloadId: 42 });
    expect(opts.jobId).toBe('music-file-42');
    expect(opts).not.toHaveProperty('attempts');
    expect(() => validate(name, data, opts)).not.toThrow();
  });

  it('keeps the conversion and the filing of one row apart', async () => {
    const queue = service();
    await queue.enqueue(42);
    await queue.enqueueFiling(42);
    expect(held.has('music-convert-42')).toBe(true);
    expect(held.has('music-file-42')).toBe(true);

    await expect(queue.withdrawFiling(42)).resolves.toBe(true);

    expect(held.has('music-file-42')).toBe(false);
    expect(held.has('music-convert-42')).toBe(true);
  });

  it('removes an existing music-file-<id> job before adding it again', async () => {
    holdJob('music-file-42');

    await service().enqueueFiling(42);

    expect(calls).toEqual([
      'getJob:music-file-42',
      'job.remove:music-file-42',
      'add:music-file-42',
    ]);
  });

  it('adds the torrent scan under music-torrent-scan-<id> with the source-keyed payload', async () => {
    await expect(service().enqueueScan(7)).resolves.toBe(true);

    expect(addCalls).toHaveLength(1);
    const { name, data, opts } = addCalls[0];
    expect(name).toBe('music-torrent-scan');
    expect(data).toEqual({ mediaSourceId: 7 });
    expect(opts.jobId).toBe('music-torrent-scan-7');
    expect(() => validate(name, data, opts)).not.toThrow();
  });

  it('withdraws the scan without touching a conversion of the same number', async () => {
    const queue = service();
    await queue.enqueue(7);
    await queue.enqueueScan(7);

    await expect(queue.withdrawScan(7)).resolves.toBe(true);

    expect(held.has('music-torrent-scan-7')).toBe(false);
    expect(held.has('music-convert-7')).toBe(true);
  });
  // Spec 182, NFR-4
  it('adds every cover check below the other jobs, at priority 10', async () => {
    await expect(service().enqueueCoverChecks([7, 8])).resolves.toBe(true);

    expect(addCalls.map(({ name, data }) => ({ name, data }))).toEqual([
      { name: 'music-cover-check', data: { checkItemId: 7 } },
      { name: 'music-cover-check', data: { checkItemId: 8 } },
    ]);
    for (const { name, data, opts } of addCalls) {
      expect(opts.priority).toBe(10);
      expect(() => validate(name, data, opts)).not.toThrow();
    }
  });
});
