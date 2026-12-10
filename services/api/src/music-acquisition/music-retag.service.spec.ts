import { ERROR_KEYS } from '@/i18n/error-keys';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { SettingsService } from '@/settings/settings.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicRetagService } from './music-retag.service';
import { MusicRetagResolver } from './music-retag.resolver';
import type { MusicCoverService } from './music-cover.service';
import type { MusicFilingService } from './music-filing.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from './testing/music-harness';

// This suite exists because a retag rewrites library files in place with nobody watching
// (Spec 144, REQ-5 REQ-8 REQ-11 REQ-12 REQ-13 NFR-4): an adopted track given an item rewrites the
// user's own file; a run over a track still being filed races the filing; a duplicate report counts
// twice and notifies twice; an item orphaned by a crash and never settled leaves the run RUNNING
// and the button disabled forever. None of those raises an error anywhere.
describe('MusicRetagService', () => {
  let h: MusicHarness;
  let retags: MusicRetagService;
  let cover: { stage: jest.Mock };
  let filing: { dropCoverIfIdle: jest.Mock; notifyAlbum: jest.Mock };

  beforeEach(async () => {
    h = await createMusicHarness();
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        status: 'COMPLETED',
        filePath: `Music/A/0${index + 1}.flac`,
        artistCredit: null,
        artistMbids: [],
        recordingMbid: null,
      }),
    );
    cover = { stage: jest.fn().mockResolvedValue('/staged/cover.jpg') };
    filing = {
      dropCoverIfIdle: jest.fn().mockResolvedValue(true),
      notifyAlbum: jest.fn().mockResolvedValue(undefined),
    };
    retags = new MusicRetagService(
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
      { getMap: async () => ({ ...h.settings }) } as unknown as SettingsService,
      cover as unknown as MusicCoverService,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.acquisition,
      filing as unknown as MusicFilingService,
    );
  });

  afterEach(() => h.cleanup());

  const items = () => h.prisma.rows('musicAlbumRetagItem');
  const start = () => retags.start(h.album.id, OWNER);

  it('creates one item per filed track the library did not adopt', async () => {
    h.tracks[1].fileAdopted = true;
    h.tracks[2].status = 'MISSING';
    h.tracks[2].filePath = null;

    const run = await start();

    expect(run).toMatchObject({
      status: 'QUEUED',
      total: 2,
      skippedAdopted: 1,
      processed: 1,
    });
    expect(items().map((item) => item.trackId)).toEqual([h.tracks[0].id]);
    expect(h.convertQueue.enqueueRetag.mock.calls).toEqual([[items()[0].id]]);
  });

  it('completes at once, notifying nothing, when nothing can be retagged', async () => {
    h.tracks.forEach((track) => (track.fileAdopted = true));

    const run = await start();

    expect(run).toMatchObject({
      status: 'COMPLETED',
      retagged: 0,
      skippedAdopted: 3,
    });
    expect(run.finishedAt).toBeInstanceOf(Date);
    expect(filing.notifyAlbum).not.toHaveBeenCalled();
  });

  it('refuses a second retag while one is open', async () => {
    await start();

    expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
    expect(h.prisma.rows('musicAlbumRetag')).toHaveLength(1);
  });

  // Spec 146, REQ-7
  it('refuses while a clean of the album is open', async () => {
    h.prisma.seed('musicAlbumClean', { albumId: h.album.id });

    expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
    expect(h.prisma.rows('musicAlbumRetag')).toHaveLength(0);
  });

  it.each(['QUEUED', 'DOWNLOADING', 'ENCODING', 'PAUSED', 'DOWNLOADED'])(
    'refuses while a track reads %s',
    async (status) => {
      h.tracks[0].status = status;

      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_BUSY);
      expect(h.prisma.rows('musicAlbumRetag')).toHaveLength(0);
    },
  );

  it('refuses while a filed track has a replacement waiting to be filed', async () => {
    const source = h.prisma.seed('mediaSource', { musicAlbumId: h.album.id });
    h.prisma.seed('musicTrackDownload', {
      mediaSourceId: source.id,
      trackId: h.tracks[0].id,
      status: 'READY',
    });

    expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_BUSY);
  });

  it('answers not_available to a user who does not own the album', async () => {
    expect(await rejectionKey(retags.start(h.album.id, STRANGER))).toBe(
      ERROR_KEYS.MUSIC_NOT_AVAILABLE,
    );
  });

  it('hands the worker the file, the cover and tags without provenance', async () => {
    await start();

    const details = await retags.claim(items()[0].id);

    expect(details).toMatchObject({
      outputRoot: h.libraryRoot,
      relativePath: 'Music/A/01.flac',
      coverPath: '/staged/cover.jpg',
      tags: { title: 'Track 1', provenanceSource: null },
    });
  });

  it('sends no cover when none can be staged', async () => {
    cover.stage.mockRejectedValue(new Error('archive down'));
    await start();

    expect((await retags.claim(items()[0].id)).coverPath).toBeNull();
  });

  it('counts a duplicate report once and notifies once', async () => {
    await start();
    const [first, second, third] = items().map((item) => item.id);

    await retags.started(first);
    expect((await retags.latest(h.album.id))!.status).toBe('RUNNING');
    await retags.finished(first, 'RETAGGED', null);
    await expect(retags.finished(first, 'RETAGGED', null)).resolves.toBe(true);
    await retags.finished(second, 'MISSING', null);
    await retags.finished(third, 'FAILED', ERROR_KEYS.MUSIC_RETAG_UNWRITABLE);
    await retags.finished(third, 'FAILED', ERROR_KEYS.MUSIC_RETAG_UNWRITABLE);

    expect(await retags.latest(h.album.id)).toMatchObject({
      status: 'COMPLETED',
      processed: 3,
      retagged: 1,
      missing: 1,
      failed: 1,
      failures: [
        {
          trackId: h.tracks[2].id,
          position: 3,
          reasonKey: ERROR_KEYS.MUSIC_RETAG_UNWRITABLE,
        },
      ],
    });
    expect(filing.notifyAlbum.mock.calls).toEqual([[h.album.id]]);
    expect(h.track(h.tracks[1].id)).toMatchObject({
      status: 'COMPLETED',
      filePath: 'Music/A/02.flac',
    });
  });

  it('notifies nothing when no file was retagged', async () => {
    await start();
    for (const item of items()) await retags.finished(item.id, 'MISSING', null);

    expect((await retags.latest(h.album.id))!.status).toBe('COMPLETED');
    expect(filing.notifyAlbum).not.toHaveBeenCalled();
  });

  it('answers download_gone for an item whose album was removed', async () => {
    await start();
    const id = items()[0].id;
    h.prisma.tables.musicAlbumRetagItem = [];

    expect(await rejectionKey(retags.claim(id))).toBe(
      ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
    );
  });

  it('withdraws the queued items when the album is unwound for removal', async () => {
    await start();

    await h.acquisition.unwindForAlbums([h.album.id]);

    expect(h.convertQueue.withdrawRetag).toHaveBeenCalledTimes(3);
  });

  // Spec 153, REQ-7 NFR-4 NFR-7
  describe('cover-only retag', () => {
    const startCoverOnly = () =>
      retags.createRetag(h.prisma as never, h.album.id, {
        requestedById: OWNER,
        coverOnly: true,
        coverReworkId: null,
      });

    it('cover-only claim never calls cover.stage and sends no cover', async () => {
      h.settings.music_cover_quality = '60';
      await startCoverOnly();

      const details = await retags.claim(items()[0].id);

      expect(details).toMatchObject({
        coverPath: null,
        coverOnly: true,
        coverQuality: 60,
      });
      expect(cover.stage).not.toHaveBeenCalled();
    });

    it('a full claim stages the cover and carries the quality', async () => {
      await start();

      expect(await retags.claim(items()[0].id)).toMatchObject({
        coverPath: '/staged/cover.jpg',
        coverOnly: false,
        coverQuality: 75,
      });
    });

    it('counts NO_COVER on its own, with no reason, and notifies nothing', async () => {
      await startCoverOnly();

      for (const item of items()) {
        await retags.finished(
          item.id,
          'NO_COVER',
          ERROR_KEYS.MUSIC_RETAG_FAILED,
        );
      }

      expect(await retags.latest(h.album.id)).toMatchObject({
        status: 'COMPLETED',
        coverOnly: true,
        processed: 3,
        noCover: 3,
        failed: 0,
        failures: [],
      });
      expect(items().map((item) => item.reasonKey)).toEqual([null, null, null]);
      expect(filing.notifyAlbum).not.toHaveBeenCalled();
    });

    it('owner path still throws retag_busy on an album that cannot be retagged', async () => {
      h.tracks[0].status = 'DOWNLOADING';

      expect(await startCoverOnly()).toEqual({
        busy: ERROR_KEYS.MUSIC_RETAG_BUSY,
      });
      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_BUSY);
      expect(h.prisma.rows('musicAlbumRetag')).toHaveLength(0);
    });

    it('an open cover-only retag refuses the owner retag as running', async () => {
      await startCoverOnly();

      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
      expect(h.prisma.rows('musicAlbumRetag')).toHaveLength(1);
    });
  });

  // Spec 153, REQ-7 NFR-4
  describe('stageCover', () => {
    const openItemId = async () => {
      await start();
      cover.stage.mockClear();
      return items()[0].id;
    };

    it('stages at the configured side and returns the path', async () => {
      h.settings.music_cover_size = '1200';
      const id = await openItemId();

      expect(await retags.stageCover(id)).toBe('/staged/cover.jpg');
      expect(cover.stage).toHaveBeenCalledWith(
        expect.objectContaining({ id: h.album.id }),
        1200,
      );
    });

    it('returns null, never an error, when the fetch fails', async () => {
      const id = await openItemId();
      cover.stage.mockRejectedValue(new Error('archive down'));

      await expect(retags.stageCover(id)).resolves.toBeNull();
    });

    it('answers download_gone for a settled or deleted item', async () => {
      const id = await openItemId();
      await retags.finished(id, 'RETAGGED', null);

      expect(await rejectionKey(retags.stageCover(id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(await rejectionKey(retags.stageCover(9999))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(cover.stage).not.toHaveBeenCalled();
    });

    it('is refused to a signed-in user', () => {
      const resolver = new MusicRetagResolver(retags);

      expect(() =>
        resolver.stageMusicRetagCover(1, { type: 'user', id: OWNER } as never),
      ).toThrow();
      expect(cover.stage).not.toHaveBeenCalled();
    });
  });

  describe('reconcileOrphans', () => {
    it('requeues an orphaned item once, then fails it as interrupted', async () => {
      h.tracks[1].fileAdopted = true;
      h.tracks[2].fileAdopted = true;
      await start();
      const id = items()[0].id;
      await retags.started(id);
      h.convertQueue.enqueueRetag.mockClear();

      await retags.reconcileOrphans();

      expect(items()[0]).toMatchObject({ outcome: null, orphanCount: 1 });
      expect(h.convertQueue.enqueueRetag.mock.calls).toEqual([[id]]);

      await retags.started(id);
      await retags.reconcileOrphans();

      expect(await retags.latest(h.album.id)).toMatchObject({
        status: 'COMPLETED',
        failed: 1,
        failures: [{ reasonKey: ERROR_KEYS.MUSIC_RETAG_INTERRUPTED }],
      });
    });

    it('re-enqueues the items never started', async () => {
      await start();
      h.convertQueue.enqueueRetag.mockClear();

      await retags.reconcileOrphans();

      expect(h.convertQueue.enqueueRetag).toHaveBeenCalledTimes(3);
      expect(items().map((item) => item.orphanCount)).toEqual([0, 0, 0]);
    });

    it('completes an open run whose items are all settled', async () => {
      await start();
      items().forEach((item) => (item.outcome = 'RETAGGED'));

      await retags.reconcileOrphans();

      expect((await retags.latest(h.album.id))!.status).toBe('COMPLETED');
    });
  });
});
