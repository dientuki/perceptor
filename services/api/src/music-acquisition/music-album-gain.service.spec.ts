import { ERROR_KEYS } from '@/i18n/error-keys';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import type { MusicFilingService } from './music-filing.service';
import { MusicAlbumGainService } from './music-album-gain.service';
import { MusicRetagService } from './music-retag.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';

// This suite exists because an album gain runs with no user watching and its failures raise nothing
// (Spec 178, REQ-6 REQ-10 REQ-13 NFR-4 NFR-5 NFR-6): a run started on a busy or no longer complete
// album writes a wrong value into every file; a lost `silent` flag writes a gain into a silent
// track; a second report counted twice scans the media server again; a failed run retried by the
// sweep rewrites the library every minute; a failure with files written and no notification leaves
// players on stale tags; and an orphan requeued for ever blocks the album's every operation.
describe('MusicAlbumGainService', () => {
  let h: MusicHarness;
  let gains: MusicAlbumGainService;
  let retags: MusicRetagService;
  let filing: { notifyAlbum: jest.Mock };

  beforeEach(async () => {
    h = await createMusicHarness();
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        status: 'COMPLETED',
        filePath: `Music/A/0${index + 1}.opus`,
        loudness: 'WRITTEN',
      }),
    );
    h.album.gainOwedAt = new Date();
    h.prisma.seed('musicDevice', { userId: OWNER });
    filing = { notifyAlbum: jest.fn().mockResolvedValue(undefined) };
    const roots = new MediaRootsService([
      {
        id: 'library',
        label: 'Biblioteca',
        hostPath: '/host/library',
        containerPath: h.libraryRoot,
      },
    ]);
    const unused = {} as never;
    retags = new MusicRetagService(
      h.prisma as unknown as PrismaService,
      unused,
      unused,
      unused,
      unused,
      unused,
      h.acquisition,
      unused,
      unused,
    );
    gains = new MusicAlbumGainService(
      h.prisma as unknown as PrismaService,
      roots,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.acquisition,
      retags,
      filing as unknown as MusicFilingService,
    );
  });

  afterEach(() => h.cleanup());

  const runs = () => h.prisma.rows('musicAlbumGain');
  const device = () => h.prisma.rows('musicDevice')[0];
  const started = async () => {
    await gains.sweep();
    const [run] = runs();
    await gains.started(run.id);
    return run;
  };

  describe('sweep', () => {
    it('starts one run for an owed album, clearing the mark', async () => {
      await gains.sweep();
      await gains.sweep();

      expect(runs()).toHaveLength(1);
      expect(runs()[0]).toMatchObject({
        albumId: h.album.id,
        status: 'QUEUED',
      });
      expect(h.album.gainOwedAt).toBeNull();
      expect(h.convertQueue.enqueueAlbumGain).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueueAlbumGain).toHaveBeenCalledWith(
        runs()[0].id,
      );
    });

    it.each([
      [
        'a track is downloading',
        () => {
          h.tracks[0].status = 'DOWNLOADING';
        },
      ],
      [
        'a retag is open',
        () => {
          h.prisma.seed('musicAlbumRetag', { albumId: h.album.id });
        },
      ],
      [
        'a clean is open',
        () => {
          h.prisma.seed('musicAlbumClean', { albumId: h.album.id });
        },
      ],
    ])('waits, keeping the mark, while %s', async (_label, busy) => {
      busy();

      await gains.sweep();

      expect(runs()).toHaveLength(0);
      expect(h.album.gainOwedAt).toBeInstanceOf(Date);
    });

    it('drops the mark of an album that stopped being complete', async () => {
      Object.assign(h.tracks[2], {
        status: 'MISSING',
        filePath: null,
        loudness: null,
      });

      await gains.sweep();

      expect(runs()).toHaveLength(0);
      expect(h.album.gainOwedAt).toBeNull();
    });
  });

  describe('claim', () => {
    it('lists every track by disc and position, flagging the silent one', async () => {
      Object.assign(h.tracks[0], { discNumber: 2, position: 1 });
      h.tracks[2].loudness = 'SILENT';
      await gains.sweep();

      expect(await gains.claim(runs()[0].id)).toEqual({
        id: runs()[0].id,
        outputRoot: h.libraryRoot,
        files: [
          {
            trackId: h.tracks[1].id,
            relativePath: 'Music/A/02.opus',
            silent: false,
          },
          {
            trackId: h.tracks[2].id,
            relativePath: 'Music/A/03.opus',
            silent: true,
          },
          {
            trackId: h.tracks[0].id,
            relativePath: 'Music/A/01.opus',
            silent: false,
          },
        ],
      });
    });

    it('fails the run instead of handing out a partial album', async () => {
      await gains.sweep();
      h.tracks[1].filePath = null;

      expect(await rejectionKey(gains.claim(runs()[0].id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(runs()[0]).toMatchObject({
        status: 'COMPLETED',
        outcome: 'FAILED',
        reasonKey: ERROR_KEYS.MUSIC_RETAG_UNWRITABLE,
      });
    });

    it('answers download_gone for a finished or deleted run', async () => {
      const run = await started();
      await gains.finished(run.id, 'WRITTEN', 3, null);

      expect(await rejectionKey(gains.claim(run.id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(await rejectionKey(gains.started(run.id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(await rejectionKey(gains.finished(999, 'WRITTEN', 1, null))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
    });
  });

  describe('reports', () => {
    it('keeps the first start time on a repeated report', async () => {
      const run = await started();
      const first = run.startedAt;

      await expect(gains.started(run.id)).resolves.toBe(true);

      expect(run).toMatchObject({ status: 'RUNNING', startedAt: first });
    });

    it('notifies and marks the phones once, however often the end is reported', async () => {
      const run = await started();

      await gains.finished(run.id, 'WRITTEN', 3, 'ignored');
      device().rebuildOwedAt = null;
      await expect(gains.finished(run.id, 'FAILED', 1, null)).resolves.toBe(
        true,
      );

      expect(run).toMatchObject({
        status: 'COMPLETED',
        outcome: 'WRITTEN',
        written: 3,
        reasonKey: null,
      });
      expect(filing.notifyAlbum).toHaveBeenCalledTimes(1);
      expect(filing.notifyAlbum).toHaveBeenCalledWith(h.album.id);
      expect(device().rebuildOwedAt).toBeNull();
    });

    it('does not try a failed run again, and leaves the tracks alone', async () => {
      const run = await started();

      await gains.finished(run.id, 'FAILED', 0, 'x'.repeat(150));
      await gains.sweep();

      expect(run.reasonKey).toHaveLength(100);
      expect(runs()).toHaveLength(1);
      expect(h.album.gainOwedAt).toBeNull();
      expect(filing.notifyAlbum).not.toHaveBeenCalled();
      expect(device().rebuildOwedAt).toBeNull();
      expect(h.tracks.map((track) => track.status)).toEqual([
        'COMPLETED',
        'COMPLETED',
        'COMPLETED',
      ]);
    });

    it('notifies for the files a failed run did write', async () => {
      const run = await started();

      await gains.finished(
        run.id,
        'FAILED',
        1,
        ERROR_KEYS.MUSIC_RETAG_AUDIO_CHANGED,
      );

      expect(filing.notifyAlbum).toHaveBeenCalledWith(h.album.id);
      expect(device().rebuildOwedAt).toBeInstanceOf(Date);
    });
  });

  describe('reconcileOrphans', () => {
    it('only enqueues again a run that never started', async () => {
      await gains.sweep();

      await gains.reconcileOrphans();
      await gains.reconcileOrphans();

      expect(runs()[0]).toMatchObject({ status: 'QUEUED', orphanCount: 0 });
      expect(h.convertQueue.enqueueAlbumGain).toHaveBeenCalledTimes(3);
    });

    it('requeues an interrupted run once, then fails it', async () => {
      const run = await started();

      await gains.reconcileOrphans();
      expect(run).toMatchObject({ startedAt: null, orphanCount: 1 });
      expect(h.convertQueue.enqueueAlbumGain).toHaveBeenCalledTimes(2);

      await gains.started(run.id);
      await gains.reconcileOrphans();

      expect(run).toMatchObject({
        status: 'COMPLETED',
        outcome: 'FAILED',
        reasonKey: ERROR_KEYS.MUSIC_RETAG_INTERRUPTED,
      });
      expect(h.convertQueue.enqueueAlbumGain).toHaveBeenCalledTimes(2);
    });
  });

  // Spec 178, REQ-10
  it('refuses a retag while a run is open, and only while it is', async () => {
    const retag = () => retags.busyReason(h.prisma as never, h.album.id);
    const run = await started();

    expect(await retag()).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
    await gains.finished(run.id, 'WRITTEN', 3, null);
    expect(await retag()).toBeNull();
  });
});
