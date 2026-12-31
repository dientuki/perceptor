import { ERROR_KEYS } from '@/i18n/error-keys';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicCoverCheckService } from './music-cover-check.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

// This suite exists because nobody watches a library check (Spec 182, REQ-2 REQ-7 REQ-8 NFR-4
// NFR-5): an item that is never settled leaves it RUNNING and every later start refused, a removed
// track that stalls it does the same, a failed read stored as "no picture" warns about a sound
// album, and a check that marked an album would rewrite files an administrator only asked to read.
describe('MusicCoverCheckService', () => {
  let h: MusicHarness;
  let checks: MusicCoverCheckService;
  let enqueueCoverChecks: jest.Mock;

  beforeEach(async () => {
    h = await createMusicHarness();
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        status: 'COMPLETED',
        filePath: `Music/A/0${index + 1}.flac`,
      }),
    );
    enqueueCoverChecks = jest.fn().mockResolvedValue(true);
    checks = new MusicCoverCheckService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      new MediaRootsService([
        {
          id: 'library',
          label: 'Biblioteca',
          hostPath: '/host/library',
          containerPath: h.libraryRoot,
        },
      ]),
      { enqueueCoverChecks } as unknown as MusicConvertQueueService,
    );
  });

  afterEach(() => h.cleanup());

  const items = () => h.prisma.rows('musicCoverCheckItem');
  const ids = () => items().map((item) => item.id);
  const start = () => checks.start(OWNER);
  const album = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];
  const track = (index: number) => h.track(h.tracks[index].id);

  describe('start', () => {
    it('creates one queued item per library file, adopted and already read ones included', async () => {
      Object.assign(h.tracks[1], { fileAdopted: true });
      Object.assign(h.tracks[2], { coverSha256: A, coverReadAt: new Date() });

      expect(await start()).toMatchObject({
        status: 'QUEUED',
        total: 3,
        processed: 0,
        finishedAt: null,
      });
      expect(enqueueCoverChecks.mock.calls).toEqual([[ids()]]);
    });

    it('refuses while one is queued or running, leaving it to go on', async () => {
      await start();

      expect(await rejectionKey(start())).toBe(
        ERROR_KEYS.MUSIC_COVER_CHECK_RUNNING,
      );
      await checks.claim(ids()[0]);
      expect(await rejectionKey(start())).toBe(
        ERROR_KEYS.MUSIC_COVER_CHECK_RUNNING,
      );
      expect(items()).toHaveLength(3);
    });

    it('is COMPLETED at once with no library file', async () => {
      h.tracks.forEach((row) => (row.filePath = null));

      expect(await start()).toMatchObject({
        status: 'COMPLETED',
        total: 0,
        processed: 0,
        finishedAt: expect.any(Date),
      });
      expect(enqueueCoverChecks).not.toHaveBeenCalled();
    });

    it('replaces the finished check and its items', async () => {
      await start();
      for (const id of ids()) await checks.finished(id, 'FAILED', null);

      const second = await start();

      expect(h.prisma.rows('musicCoverCheck')).toHaveLength(1);
      expect(items()).toHaveLength(3);
      expect(second.processed).toBe(0);
    });

    it('is refused while music is disabled', async () => {
      h.settings.music_enabled = 'false';

      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
    });
  });

  describe('claim', () => {
    it('answers the same details twice and marks the check running', async () => {
      await start();
      const id = ids()[0];
      const details = {
        id,
        outputRoot: h.libraryRoot,
        relativePath: 'Music/A/01.flac',
      };

      await expect(checks.claim(id)).resolves.toEqual(details);
      const { startedAt } = items()[0];
      await expect(checks.claim(id)).resolves.toEqual(details);

      expect(items()[0].startedAt).toBe(startedAt);
      expect((await checks.latest())!.status).toBe('RUNNING');
    });

    it('counts a removed track as missing and refuses the claim', async () => {
      await start();
      h.prisma.tables.musicTrack = h.prisma.tables.musicTrack.filter(
        (row) => row.id !== h.tracks[0].id,
      );

      expect(await rejectionKey(checks.claim(ids()[0]))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(await checks.latest()).toMatchObject({
        processed: 1,
        missing: 1,
      });
    });

    it('counts a cleaned track as missing', async () => {
      await start();
      h.tracks[0].filePath = null;

      expect(await rejectionKey(checks.claim(ids()[0]))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(items()[0].outcome).toBe('MISSING');
    });

    it('refuses an unknown or a finished item', async () => {
      await start();
      await checks.finished(ids()[0], 'FAILED', null);

      expect(await rejectionKey(checks.claim(ids()[0]))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(await rejectionKey(checks.claim(9999))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
    });
  });

  describe('finished', () => {
    it('stores a read with no picture as read', async () => {
      await start();

      await checks.finished(ids()[0], 'READ', { sha256: null });

      expect(track(0)).toMatchObject({
        coverSha256: null,
        coverReadAt: expect.any(Date),
      });
      expect(items()[0].outcome).toBe('READ');
    });

    it('changes nothing on a repeated report', async () => {
      await start();
      await checks.finished(ids()[0], 'READ', { sha256: A });

      await expect(
        checks.finished(ids()[0], 'READ', { sha256: B }),
      ).resolves.toBe(true);
      await expect(checks.finished(ids()[0], 'MISSING', null)).resolves.toBe(
        true,
      );

      expect(track(0).coverSha256).toBe(A);
      expect(await checks.latest()).toMatchObject({
        processed: 1,
        missing: 0,
      });
    });

    it('clears the stored picture of a missing file', async () => {
      Object.assign(h.tracks[0], { coverSha256: A, coverReadAt: new Date() });
      await start();

      await checks.finished(ids()[0], 'MISSING', null);

      expect(track(0)).toMatchObject({ coverSha256: null, coverReadAt: null });
    });

    it.each([
      ['a FAILED report', 'FAILED', null],
      ['a READ with no cover', 'READ', null],
      ['a READ with a malformed hash', 'READ', { sha256: 'nope' }],
    ] as const)(
      'keeps the stored picture and counts a failure on %s',
      async (_name, outcome, cover) => {
        Object.assign(h.tracks[0], { coverSha256: A, coverReadAt: new Date() });
        await start();

        await checks.finished(ids()[0], outcome, cover);

        expect(track(0).coverSha256).toBe(A);
        expect((await checks.latest())!.failed).toBe(1);
      },
    );

    it('refuses a report for a removed track, still counting it as missing', async () => {
      await start();
      h.prisma.tables.musicTrack = h.prisma.tables.musicTrack.filter(
        (row) => row.id !== h.tracks[0].id,
      );

      expect(
        await rejectionKey(checks.finished(ids()[0], 'READ', { sha256: A })),
      ).toBe(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
      expect(items()[0].outcome).toBe('MISSING');
    });

    it('completes on the last item and not before', async () => {
      await start();
      const [first, second, third] = ids();
      await checks.finished(first, 'READ', { sha256: A });
      await checks.finished(second, 'READ', { sha256: B });
      expect((await checks.latest())!.finishedAt).toBeNull();

      await checks.finished(third, 'FAILED', null);

      expect(await checks.latest()).toMatchObject({
        status: 'COMPLETED',
        processed: 3,
        failed: 1,
        finishedAt: expect.any(Date),
      });
    });

    it('never marks an album, however its files differ', async () => {
      h.prisma.seed('userMusicAlbum', { albumId: h.album.id, userId: OWNER });
      await start();
      const [first, second, third] = ids();

      await checks.finished(first, 'READ', { sha256: A });
      await checks.finished(second, 'READ', { sha256: B });
      await checks.finished(third, 'READ', { sha256: null });

      expect(album().retagOwedAt).toBeNull();
    });
  });

  describe('mismatch', () => {
    const read = (index: number, coverSha256: string) =>
      Object.assign(h.tracks[index], {
        coverSha256,
        coverReadAt: new Date(),
      });

    beforeEach(() => {
      read(0, A);
      read(1, B);
      read(2, A);
      Object.assign(h.tracks[1], { titleOverride: 'Hand title' });
    });

    it('lists the odd track by its effective title', async () => {
      await expect(checks.mismatch(h.album.id)).resolves.toEqual({
        fixable: true,
        tracks: [
          {
            trackId: h.tracks[1].id,
            discNumber: 1,
            position: 2,
            title: 'Hand title',
            adopted: false,
          },
        ],
      });
    });

    it('is null while a retag is owed', async () => {
      album().retagOwedAt = new Date();

      await expect(checks.mismatch(h.album.id)).resolves.toBeNull();
    });

    it.each(['QUEUED', 'RUNNING'])(
      'is null while a retag is %s',
      async (status) => {
        h.prisma.seed('musicAlbumRetag', { albumId: h.album.id, status });

        await expect(checks.mismatch(h.album.id)).resolves.toBeNull();
      },
    );

    it('still warns while only an album gain is open', async () => {
      h.prisma.seed('musicAlbumGain', { albumId: h.album.id });

      await expect(checks.mismatch(h.album.id)).resolves.not.toBeNull();
    });
  });

  describe('recovery', () => {
    it('requeues an orphaned item once, then fails it, completing the check', async () => {
      h.tracks[1].filePath = null;
      h.tracks[2].filePath = null;
      await start();
      const id = ids()[0];
      await checks.claim(id);
      enqueueCoverChecks.mockClear();

      await checks.reconcileOrphans();

      expect(items()[0]).toMatchObject({
        outcome: null,
        startedAt: null,
        orphanCount: 1,
      });
      expect(enqueueCoverChecks.mock.calls).toEqual([[[id]]]);

      await checks.claim(id);
      await checks.reconcileOrphans();

      expect(await checks.latest()).toMatchObject({
        status: 'COMPLETED',
        failed: 1,
      });
    });

    it('enqueues the items never started again, at either boot', async () => {
      await start();
      await checks.claim(ids()[0]);
      enqueueCoverChecks.mockClear();

      await checks.requeueUnstarted();

      expect(enqueueCoverChecks.mock.calls).toEqual([[ids().slice(1)]]);
      expect(items()[0].orphanCount).toBe(0);
    });

    it('completes an open check whose items are all settled', async () => {
      await start();
      items().forEach((item) => (item.outcome = 'READ'));

      await checks.reconcileOrphans();

      expect((await checks.latest())!.status).toBe('COMPLETED');
    });
  });
});
