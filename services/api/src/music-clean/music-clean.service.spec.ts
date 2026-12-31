import { ERROR_KEYS } from '@/i18n/error-keys';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import type { TitleStatusService } from '@/title-status/title-status.service';
import { MusicLibraryService } from '@/music/music-library.service';
import type { MusicFilingService } from '@/music-acquisition/music-filing.service';
import type { PrismaService } from '@/prisma/prisma.service';
import type { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from '@/music-acquisition/testing/music-harness';
import { createCleanRun } from '@/music-acquisition/clean-run';
import { MusicCleanService } from './music-clean.service';
import { TrackArtistLinksService } from '@/music/track-artist-links.service';

// This suite exists because a clean deletes library files on the api's word (Spec 146, REQ-3
// REQ-4 REQ-5 REQ-7 REQ-11 NFR-2): an item created for an adopted track deletes the user's own
// file; a cleaned track whose filed download row survives keeps reading COMPLETED with no file and
// nothing to acquire; a path that changed under an open item deletes a newer filing; a duplicate
// report counts twice; an orphaned item never settled leaves the button disabled forever; and a
// removal after a partial clean leaves files no row points at. None of those raises an error.
describe('MusicCleanService', () => {
  let h: MusicHarness;
  let cleans: MusicCleanService;
  let filing: {
    dropCoverIfIdle: jest.Mock;
    notifyAlbum: jest.Mock;
    enqueuePendingForAlbum: jest.Mock;
  };
  let library: { removeAlbum: jest.Mock; applyPendingSwitch: jest.Mock };

  beforeEach(async () => {
    h = await createMusicHarness();
    h.album.libraryFolder = 'Music/A';
    h.tracks.forEach((track, index) =>
      Object.assign(track, {
        status: 'COMPLETED',
        filePath: `Music/A/0${index + 1}.flac`,
      }),
    );
    filing = {
      dropCoverIfIdle: jest.fn().mockResolvedValue(true),
      notifyAlbum: jest.fn().mockResolvedValue(undefined),
      enqueuePendingForAlbum: jest.fn().mockResolvedValue(0),
    };
    library = {
      removeAlbum: jest.fn().mockResolvedValue({}),
      applyPendingSwitch: jest.fn().mockResolvedValue(undefined),
    };
    cleans = new MusicCleanService(
      h.prisma as unknown as PrismaService,
      h.capabilities,
      h.convertQueue as unknown as MusicConvertQueueService,
      h.acquisition,
      new MediaRootsService([
        {
          id: 'library',
          label: 'Biblioteca',
          hostPath: '/host/library',
          containerPath: h.libraryRoot,
        },
      ]),
      h.titleStatus as unknown as TitleStatusService,
      filing as unknown as MusicFilingService,
      library as unknown as MusicLibraryService,
      h.torrentCleanup,
      { applyCompletedClean: jest.fn().mockResolvedValue(undefined) } as never,
    );
  });

  afterEach(() => h.cleanup());

  const items = () => h.prisma.rows('musicAlbumCleanItem');
  const runs = () => h.prisma.rows('musicAlbumClean');
  const start = (trackIds: number[] | null = null, removeAfter = false) =>
    cleans.start(h.album.id, trackIds, removeAfter, OWNER);

  describe('start', () => {
    it('never creates an item for an adopted track, but counts it', async () => {
      h.tracks[1].fileAdopted = true;

      const run = await start();

      expect(run).toMatchObject({
        status: 'QUEUED',
        total: 3,
        skippedAdopted: 1,
        processed: 1,
      });
      expect(items().map((item) => [item.trackId, item.relativePath])).toEqual([
        [h.tracks[0].id, 'Music/A/01.flac'],
        [h.tracks[2].id, 'Music/A/03.flac'],
      ]);
      expect(h.convertQueue.enqueueClean.mock.calls).toEqual(
        items().map((item) => [item.id]),
      );
    });

    it('answers with the run even when it is gone before the enqueue returns', async () => {
      h.convertQueue.enqueueClean.mockImplementation(async () => {
        h.prisma.tables.musicAlbumClean = [];
        return true;
      });

      await expect(start(null, true)).resolves.toMatchObject({
        status: 'QUEUED',
        total: 3,
        removeAfter: true,
        removed: false,
        failures: [],
      });
    });

    it('covers only the chosen tracks', async () => {
      const run = await start([h.tracks[1].id, h.tracks[1].id]);

      expect(run.total).toBe(1);
      expect(items().map((item) => item.trackId)).toEqual([h.tracks[1].id]);
    });

    it('answers not_available to a user who does not own the album', async () => {
      expect(
        await rejectionKey(cleans.start(h.album.id, null, false, STRANGER)),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    });

    it('refuses a track of another album', async () => {
      const foreign = h.prisma.seed('musicTrack', { albumId: 9999 });

      expect(await rejectionKey(start([h.tracks[0].id, foreign.id]))).toBe(
        ERROR_KEYS.MUSIC_CLEAN_TRACK_INVALID,
      );
      expect(runs()).toHaveLength(0);
    });

    it.each([
      ['adopted', { fileAdopted: true }],
      ['missing', { filePath: null, status: 'MISSING' }],
    ])('refuses when every chosen track is %s', async (_, state) => {
      h.tracks.forEach((track) => Object.assign(track, state));

      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_CLEAN_NOTHING);
      expect(runs()).toHaveLength(0);
    });

    it('refuses a second clean while one is open', async () => {
      await start();

      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
      expect(runs()).toHaveLength(1);
    });

    it('refuses while a retag is open', async () => {
      h.prisma.seed('musicAlbumRetag', { albumId: h.album.id });

      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
    });

    // Spec 178, REQ-10
    it('refuses while an album gain is open', async () => {
      h.prisma.seed('musicAlbumGain', { albumId: h.album.id });

      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
      expect(items()).toHaveLength(0);
    });

    it('refuses while a download row is active', async () => {
      const source = h.prisma.seed('mediaSource', { musicAlbumId: h.album.id });
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: source.id,
        trackId: h.tracks[0].id,
        status: 'DOWNLOADING',
      });

      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_CLEAN_BUSY);
      expect(runs()).toHaveLength(0);
    });
  });

  const filedRow = (trackId: number, status = 'SCANNED') => {
    const source = h.prisma.seed('mediaSource', { musicAlbumId: h.album.id });
    return h.prisma.seed('musicTrackDownload', {
      mediaSourceId: source.id,
      trackId,
      status,
      relativePath: 'music/source.webm',
      audioContainer: 'flac',
      audioCodec: 'flac',
      conversion: 'CONVERTED',
      convertedAt: new Date(),
      filedAt: new Date(),
    });
  };

  const itemOf = (trackId: number) =>
    items().find((item) => item.trackId === trackId)!;

  describe('item lifecycle', () => {
    it('hands the worker the recorded path and the album folder', async () => {
      await start();

      expect(await cleans.claim(items()[0].id)).toEqual({
        id: items()[0].id,
        outputRoot: h.libraryRoot,
        relativePath: 'Music/A/01.flac',
        albumFolder: 'Music/A',
      });
    });

    it.each(['READY', 'SCANNED'])(
      'leaves a track filed through a %s row MISSING, keeping its match',
      async (status) => {
        const [track] = h.tracks;
        track.youtubeVideoId = 'dQw4w9WgXcQ';
        track.youtubeChosenByUser = true;
        const candidate = h.prisma.seed('musicTrackCandidate', {
          trackId: track.id,
          videoId: 'dQw4w9WgXcQ',
        });
        const row = filedRow(track.id, status);
        await start([track.id]);

        await cleans.finished(items()[0].id, 'DELETED', null);

        expect(h.track(track.id)).toMatchObject({
          status: 'MISSING',
          filePath: null,
          fileAdopted: false,
          youtubeVideoId: 'dQw4w9WgXcQ',
          youtubeChosenByUser: true,
        });
        expect(row.discardedAt).toBeInstanceOf(Date);
        expect(row).toMatchObject({
          relativePath: null,
          audioContainer: null,
          audioCodec: null,
          conversion: null,
        });
        expect(h.prisma.rows('musicTrackCandidate')).toEqual([candidate]);
      },
    );

    // Spec 178, REQ-7
    it.each([
      ['DELETED', null],
      ['MISSING', null],
      ['FAILED', 'WRITTEN'],
    ] as const)(
      'leaves the loudness of a %s track %s',
      async (outcome, expected) => {
        const [track] = h.tracks;
        track.loudness = 'WRITTEN';
        await start([track.id]);

        await cleans.finished(items()[0].id, outcome, null);

        expect(h.track(track.id).loudness).toBe(expected);
      },
    );

    // Spec 182, REQ-3
    it.each(['DELETED', 'MISSING'] as const)(
      'forgets the cover of a %s track',
      async (outcome) => {
        const [track] = h.tracks;
        Object.assign(track, {
          coverSha256: 'a'.repeat(64),
          coverReadAt: new Date(),
        });
        await start([track.id]);

        await cleans.finished(items()[0].id, outcome, null);

        expect(h.track(track.id)).toMatchObject({
          coverSha256: null,
          coverReadAt: null,
        });
      },
    );

    it('reads MISSING even with an older discarded row still holding a path', async () => {
      const [track] = h.tracks;
      filedRow(track.id).discardedAt = new Date();
      filedRow(track.id);
      await start([track.id]);

      await cleans.finished(items()[0].id, 'MISSING', null);

      expect(h.track(track.id).status).toBe('MISSING');
    });

    it.each([
      ['a changed path', { filePath: 'Music/A/99.flac' }, {}],
      ['an adoption', { fileAdopted: true }, {}],
      ['no album folder', {}, { libraryFolder: null }],
    ])('refuses %s at claim time', async (_, track, album) => {
      await start([h.tracks[0].id]);
      Object.assign(h.tracks[0], track);
      Object.assign(h.album, album);

      expect(await rejectionKey(cleans.claim(items()[0].id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(items()[0]).toMatchObject({
        outcome: 'REFUSED',
        reasonKey: ERROR_KEYS.MUSIC_CLEAN_REFUSED,
      });
      expect(h.track(h.tracks[0].id).filePath).not.toBeNull();
    });

    it('settles a track that lost its path as MISSING at claim time', async () => {
      await start([h.tracks[0].id]);
      h.tracks[0].filePath = null;

      expect(await rejectionKey(cleans.claim(items()[0].id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(items()[0].outcome).toBe('MISSING');
      expect(runs()[0]).toMatchObject({ status: 'COMPLETED', missing: 1 });
    });

    it('changes nothing on a duplicate report', async () => {
      await start();
      const first = itemOf(h.tracks[0].id).id;

      await cleans.started(first);
      await cleans.finished(first, 'DELETED', null);
      await expect(cleans.finished(first, 'FAILED', null)).resolves.toBe(true);
      await cleans.finished(itemOf(h.tracks[1].id).id, 'REFUSED', null);
      await cleans.finished(itemOf(h.tracks[2].id).id, 'FAILED', null);

      expect(await cleans.latest(h.album.id)).toMatchObject({
        status: 'COMPLETED',
        processed: 3,
        deleted: 1,
        failed: 2,
        failures: [
          { position: 2, reasonKey: ERROR_KEYS.MUSIC_CLEAN_REFUSED },
          { position: 3, reasonKey: ERROR_KEYS.MUSIC_CLEAN_FAILED },
        ],
      });
      expect(h.track(h.tracks[1].id).filePath).toBe('Music/A/02.flac');
    });
  });

  const finishAll = async (
    ...outcomes: ('DELETED' | 'MISSING' | 'FAILED')[]
  ) => {
    const ids = items().map((item) => item.id);
    for (const [index, id] of ids.entries()) {
      await cleans.finished(id, outcomes[index] ?? outcomes[0], null);
    }
  };

  describe('after the run', () => {
    it('notifies the media server once when a file was deleted', async () => {
      await start();

      await finishAll('DELETED');

      expect(filing.notifyAlbum.mock.calls).toEqual([[h.album.id]]);
      expect(library.removeAlbum).not.toHaveBeenCalled();
    });

    it('notifies nothing when no file was deleted', async () => {
      await start();

      await finishAll('MISSING');

      expect(filing.notifyAlbum).not.toHaveBeenCalled();
    });

    it.each([
      ['every file was deleted', ['DELETED'] as const],
      [
        'a file was already missing',
        ['DELETED', 'MISSING', 'DELETED'] as const,
      ],
    ])('removes the album when %s', async (_, outcomes) => {
      await start(null, true);

      await finishAll(...outcomes);

      expect(library.removeAlbum.mock.calls).toEqual([[h.album.id, OWNER]]);
      expect(await cleans.latest(h.album.id)).toMatchObject({
        removeAfter: true,
        removed: true,
      });
    });

    it('keeps the album when one track failed', async () => {
      await start(null, true);

      await finishAll('DELETED', 'FAILED', 'DELETED');

      expect(library.removeAlbum).not.toHaveBeenCalled();
      expect((await cleans.latest(h.album.id))!.removed).toBe(false);
    });

    it('reports the removal as not done when it throws', async () => {
      library.removeAlbum.mockRejectedValue(new Error('client unreachable'));
      await start(null, true);

      await finishAll('DELETED');

      expect(await cleans.latest(h.album.id)).toMatchObject({
        status: 'COMPLETED',
        removed: false,
      });
    });
  });

  // Spec 147, REQ-8 REQ-9: a replace run deletes files the new source is about to refill.
  describe('replace run', () => {
    let replaceId: number;
    const replaceRow = (trackId: number, extra = {}) =>
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: replaceId,
        trackId,
        status: 'DOWNLOADING',
        ...extra,
      });
    const startReplace = async (adopted: number[] = []) => {
      replaceId = h.prisma.seed('mediaSource', {
        musicAlbumId: h.album.id,
        kind: 'LOCAL_FOLDER',
      }).id as number;
      adopted.forEach((index) => (h.tracks[index].fileAdopted = true));
      h.tracks.forEach((track) => replaceRow(track.id));
      return h.prisma.$transaction((tx: unknown) =>
        createCleanRun(tx as never, {
          albumId: h.album.id,
          userId: OWNER,
          trackIds: null,
          removeAfter: false,
          replaceSourceId: replaceId,
          includeAdopted: true,
          switchAfter: false,
          switchTarget: null,
        }),
      );
    };

    it('creates an item for every filed track, marking the adopted ones, and none when no file exists', async () => {
      for (let n = 4; n <= 10; n += 1) {
        h.tracks.push(
          h.prisma.seed('musicTrack', {
            albumId: h.album.id,
            discNumber: 1,
            position: n,
            status: 'COMPLETED',
            filePath: `Music/A/${n}.flac`,
          }),
        );
      }
      const created = (await startReplace([8, 9])) as { itemIds: number[] };

      expect(created.itemIds).toHaveLength(10);
      expect(items().filter((item) => item.allowAdopted)).toHaveLength(2);
      expect(runs()[0]).toMatchObject({
        total: 10,
        skippedAdopted: 0,
        replaceSourceId: replaceId,
      });

      h.prisma.tables.musicAlbumClean = [];
      h.tracks.forEach((track) => (track.filePath = null));
      expect(await startReplace()).toBeNull();
      expect(runs()).toHaveLength(0);
    });

    it('hands out an adopted item that allows it and refuses one that does not', async () => {
      await startReplace([0]);

      await expect(
        cleans.claim(itemOf(h.tracks[0].id).id),
      ).resolves.toMatchObject({ relativePath: 'Music/A/01.flac' });

      const plain = h.prisma.seed('musicAlbumCleanItem', {
        cleanId: runs()[0].id,
        trackId: h.tracks[1].id,
        relativePath: 'Music/A/02.flac',
      });
      h.tracks[1].fileAdopted = true;
      expect(await rejectionKey(cleans.claim(plain.id as number))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(plain.outcome).toBe('REFUSED');
    });

    it('leaves the replace source row live when its track is cleaned', async () => {
      await startReplace();
      const other = filedRow(h.tracks[0].id);

      await cleans.finished(itemOf(h.tracks[0].id).id, 'DELETED', null);

      expect(other.discardedAt).toBeInstanceOf(Date);
      expect(h.liveOf(h.tracks[0].id)).toMatchObject({
        mediaSourceId: replaceId,
      });
      expect(h.track(h.tracks[0].id).filePath).toBeNull();
    });

    it.each([
      ['before the scan', null, []],
      ['after the scan', 'Folder/01.flac', ['Folder/01.flac']],
    ])(
      'withdraws the replace row and lists its file as unmatched when refused %s',
      async (_, sourcePath, listed) => {
        await startReplace();
        const row = h.prisma.rows('musicTrackDownload', {
          mediaSourceId: replaceId,
          trackId: h.tracks[0].id,
        })[0];
        row.sourcePath = sourcePath;

        await cleans.finished(itemOf(h.tracks[0].id).id, 'REFUSED', null);

        expect(row.discardedAt).toBeInstanceOf(Date);
        expect(
          h.prisma.rows('mediaSource', { id: replaceId })[0].unmatchedFiles ??
            [],
        ).toEqual(listed);
        expect(h.track(h.tracks[0].id).filePath).toBe('Music/A/01.flac');
      },
    );

    it('enqueues the album pending filings when the run completes', async () => {
      await start([h.tracks[0].id]);

      await cleans.finished(items()[0].id, 'DELETED', null);

      expect(filing.enqueuePendingForAlbum.mock.calls).toEqual([[h.album.id]]);
    });
  });

  // Spec 151, REQ-3 NFR-2 NFR-4: a switch run before its files are gone, or after one stayed,
  // replaces the rows and leaves files nothing points at, which the next acquisition adopts; one
  // lost to a restart leaves the album on the old edition with every file already deleted.
  describe('edition switch run', () => {
    const startSwitch = () =>
      h.prisma.$transaction((tx: unknown) =>
        createCleanRun(tx as never, {
          albumId: h.album.id,
          userId: OWNER,
          trackIds: null,
          removeAfter: false,
          replaceSourceId: null,
          includeAdopted: true,
          switchAfter: true,
          switchTarget: {
            tracks: [
              {
                recordingMbid: null,
                discNumber: 1,
                position: 1,
                title: 'New',
                durationMs: null,
                artistCredit: null,
                artistMbids: [],
                recordingDisambiguation: null,
              },
            ],
            album: { editionMbid: 'new' },
            enrichAfter: false,
          },
        }),
      );
    const settleAll = async (last: 'DELETED' | 'REFUSED' = 'DELETED') => {
      const [first, ...rest] = items().map((item) => item.id as number);
      for (const id of rest) await cleans.finished(id, 'DELETED', null);
      await cleans.finished(first, last, null);
    };
    const titles = () =>
      h.prisma
        .rows('musicTrack', { albumId: h.album.id })
        .map((track) => track.title);

    beforeEach(() => {
      const real = new MusicLibraryService(
        h.prisma as unknown as PrismaService,
        {} as never,
        {} as never,
        h.acquisition,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        h.replacer,
        h.convertQueue as unknown as MusicConvertQueueService,
        h.titleStatus as unknown as TitleStatusService,
        { link: jest.fn() } as unknown as TrackArtistLinksService,
      );
      library.applyPendingSwitch.mockImplementation((id: number) =>
        real.applyPendingSwitch(id),
      );
    });

    it('switches only once every item settled, before filing is re-enqueued', async () => {
      await startSwitch();
      const seen: unknown[] = [];
      filing.enqueuePendingForAlbum.mockImplementation(async () => {
        seen.push(titles());
        return 0;
      });
      await cleans.finished(items()[0].id, 'DELETED', null);
      await cleans.finished(items()[1].id, 'MISSING', null);
      expect(library.applyPendingSwitch).not.toHaveBeenCalled();

      await cleans.finished(items()[2].id, 'DELETED', null);

      expect(seen).toEqual([['New']]);
      expect(await cleans.latest(h.album.id)).toMatchObject({
        switchAfter: true,
        switched: true,
      });
    });

    it('keeps the old edition for good when a file was refused', async () => {
      await startSwitch();

      await settleAll('REFUSED');
      await cleans.reconcileOrphans();

      expect(library.applyPendingSwitch).not.toHaveBeenCalled();
      expect(titles()).toEqual(['Track 1', 'Track 2', 'Track 3']);
      expect(runs()[0]).toMatchObject({
        switched: false,
        switchTarget: null,
        failed: 1,
      });
    });

    it('applies a completed run left pending by a restart exactly once', async () => {
      await startSwitch();
      library.applyPendingSwitch.mockImplementationOnce(async () => undefined);
      await settleAll();
      expect(runs()[0]).toMatchObject({
        status: 'COMPLETED',
        switched: false,
      });
      expect(titles()).toHaveLength(3);
      const replaced = jest.spyOn(h.prisma.musicTrack, 'createMany');

      await cleans.reconcileOrphans();
      await cleans.reconcileOrphans();
      cleans.onApplicationBootstrap();
      await new Promise((resolve) => setImmediate(resolve));

      expect(replaced).toHaveBeenCalledTimes(1);
      expect(titles()).toEqual(['New']);
      expect(runs()[0]).toMatchObject({ switched: true, switchTarget: null });
    });
  });

  describe('reconcileOrphans', () => {
    it('requeues an orphaned item once, then fails it leaving the track', async () => {
      await start([h.tracks[0].id]);
      const id = items()[0].id;
      await cleans.started(id);
      h.convertQueue.enqueueClean.mockClear();

      await cleans.reconcileOrphans();

      expect(items()[0]).toMatchObject({ outcome: null, orphanCount: 1 });
      expect(h.convertQueue.enqueueClean.mock.calls).toEqual([[id]]);

      await cleans.started(id);
      await cleans.reconcileOrphans();

      expect(await cleans.latest(h.album.id)).toMatchObject({
        status: 'COMPLETED',
        failed: 1,
        failures: [{ reasonKey: ERROR_KEYS.MUSIC_CLEAN_INTERRUPTED }],
      });
      expect(h.track(h.tracks[0].id)).toMatchObject({
        status: 'COMPLETED',
        filePath: 'Music/A/01.flac',
      });
    });

    it('re-enqueues the items never started', async () => {
      await start();
      h.convertQueue.enqueueClean.mockClear();

      await cleans.reconcileOrphans();

      expect(h.convertQueue.enqueueClean).toHaveBeenCalledTimes(3);
      expect(items().map((item) => item.orphanCount)).toEqual([0, 0, 0]);
    });
  });
});
