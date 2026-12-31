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
  let filing: {
    dropCoverIfIdle: jest.Mock;
    notifyAlbum: jest.Mock;
    notifyFolder: jest.Mock;
  };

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
      notifyFolder: jest.fn().mockResolvedValue(undefined),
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
      h.libraryPaths,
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

  // Spec 163, REQ-4
  describe('late-enrichment mark', () => {
    const MARK = new Date('2026-12-01T00:00:00Z');
    const album = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];

    it('a full retag of an album with a release clears the mark', async () => {
      Object.assign(h.album, {
        editionMbid: 'release-1',
        filedWithoutIdentityAt: MARK,
      });
      await start();
      expect(album().filedWithoutIdentityAt).toBeNull();
    });

    it('a cover-only retag leaves the mark', async () => {
      Object.assign(h.album, {
        editionMbid: 'release-1',
        filedWithoutIdentityAt: MARK,
      });
      await retags.createRetag(h.prisma as never, h.album.id, {
        requestedById: OWNER,
        coverOnly: true,
        coverReworkId: null,
      });
      expect(album().filedWithoutIdentityAt).toEqual(MARK);
    });

    it('a full retag of an album with no release leaves the mark', async () => {
      Object.assign(h.album, {
        editionMbid: null,
        filedWithoutIdentityAt: MARK,
      });
      await start();
      expect(album().filedWithoutIdentityAt).toEqual(MARK);
    });
  });

  // Spec 153, REQ-7 NFR-4 NFR-7
  describe('cover-only retag', () => {
    const startCoverOnly = () =>
      retags.createRetag(h.prisma as never, h.album.id, {
        requestedById: OWNER,
        coverOnly: true,
        coverReworkId: null,
      });
    const PATHS = ['Music/A/01.flac', 'Music/A/02.flac', 'Music/A/03.flac'];
    const copyFrom = async (index: number) =>
      (await retags.claim(items()[index].id)).coverCopyFrom;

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

    // Spec 153, REQ-14
    it('the first claim of a run has nothing to copy', async () => {
      await startCoverOnly();

      expect(await copyFrom(0)).toBeNull();
    });

    it('later claims copy the first file rewritten, not the latest', async () => {
      await startCoverOnly();

      await retags.finished(items()[0].id, 'RETAGGED', null);
      expect(await copyFrom(1)).toBe(PATHS[0]);
      await retags.finished(items()[1].id, 'RETAGGED', null);
      expect(await copyFrom(2)).toBe(PATHS[0]);
    });

    it.each(['FAILED', 'MISSING', 'NO_COVER'] as const)(
      'never copies from a %s item',
      async (outcome) => {
        await startCoverOnly();

        await retags.finished(items()[0].id, outcome, null);
        expect(await copyFrom(1)).toBeNull();
        await retags.finished(items()[1].id, 'RETAGGED', null);
        expect(await copyFrom(2)).toBe(PATHS[1]);
      },
    );

    it('never copies from an earlier run of the same album', async () => {
      await startCoverOnly();
      for (const item of items()) {
        await retags.finished(item.id, 'RETAGGED', null);
      }
      await startCoverOnly();

      expect(await copyFrom(3)).toBeNull();
    });

    it('sends neither field on a full retag', async () => {
      await start();
      await retags.finished(items()[0].id, 'RETAGGED', null);

      expect(await retags.claim(items()[1].id)).toMatchObject({
        coverCopyFrom: null,
        coverCandidates: [],
      });
    });

    it('lists the filed tracks by disc and position, the claimed one included', async () => {
      Object.assign(h.tracks[0], { discNumber: 2, position: 1 });
      Object.assign(h.tracks[1], { discNumber: 1, position: 2 });
      Object.assign(h.tracks[2], { discNumber: 1, position: 1 });
      await startCoverOnly();
      const expected = [PATHS[2], PATHS[1], PATHS[0]];

      expect((await retags.claim(items()[0].id)).coverCandidates).toEqual(
        expected,
      );
      await retags.finished(items()[0].id, 'RETAGGED', null);
      expect(await retags.claim(items()[1].id)).toMatchObject({
        coverCopyFrom: PATHS[2],
        coverCandidates: expected,
      });
    });

    it.each([
      ['adopted', { fileAdopted: true }],
      ['without a file', { filePath: null }],
    ])('never copies from a track now %s', async (_name, change) => {
      await startCoverOnly();
      await retags.finished(items()[0].id, 'RETAGGED', null);
      Object.assign(h.tracks[0], change);

      expect(await copyFrom(1)).toBeNull();
    });

    it('never lists an adopted file, a missing one or another album', async () => {
      h.tracks[1].fileAdopted = true;
      h.tracks[2].filePath = null;
      h.prisma.seed('musicTrack', {
        albumId: h.album.id + 1000,
        discNumber: 1,
        position: 1,
        filePath: 'Music/B/01.flac',
      });
      await startCoverOnly();

      expect((await retags.claim(items()[0].id)).coverCandidates).toEqual([
        PATHS[0],
      ]);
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

  // These tests exist because the retag item now also renames a file (Spec 173, REQ-11): a rename
  // sent for an adopted file moves the user's own file; a reported path outside the folder or with
  // another extension stored as filePath points the album at nothing; a flag never cleared makes
  // every later retag recompute the rename; a device folder not rebuilt keeps the old name.
  describe('rename with the retag', () => {
    beforeEach(() => {
      Object.assign(h.tracks[0], {
        filePath: 'Music/A/01 Old.flac',
        titleOverride: 'New: Name',
        fileRenameOwed: true,
      });
      h.tracks[1].fileAdopted = true;
      h.tracks[2].fileAdopted = true;
    });

    const claimed = async () => {
      await start();
      return retags.claim(items()[0].id);
    };

    it('sends renameTo only for a track whose rename is owed', async () => {
      expect((await claimed()).renameTo).toBe('Music/A/01 New Name.flac');
    });

    it('sends no renameTo when it is not owed', async () => {
      h.tracks[0].fileRenameOwed = false;
      expect((await claimed()).renameTo).toBeNull();
    });

    it('sends no renameTo for an adopted file', async () => {
      await start();
      h.tracks[0].fileAdopted = true;

      expect((await retags.claim(items()[0].id)).renameTo).toBeNull();
    });

    it('stores the new path and clears the flag', async () => {
      const details = await claimed();

      await retags.finished(items()[0].id, 'RETAGGED', null, details.renameTo);

      expect(h.tracks[0]).toMatchObject({
        filePath: 'Music/A/01 New Name.flac',
        fileRenameOwed: false,
      });
    });

    it('keeps the path and clears the flag when the worker kept the name', async () => {
      await claimed();

      await retags.finished(items()[0].id, 'RETAGGED', null, null);

      expect(h.tracks[0]).toMatchObject({
        filePath: 'Music/A/01 Old.flac',
        fileRenameOwed: false,
      });
    });

    it.each([
      ['another folder', 'Music/B/01 X.flac'],
      ['another extension', 'Music/A/01 X.mp3'],
      ['a parent escape', 'Music/A/../01 X.flac'],
    ])('ignores a reported path in %s', async (_name, path) => {
      await claimed();

      await retags.finished(items()[0].id, 'RETAGGED', null, path);

      expect(h.tracks[0].filePath).toBe('Music/A/01 Old.flac');
      expect(h.tracks[0].fileRenameOwed).toBe(false);
    });

    it('keeps the flag when the item failed', async () => {
      await claimed();

      await retags.finished(items()[0].id, 'FAILED', 'x', 'Music/A/01 X.flac');

      expect(h.tracks[0]).toMatchObject({
        filePath: 'Music/A/01 Old.flac',
        fileRenameOwed: true,
      });
    });
  });

  // Spec 182, REQ-2 REQ-3 NFR-3: a picture kept after its file was rewritten, or dropped when nothing
  // was written, warns about a sound album or hides a mixed one; a retag that marked the album again
  // for the file it could not write would retag it every minute.
  describe('cover fingerprint', () => {
    const OLD = 'a'.repeat(64);
    const NEW = 'b'.repeat(64);
    const stored = () => h.tracks[0];

    beforeEach(async () => {
      Object.assign(h.tracks[0], {
        coverSha256: OLD,
        coverReadAt: new Date('2026-01-01'),
      });
      await start();
    });

    const report = (
      outcome: 'RETAGGED' | 'NO_COVER' | 'FAILED' | 'MISSING',
      reason: string | null,
      cover: { sha256: string | null } | null,
    ) => retags.finished(items()[0].id, outcome, reason, null, cover);

    it.each([
      ['RETAGGED', null],
      ['NO_COVER', null],
      ['FAILED', ERROR_KEYS.MUSIC_RETAG_UNWRITABLE],
    ] as const)('stores a reported picture on %s', async (outcome, reason) => {
      await report(outcome, reason, { sha256: NEW });

      expect(stored().coverSha256).toBe(NEW);
      expect(stored().coverReadAt).not.toEqual(new Date('2026-01-01'));
    });

    it('stores a read with no picture', async () => {
      await report('RETAGGED', null, { sha256: null });

      expect(stored()).toMatchObject({
        coverSha256: null,
        coverReadAt: expect.any(Date),
      });
    });

    it.each([
      ['RETAGGED', null],
      ['FAILED', ERROR_KEYS.MUSIC_RETAG_FAILED],
    ] as const)(
      'clears on %s with no report: the file may have been written',
      async (outcome, reason) => {
        await report(outcome, reason, null);

        expect(stored()).toMatchObject({
          coverSha256: null,
          coverReadAt: null,
        });
      },
    );

    it.each([
      ['NO_COVER', null],
      ['FAILED', ERROR_KEYS.MUSIC_RETAG_UNWRITABLE],
    ] as const)(
      'keeps the stored picture on %s with no report: nothing was written',
      async (outcome, reason) => {
        await report(outcome, reason, null);

        expect(stored()).toMatchObject({
          coverSha256: OLD,
          coverReadAt: new Date('2026-01-01'),
        });
      },
    );

    it('clears on MISSING', async () => {
      await report('MISSING', null, null);

      expect(stored()).toMatchObject({ coverSha256: null, coverReadAt: null });
    });

    it('clears when an orphaned item is failed as interrupted', async () => {
      const id = items()[0].id;
      await retags.started(id);
      await retags.reconcileOrphans();
      await retags.started(id);
      await retags.reconcileOrphans();

      expect(stored()).toMatchObject({ coverSha256: null, coverReadAt: null });
    });

    it('leaves retagOwedAt null after a finished retag with a failed item', async () => {
      h.prisma.seed('userMusicAlbum', { albumId: h.album.id, userId: OWNER });
      const [first, second, third] = items().map((item) => item.id);

      await retags.finished(first, 'RETAGGED', null, null, { sha256: NEW });
      await retags.finished(second, 'RETAGGED', null, null, { sha256: NEW });
      await retags.finished(
        third,
        'FAILED',
        ERROR_KEYS.MUSIC_RETAG_UNWRITABLE,
        null,
        { sha256: OLD },
      );

      expect((await retags.latest(h.album.id))!.status).toBe('COMPLETED');
      expect(
        h.prisma.rows('musicAlbum', { id: h.album.id })[0].retagOwedAt,
      ).toBeNull();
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

  // These tests exist because a title change renames the album folder and rewrites every stored
  // path in one step (Spec 144, REQ-19 REQ-22): a path left on the old prefix reads missing at the
  // next retag, clean or device rebuild; a sibling `Album 2` rewritten by a prefix without its
  // trailing slash points at nothing; a duplicate report that creates the items twice retags the
  // files twice; a failed rename that still changes the title leaves a name whose folder does
  // not exist; and a media server never told of the parent keeps listing the old folder. None of
  // those raises an error anywhere.
  describe('album rename', () => {
    const FROM = 'Music/A/Album';
    const TO = 'Music/A/Renamed';

    const startRename = (toTitle: string | null = 'Renamed') =>
      h.prisma
        .$transaction((tx: never) =>
          retags.startRename(tx, h.album.id, OWNER, {
            fromTitle: 'Old',
            toTitle,
            fromFolder: FROM,
            toFolder: TO,
          }),
        )
        .then((result) => (result as { retagId: number }).retagId);

    beforeEach(() => {
      Object.assign(h.album, { libraryFolder: FROM });
      Object.assign(h.tracks[0], { filePath: `${FROM}/01.flac` });
      Object.assign(h.tracks[1], {
        filePath: `${FROM}/02.mp3`,
        fileAdopted: true,
      });
      Object.assign(h.tracks[2], { filePath: `${FROM}/Disc 2/03.flac` });
    });

    const albumRow = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];
    const run = (id: number) => h.prisma.rows('musicAlbumRetag', { id })[0];

    it('creates a run with no items until the rename is reported', async () => {
      const id = await startRename();

      expect(items()).toHaveLength(0);
      expect(await retags.latest(h.album.id)).toMatchObject({
        status: 'QUEUED',
        total: 0,
        processed: 0,
        rename: {
          fromTitle: 'Old',
          toTitle: 'Renamed',
          outcome: null,
          reasonKey: null,
        },
      });
      expect(albumRow().titleOverride ?? null).toBeNull();
      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);

      await retags.reconcileOrphans();
      expect(run(id).status).toBe('QUEUED');
    });

    it('claims the run as running and answers the two paths', async () => {
      const id = await startRename();

      expect(await retags.claimRename(id)).toEqual({
        retagId: id,
        outputRoot: h.libraryRoot,
        fromRelative: FROM,
        toRelative: TO,
        moveParent: false,
        musicRelative: 'Music',
      });
      expect(run(id).status).toBe('RUNNING');
    });

    it('rewrites adopted, Disc 2 and top-level paths, never a sibling that shares the prefix', async () => {
      const sibling = h.prisma.seed('musicTrack', {
        albumId: h.album.id,
        discNumber: 1,
        position: 4,
        title: 'Four',
        status: 'COMPLETED',
        filePath: 'Music/A/Album 2/04.flac',
        fileAdopted: false,
        artistCredit: null,
        artistMbids: [],
        recordingMbid: null,
      });
      const other = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Other',
        libraryFolder: 'Music/A/Album 2',
      });
      const otherTrack = h.prisma.seed('musicTrack', {
        albumId: other.id,
        discNumber: 1,
        position: 1,
        title: 'Elsewhere',
        status: 'COMPLETED',
        filePath: 'Music/A/Album 2/01.flac',
        fileAdopted: false,
      });
      const id = await startRename();

      await retags.renamed(id, 'RENAMED', null);

      expect(albumRow()).toMatchObject({
        libraryFolder: TO,
        titleOverride: 'Renamed',
      });
      expect(h.track(h.tracks[0].id).filePath).toBe(`${TO}/01.flac`);
      expect(h.track(h.tracks[1].id).filePath).toBe(`${TO}/02.mp3`);
      expect(h.track(h.tracks[2].id).filePath).toBe(`${TO}/Disc 2/03.flac`);
      expect(h.track(sibling.id).filePath).toBe('Music/A/Album 2/04.flac');
      expect(h.track(otherTrack.id).filePath).toBe('Music/A/Album 2/01.flac');
      expect(
        h.prisma.rows('musicAlbum', { id: other.id })[0].libraryFolder,
      ).toBe('Music/A/Album 2');
    });

    it('creates the tag items only now, for the tracks Perceptor filed', async () => {
      const id = await startRename();

      await retags.renamed(id, 'RENAMED', null);

      expect(run(id)).toMatchObject({
        renameOutcome: 'RENAMED',
        total: 3,
        skippedAdopted: 1,
        processed: 1,
        status: 'QUEUED',
      });
      expect(items().map((item) => item.trackId)).toEqual([
        h.tracks[0].id,
        h.tracks[2].id,
      ]);
      expect(h.convertQueue.enqueueRetag).toHaveBeenCalledTimes(2);
    });

    it('stores a reset as no hand title', async () => {
      Object.assign(h.album, { titleOverride: 'Old' });
      const id = await startRename(null);

      await retags.renamed(id, 'RENAMED', null);

      expect(albumRow().titleOverride).toBeNull();
      expect((await retags.latest(h.album.id))!.rename!.toTitle).toBe(
        h.album.title,
      );
    });

    it('counts a duplicate report once: no second rewrite, no second set of items', async () => {
      const id = await startRename();

      await retags.renamed(id, 'RENAMED', null);
      Object.assign(h.tracks[0], { filePath: `${TO}/changed-afterwards.flac` });
      await expect(retags.renamed(id, 'RENAMED', null)).resolves.toBe(true);
      await expect(
        retags.renamed(id, 'FAILED', 'error.music.rename_failed'),
      ).resolves.toBe(true);

      expect(items()).toHaveLength(2);
      expect(h.track(h.tracks[0].id).filePath).toBe(
        `${TO}/changed-afterwards.flac`,
      );
      expect(run(id).renameOutcome).toBe('RENAMED');
    });

    it('finishes a failed rename with nothing changed and nothing notified', async () => {
      const id = await startRename();

      await retags.renamed(id, 'FAILED', ERROR_KEYS.MUSIC_RENAME_REFUSED);

      expect(await retags.latest(h.album.id)).toMatchObject({
        status: 'COMPLETED',
        total: 0,
        rename: {
          outcome: 'FAILED',
          reasonKey: ERROR_KEYS.MUSIC_RENAME_REFUSED,
        },
      });
      expect(albumRow().libraryFolder).toBe(FROM);
      expect(albumRow().titleOverride ?? null).toBeNull();
      expect(h.track(h.tracks[0].id).filePath).toBe(`${FROM}/01.flac`);
      expect(items()).toHaveLength(0);
      expect(filing.notifyFolder).not.toHaveBeenCalled();
      expect(filing.notifyAlbum).not.toHaveBeenCalled();
      expect(await rejectionKey(retags.claimRename(id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
    });

    it('notifies the parent folder once, even when no file was retagged', async () => {
      const id = await startRename();
      await retags.renamed(id, 'RENAMED', null);

      for (const item of items())
        await retags.finished(item.id, 'MISSING', null);
      await retags.finished(items()[0].id, 'MISSING', null);

      expect(await retags.latest(h.album.id)).toMatchObject({
        status: 'COMPLETED',
        retagged: 0,
      });
      expect(filing.notifyFolder.mock.calls).toEqual([
        ['Music/A', `album ${h.album.id}`],
      ]);
      expect(filing.notifyAlbum).not.toHaveBeenCalled();
    });

    it('notifies the parent at once when the renamed album has no file left to retag', async () => {
      h.tracks.forEach((track) => (track.fileAdopted = true));
      const id = await startRename();

      await retags.renamed(id, 'RENAMED', null);

      expect(run(id).status).toBe('COMPLETED');
      expect(filing.notifyFolder).toHaveBeenCalledTimes(1);
      expect(filing.notifyFolder.mock.calls[0][0]).toBe('Music/A');
    });

    it('re-enqueues a rename nobody reported, keeping the run open', async () => {
      const id = await startRename();
      await retags.claimRename(id);

      await retags.reconcileOrphans();

      expect(h.convertQueue.enqueueAlbumRename.mock.calls).toEqual([[id]]);
      expect(run(id).status).toBe('RUNNING');
    });

    it('answers download_gone once the album and its run are removed', async () => {
      const id = await startRename();
      h.prisma.tables.musicAlbumRetag = [];

      expect(await rejectionKey(retags.claimRename(id))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
      expect(await rejectionKey(retags.renamed(id, 'RENAMED', null))).toBe(
        ERROR_KEYS.MUSIC_DOWNLOAD_GONE,
      );
    });

    it('withdraws the queued rename job when the album is unwound for removal', async () => {
      const id = await startRename();

      await h.acquisition.unwindForAlbums([h.album.id]);

      expect(h.convertQueue.withdrawAlbumRename).toHaveBeenCalledWith(id);
    });
  });

  // These tests exist because a compilation switch moves the album to another parent folder and
  // stores the flag only when the move is reported (Spec 171, REQ-7 REQ-10 REQ-11): a flag stored
  // before the move leaves files saying one thing under a folder saying the other; a failed move
  // that still stores it does the same; a title overwritten by the move's null `toTitle` silently
  // drops the owner's hand title; a media server told of only one parent keeps listing the old
  // folder. None of those raises an error anywhere.
  describe('compilation move', () => {
    const FROM = 'Music/Recopilaciones/Album';
    const TO = 'Music/A/Album';

    const startMove = (toCompilation = false) =>
      h.prisma
        .$transaction((tx: never) =>
          retags.startRename(tx, h.album.id, OWNER, {
            kind: 'COMPILATION',
            toCompilation,
            fromTitle: 'Old',
            toTitle: null,
            fromFolder: FROM,
            toFolder: TO,
          }),
        )
        .then((result) => (result as { retagId: number }).retagId);

    beforeEach(() => {
      Object.assign(h.album, {
        libraryFolder: FROM,
        compilation: true,
        titleOverride: 'Hand title',
      });
      Object.assign(h.tracks[0], { filePath: `${FROM}/01.flac` });
      Object.assign(h.tracks[1], {
        filePath: `${FROM}/02.mp3`,
        fileAdopted: true,
      });
      Object.assign(h.tracks[2], { filePath: `${FROM}/Disc 2/03.flac` });
    });

    const albumRow = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];
    const run = (id: number) => h.prisma.rows('musicAlbumRetag', { id })[0];

    it('claims the move with the music folder two levels above the album', async () => {
      const id = await startMove();

      expect(await retags.claimRename(id)).toMatchObject({
        moveParent: true,
        musicRelative: 'Music',
        fromRelative: FROM,
        toRelative: TO,
      });
      expect(await retags.latest(h.album.id)).toMatchObject({
        rename: { kind: 'COMPILATION', toCompilation: false },
      });
    });

    it('stores the flag and every moved path on RENAMED, leaving the hand title', async () => {
      const id = await startMove(false);

      await retags.renamed(id, 'RENAMED', null);

      expect(albumRow()).toMatchObject({
        libraryFolder: TO,
        compilation: false,
        titleOverride: 'Hand title',
      });
      expect(h.track(h.tracks[0].id).filePath).toBe(`${TO}/01.flac`);
      expect(h.track(h.tracks[1].id).filePath).toBe(`${TO}/02.mp3`);
      expect(h.track(h.tracks[2].id).filePath).toBe(`${TO}/Disc 2/03.flac`);
      expect(items()).toHaveLength(2);
    });

    it('stores nothing when the move failed', async () => {
      const id = await startMove(false);

      await retags.renamed(id, 'FAILED', ERROR_KEYS.MUSIC_RENAME_REFUSED);

      expect(albumRow()).toMatchObject({
        libraryFolder: FROM,
        compilation: true,
      });
      expect(h.track(h.tracks[0].id).filePath).toBe(`${FROM}/01.flac`);
      expect(items()).toHaveLength(0);
      expect(filing.notifyFolder).not.toHaveBeenCalled();
    });

    it('notifies the media server of both parent folders', async () => {
      const id = await startMove(false);
      await retags.renamed(id, 'RENAMED', null);

      for (const item of items())
        await retags.finished(item.id, 'RETAGGED', null);

      expect(filing.notifyFolder.mock.calls).toEqual([
        ['Music/Recopilaciones', `album ${h.album.id}`],
        ['Music/A', `album ${h.album.id}`],
      ]);
    });

    it('completes an album holding only adopted files with no tag item', async () => {
      h.tracks.forEach((track) => (track.fileAdopted = true));
      const id = await startMove(false);

      await retags.renamed(id, 'RENAMED', null);

      expect(run(id).status).toBe('COMPLETED');
      expect(items()).toHaveLength(0);
      expect(albumRow()).toMatchObject({
        libraryFolder: TO,
        compilation: false,
      });
      expect(filing.notifyFolder).toHaveBeenCalledTimes(2);
    });

    it('settles a worker restart through the done path without a second rewrite', async () => {
      const id = await startMove(false);
      await retags.claimRename(id);
      await retags.renamed(id, 'RENAMED', null);
      Object.assign(h.tracks[0], { filePath: `${TO}/changed-afterwards.flac` });

      await retags.claimRename(id).catch(() => undefined);
      await expect(retags.renamed(id, 'RENAMED', null)).resolves.toBe(true);

      expect(items()).toHaveLength(2);
      expect(h.track(h.tracks[0].id).filePath).toBe(
        `${TO}/changed-afterwards.flac`,
      );
    });

    it('links the track artists once the move marks the album a compilation', async () => {
      const linked = jest.fn().mockResolvedValue(undefined);
      retags.onCompilationMoved(linked);
      Object.assign(h.album, { compilation: false });
      const id = await startMove(true);

      await retags.renamed(id, 'RENAMED', null);
      await retags.renamed(id, 'RENAMED', null);

      expect(albumRow().compilation).toBe(true);
      expect(linked.mock.calls).toEqual([[h.album.id]]);
    });

    it('never fails the report when the artist linking throws', async () => {
      retags.onCompilationMoved(jest.fn().mockRejectedValue(new Error('down')));
      const id = await startMove(true);

      await expect(retags.renamed(id, 'RENAMED', null)).resolves.toBe(true);
      expect(albumRow().compilation).toBe(true);
    });
  });
});
