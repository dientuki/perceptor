import { PrismaService } from '@/prisma/prisma.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicHoldReleaseService } from '@/music-acquisition/music-hold-release.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from '@/music-acquisition/testing/music-harness';
import {
  YoutubePlaylistReadService,
  YoutubeReadHandler,
} from './youtube-playlist-read.service';
import { YoutubePlaylistReadInput } from './entities/youtube-playlist-read.entity';

// A read created while the YouTube queue is held gets no BullMQ job (the hold gate), so if nothing
// re-enqueues it the import reads "reading" for ever with no error anywhere. A report that arrives
// after the user cancelled must be answered download_gone or music keeps writing for a row nobody
// owns; a repeated report must not apply twice; and a blocked report must hold the queue yet keep
// the read alive, or the playlist is lost to a transient bot check.
describe('YoutubePlaylistReadService', () => {
  let h: MusicHarness;
  let reads: YoutubePlaylistReadService;
  let sweeper: MusicHoldReleaseService;
  let jobs: Set<number>;
  let clock: Date;
  const apply = jest.fn().mockResolvedValue(undefined);

  const report: YoutubePlaylistReadInput = {
    youtubePlaylistId: 'PL1',
    title: 'Mix',
    entries: [],
    truncated: false,
  };

  beforeEach(async () => {
    h = await createMusicHarness();
    jobs = new Set();
    clock = new Date();
    h.queue.enqueueRead.mockImplementation(async (id: number) => {
      if (await h.hold.active(clock)) return true;
      jobs.add(id);
      return true;
    });
    h.queue.hasReadJob.mockImplementation(async (id: number) => jobs.has(id));
    h.queue.withdrawRead.mockImplementation(async (id: number) => {
      jobs.delete(id);
      return true;
    });
    reads = new YoutubePlaylistReadService(
      h.prisma as unknown as PrismaService,
      h.queue as unknown as MusicQueueService,
      h.reports,
    );
    sweeper = new MusicHoldReleaseService(
      h.prisma as unknown as PrismaService,
      h.queue as unknown as MusicQueueService,
      h.hold,
    );
    apply.mockClear();
    reads.registerHandler('PLAYLIST', { apply } as YoutubeReadHandler);
  });

  afterEach(() => h.cleanup());

  it('enqueues a read created during a hold once the release sweep runs', async () => {
    const now = new Date();
    await h.hold.record(now);
    const read = await reads.create(OWNER, 'PL1', 'PLAYLIST');
    expect(jobs.has(read.id)).toBe(false);

    clock = new Date(now.getTime() + 60_000);
    await sweeper.sweep(clock);

    expect(jobs.has(read.id)).toBe(true);
  });

  it('answers download_gone to a report after the read was cancelled', async () => {
    const read = await reads.create(OWNER, 'PL1', 'PLAYLIST');
    await reads.cancel(read.id);

    expect(await rejectionKey(reads.report(read.id, report))).toBe(
      'error.music.download_gone',
    );
    expect(
      await rejectionKey(reads.reportFailed(read.id, 'error.music.playlist_unavailable')),
    ).toBe('error.music.download_gone');
    expect(await rejectionKey(reads.details(read.id))).toBe(
      'error.music.download_gone',
    );
  });

  it('applies a repeated report once', async () => {
    apply.mockImplementation(async (row: { id: number }) => {
      await reads.complete(row.id);
    });
    const read = await reads.create(OWNER, 'PL1', 'PLAYLIST');

    expect(await reads.report(read.id, report)).toBe(true);
    expect(await reads.report(read.id, report)).toBe(true);

    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('holds the queue on a blocked report and keeps the read READING', async () => {
    const read = await reads.create(OWNER, 'PL1', 'PLAYLIST');

    await reads.reportFailed(read.id, 'error.music.youtube_blocked');

    expect(await h.hold.active(new Date())).toBe(true);
    expect(h.release.arm).toHaveBeenCalled();
    expect(h.prisma.rows('youtubePlaylistRead', { id: read.id })[0].state).toBe(
      'READING',
    );
  });

  it('stores an unknown failure key as playlist_unavailable', async () => {
    const read = await reads.create(OWNER, 'PL1', 'PLAYLIST');

    await reads.reportFailed(read.id, 'error.music.something_else');

    const row = h.prisma.rows('youtubePlaylistRead', { id: read.id })[0];
    expect([row.state, row.errorKey]).toEqual([
      'FAILED',
      'error.music.playlist_unavailable',
    ]);
  });

  it('fails a read whose kind has no handler yet', async () => {
    const read = await reads.create(OWNER, 'OLAK5uy_x', 'ALBUM');

    await reads.report(read.id, report);

    expect(h.prisma.rows('youtubePlaylistRead', { id: read.id })[0].state).toBe(
      'FAILED',
    );
  });
});
