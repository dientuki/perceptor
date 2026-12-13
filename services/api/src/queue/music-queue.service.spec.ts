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
      (
        name: string,
        data: unknown,
        opts: Record<string, unknown> & { jobId: string },
      ) => {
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
import { MusicYoutubeHoldService } from './music-youtube-hold.service';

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
// validator, since a rejected id is swallowed by the producer too. The enqueue gate of the YouTube
// block wait (Spec 149, REQ-5) fails as silently in both directions: a job added during a wait goes
// to YouTube while the queue is meant to be held, and a gate that stays shut after the wait, or
// shuts because Redis could not be read, leaves a track QUEUED with no job and no log.
describe('MusicQueueService.enqueue', () => {
  let stored: string | null;
  let readError: Error | null;
  const redis = {
    get: () =>
      readError ? Promise.reject(readError) : Promise.resolve(stored),
  } as unknown as RedisService;
  const service = () =>
    new MusicQueueService(redis, new MusicYoutubeHoldService(redis));

  beforeEach(() => {
    calls.length = 0;
    addCalls.length = 0;
    existingJob = undefined;
    stored = null;
    readError = null;
  });

  afterEach(() => jest.useRealTimers());

  it('removes an existing music-track-<id> job before adding it again', async () => {
    existingJob = {
      remove: jest.fn(() => {
        calls.push('remove');
        return Promise.resolve();
      }),
    };

    await service().enqueue(42);

    expect(calls).toEqual([
      'getJob:music-track-42',
      'remove',
      'add:music-track-42',
    ]);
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

  it('adds no job while a block wait is active, and adds one once it has passed', async () => {
    jest.useFakeTimers({ now: 1_000_000 });
    stored = JSON.stringify({ until: 1_060_000, count: 1 });
    const queue = service();

    await expect(queue.enqueue(42)).resolves.toBe(true);
    expect(calls).toEqual([]);

    jest.setSystemTime(1_060_000);
    await queue.enqueue(42);
    expect(calls).toEqual(['getJob:music-track-42', 'add:music-track-42']);
  });

  it('enqueues normally when the wait cannot be read from Redis', async () => {
    readError = new Error('redis is down');

    await expect(service().enqueue(42)).resolves.toBe(true);

    expect(addCalls).toHaveLength(1);
  });

  it('says whether a job is already held for a track download', async () => {
    await expect(service().hasJob(42)).resolves.toBe(false);

    existingJob = { remove: jest.fn() };
    await expect(service().hasJob(42)).resolves.toBe(true);
  });
});

// A playlist read is queued ahead of the track downloads (Spec 161, REQ-4) so a user does not wait
// behind a whole album, and it must honour the same YouTube block wait as a download: a read added
// during the wait goes to YouTube while the queue is meant to be held. Dropping `lifo` fails with no
// error anywhere, only a read that sits behind ten tracks.
describe('MusicQueueService.enqueueRead', () => {
  let stored: string | null;
  const redis = {
    get: () => Promise.resolve(stored),
  } as unknown as RedisService;
  const service = () =>
    new MusicQueueService(redis, new MusicYoutubeHoldService(redis));

  beforeEach(() => {
    calls.length = 0;
    addCalls.length = 0;
    existingJob = undefined;
    stored = null;
  });

  afterEach(() => jest.useRealTimers());

  it('adds a LIFO music-youtube-playlist-<id> job with the id-only payload', async () => {
    await expect(service().enqueueRead(7)).resolves.toBe(true);

    expect(addCalls).toHaveLength(1);
    const { name, data, opts } = addCalls[0];
    expect(name).toBe('music-youtube-playlist');
    expect(data).toEqual({ youtubePlaylistReadId: 7 });
    expect(opts.jobId).toBe('music-youtube-playlist-7');
    expect(opts.lifo).toBe(true);
    expect(opts).not.toHaveProperty('attempts');
    expect(() => validate(name, data, opts)).not.toThrow();
  });

  it('adds no job while a block wait is active, and adds one once it has passed', async () => {
    jest.useFakeTimers({ now: 1_000_000 });
    stored = JSON.stringify({ until: 1_060_000, count: 1 });
    const queue = service();

    await expect(queue.enqueueRead(7)).resolves.toBe(true);
    expect(calls).toEqual([]);

    jest.setSystemTime(1_060_000);
    await queue.enqueueRead(7);
    expect(calls).toEqual([
      'getJob:music-youtube-playlist-7',
      'add:music-youtube-playlist-7',
    ]);
  });
});

// A disc video download is one yt-dlp run feeding a whole disc (Spec 162, REQ-8). It must honour the
// YouTube block wait like a track download, or a job added during the wait goes to YouTube while the
// queue is held; and its jobId must be re-addable, or a Retry after a failure is a silent no-op and
// the disc's tracks sit QUEUED forever. A cancel carrying both ids or neither would be ignored by
// `music` (Spec 162, NFR-4), so the producer must send exactly one.
describe('MusicQueueService.enqueueDiscVideo', () => {
  let stored: string | null;
  const published: Array<[string, string]> = [];
  const redis = {
    get: () => Promise.resolve(stored),
    publish: (channel: string, message: string) => {
      published.push([channel, message]);
      return Promise.resolve(1);
    },
  } as unknown as RedisService;
  const service = () =>
    new MusicQueueService(redis, new MusicYoutubeHoldService(redis));

  beforeEach(() => {
    calls.length = 0;
    addCalls.length = 0;
    published.length = 0;
    existingJob = undefined;
    stored = null;
  });

  afterEach(() => jest.useRealTimers());

  it('adds a music-disc-video-<id> job with the id-only payload and no attempts', async () => {
    await expect(service().enqueueDiscVideo(9)).resolves.toBe(true);

    expect(addCalls).toHaveLength(1);
    const { name, data, opts } = addCalls[0];
    expect(name).toBe('music-disc-video');
    expect(data).toEqual({ discVideoDownloadId: 9 });
    expect(opts.jobId).toBe('music-disc-video-9');
    expect(opts).not.toHaveProperty('attempts');
    expect(() => validate(name, data, opts)).not.toThrow();
  });

  it('removes an existing job before adding it again', async () => {
    existingJob = {
      remove: jest.fn(() => {
        calls.push('remove');
        return Promise.resolve();
      }),
    };

    await service().enqueueDiscVideo(9);

    expect(calls).toEqual([
      'getJob:music-disc-video-9',
      'remove',
      'add:music-disc-video-9',
    ]);
  });

  it('adds no job while a block wait is active, and adds one once it has passed', async () => {
    jest.useFakeTimers({ now: 1_000_000 });
    stored = JSON.stringify({ until: 1_060_000, count: 1 });
    const queue = service();

    await expect(queue.enqueueDiscVideo(9)).resolves.toBe(true);
    expect(calls).toEqual([]);

    jest.setSystemTime(1_060_000);
    await queue.enqueueDiscVideo(9);
    expect(calls).toEqual([
      'getJob:music-disc-video-9',
      'add:music-disc-video-9',
    ]);
  });

  it('publishes a cancel with exactly one id', async () => {
    await service().publishCancel(5);
    await service().publishCancel({ discVideoDownloadId: 9 });

    expect(published.map(([, m]) => JSON.parse(m))).toEqual([
      { trackDownloadId: 5 },
      { discVideoDownloadId: 9 },
    ]);
  });
});
