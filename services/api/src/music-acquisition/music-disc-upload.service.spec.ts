import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from './testing/music-harness';
import { seedMusicTorrentSource } from './testing/music-prisma.fake';

// This suite exists because a disc upload replaces one disc of a multi-disc album when its session
// closes, and every way that goes wrong is silent (Spec 172, REQ-5 REQ-9 REQ-11 REQ-12): a close
// that unwinds, cleans or reassigns a track of another disc deletes files the owner was happy with
// and shows nothing; a refused open or close that cancels or deletes first leaves the album
// half-replaced with the refusal on screen; two sessions returning each other lets a disc's files
// be scanned as the whole album's (or the reverse); and an album-wide replace that does not count
// or remove an open disc session either skips the warning or leaves a session whose files are later
// filed beside the new ones. The rows live in the in-memory Prisma fake, the queues are recording
// doubles and the downloads root is a real mkdtemp directory, because the folder removal is real.
describe('MusicUploadService, disc sessions', () => {
  let h: MusicHarness;
  let disc1: number[];
  let disc2: number[];

  beforeEach(async () => {
    h = await createMusicHarness();
    // tracks[0] is disc 1; tracks[1] and tracks[2] become disc 2
    Object.assign(h.tracks[1], { discNumber: 2, position: 1 });
    Object.assign(h.tracks[2], { discNumber: 2, position: 2 });
    disc1 = [h.tracks[0].id];
    disc2 = [h.tracks[1].id, h.tracks[2].id];
  });

  afterEach(() => h.cleanup());

  const openDisc = (disc = 2, force = false) =>
    h.uploads.start(h.album.id, disc, force, OWNER);
  const openAlbum = (force = false) =>
    h.uploads.start(h.album.id, null, force, OWNER);
  const sourceOf = (id: number) => h.prisma.rows('mediaSource', { id })[0];
  const upload = (session: { mediaSourceId: number }, name: string) =>
    h.writeDownloaded(join(sourceOf(session.mediaSourceId).downloadPath, name));
  const cleanItems = () => h.prisma.rows('musicAlbumCleanItem');
  const snapshotDisc1 = () => ({
    rows: h.prisma
      .rows('musicTrackDownload')
      .filter((row) => disc1.includes(row.trackId))
      .map((row) => ({ ...row })),
    filePath: h.track(disc1[0]).filePath,
    status: h.track(disc1[0]).status,
  });
  const seedOpenClean = (over: Record<string, unknown>, trackIds: number[]) => {
    const run = h.prisma.seed('musicAlbumClean', {
      albumId: h.album.id,
      status: 'RUNNING',
      removeAfter: false,
      switchAfter: false,
      replaceSourceId: null,
      ...over,
    });
    for (const trackId of trackIds)
      h.prisma.seed('musicAlbumCleanItem', {
        cleanId: run.id,
        trackId,
        relativePath: 'a.flac',
      });
    return run;
  };
  const expectNothingHappened = (before: { sources: number; runs: number }) => {
    expect(h.prisma.rows('mediaSource')).toHaveLength(before.sources);
    expect(h.prisma.rows('musicAlbumClean')).toHaveLength(before.runs);
    expect(h.queue.withdraw).not.toHaveBeenCalled();
    expect(h.queue.publishCancel).not.toHaveBeenCalled();
    expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
    expect(h.convertQueue.enqueueClean).not.toHaveBeenCalled();
  };

  describe('closing a disc session', () => {
    it('replaces disc 2 and leaves disc 1 rows, file, status and clean items untouched', async () => {
      h.track(disc1[0]).filePath = 'Music/A/1-01 Track 1.flac';
      h.track(disc2[0]).filePath = 'Music/A/2-01 Track 2.flac';
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const youtube = h.prisma.rows('mediaSource', {
        kind: 'YOUTUBE_MUSIC',
      })[0];
      const before = snapshotDisc1();
      const session = await openDisc(2, true);
      await upload(session, '01.flac');

      await h.uploads.finish(session.mediaSourceId, OWNER);

      expect(snapshotDisc1()).toEqual(before);
      expect(h.prisma.rows('mediaSource', { id: youtube.id })).toHaveLength(1);
      const [run] = h.prisma.rows('musicAlbumClean');
      expect(run.replaceSourceId).toBe(session.mediaSourceId);
      expect(cleanItems().map((item) => item.trackId)).toEqual([disc2[0]]);
      const fresh = h.prisma.rows('musicTrackDownload', {
        mediaSourceId: session.mediaSourceId,
        discardedAt: null,
      });
      expect(fresh.map((row) => row.trackId).sort()).toEqual([...disc2].sort());
      expect(
        h.prisma
          .rows('musicTrackDownload', { mediaSourceId: youtube.id })
          .filter((row) => disc2.includes(row.trackId))
          .every((row) => row.discardedAt !== null),
      ).toBe(true);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);
    });

    it('cancels only disc 2 work: a disc 1 download in flight is never withdrawn', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const session = await openDisc(2, true);
      await upload(session, '01.flac');
      const disc1Row = h.liveOf(disc1[0]);
      const disc2Row = h.liveOf(disc2[0]);

      await h.uploads.finish(session.mediaSourceId, OWNER);

      expect(h.queue.withdraw).toHaveBeenCalledWith(disc2Row.id);
      expect(h.queue.withdraw).not.toHaveBeenCalledWith(disc1Row.id);
      expect(h.liveOf(disc1[0]).id).toBe(disc1Row.id);
    });
  });

  describe('an album-wide replace over an open disc session', () => {
    it('counts the open disc session as work in flight, so the warning is asked', async () => {
      await openDisc(2);

      expect((await h.replacer.counts(h.album.id)).inFlight).toBe(true);
      expect(await rejectionKey(openAlbum())).toBe(
        ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED,
      );
    });

    it('does not count it for a replace scoped to a disc', async () => {
      await openDisc(2);

      expect((await h.replacer.counts(h.album.id, disc2)).inFlight).toBe(false);
    });

    it('removes the disc session and its uploaded files when the album session closes', async () => {
      const disc = await openDisc(2);
      await upload(disc, '01.flac');
      const folder = join(
        h.downloadsRoot,
        sourceOf(disc.mediaSourceId).downloadPath,
      );
      const album = await openAlbum(true);
      await upload(album, '01.flac');

      await h.uploads.finish(album.mediaSourceId, OWNER);

      expect(
        h.prisma.rows('mediaSource', { id: disc.mediaSourceId }),
      ).toHaveLength(0);
      expect(existsSync(folder)).toBe(false);
      expect(sourceOf(album.mediaSourceId).status).toBe('READY');
    });
  });

  describe('opening', () => {
    it('returns the same session when the disc is opened twice', async () => {
      const first = await openDisc(2);
      const second = await openDisc(2);

      expect(second).toEqual(first);
      expect(first.discNumber).toBe(2);
      expect(h.prisma.rows('mediaSource')).toHaveLength(1);
    });

    it('keeps one session per disc and never returns the album session for a disc, or the reverse', async () => {
      const two = await openDisc(2);
      const one = await openDisc(1);
      expect(await openDisc(2)).toEqual(two);
      const album = await openAlbum(true);

      expect(
        new Set([two.mediaSourceId, one.mediaSourceId, album.mediaSourceId])
          .size,
      ).toBe(3);
      expect(album.discNumber).toBeNull();
      expect(await openAlbum(true)).toEqual(album);
    });

    it('asks for the replacement warning for a disc holding a file, and not for the other disc', async () => {
      h.track(disc2[0]).filePath = 'Music/A/2-01.flac';

      expect(await rejectionKey(openDisc(2))).toBe(
        ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED,
      );
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
      await expect(openDisc(1)).resolves.toMatchObject({ discNumber: 1 });
      await expect(openDisc(2, true)).resolves.toMatchObject({ discNumber: 2 });
    });

    it('refuses a disc the album does not have', async () => {
      expect(await rejectionKey(openDisc(3))).toBe(
        ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND,
      );
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
    });

    it('refuses an album the caller does not own', async () => {
      expect(
        await rejectionKey(h.uploads.start(h.album.id, 2, false, STRANGER)),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    });

    it.each([
      [
        'a retag running',
        () =>
          h.prisma.seed('musicAlbumRetag', {
            albumId: h.album.id,
            status: 'RUNNING',
            requestedById: OWNER,
          }),
        ERROR_KEYS.MUSIC_RETAG_RUNNING,
      ],
      [
        'a clean touching the disc',
        () => seedOpenClean({}, [h.tracks[1].id]),
        ERROR_KEYS.MUSIC_CLEAN_RUNNING,
      ],
      [
        'a whole-album clean',
        () => seedOpenClean({ removeAfter: true }, [h.tracks[0].id]),
        ERROR_KEYS.MUSIC_CLEAN_RUNNING,
      ],
      [
        'a torrent source',
        () => seedMusicTorrentSource(h.prisma, h.album.id, [h.tracks[0].id]),
        ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE,
      ],
    ])(
      'is refused with %s and creates and cancels nothing',
      async (_n, arrange, key) => {
        arrange();
        const before = {
          sources: h.prisma.rows('mediaSource').length,
          runs: h.prisma.rows('musicAlbumClean').length,
        };

        expect(await rejectionKey(openDisc(2, true))).toBe(key);

        expectNothingHappened(before);
      },
    );

    it('is refused while an album upload session is open', async () => {
      await openAlbum();
      const before = { sources: 1, runs: 0 };

      expect(await rejectionKey(openDisc(2))).toBe(
        ERROR_KEYS.MUSIC_ALBUM_UPLOAD_OPEN,
      );

      expectNothingHappened(before);
    });

    it('is not blocked by a clean that touches only the other disc', async () => {
      seedOpenClean({}, [h.tracks[0].id]);

      await expect(openDisc(2)).resolves.toMatchObject({ discNumber: 2 });
    });
  });

  describe('a refused close', () => {
    const closing = async (youtube = true) => {
      h.track(disc2[0]).filePath = 'Music/A/2-01.flac';
      if (youtube) await h.acquisition.acquireAlbum(h.album.id, OWNER);
      h.queue.withdraw.mockClear();
      const session = await openDisc(2, true);
      await upload(session, '01.flac');
      return session;
    };

    it.each([
      [
        'a retag running',
        () =>
          h.prisma.seed('musicAlbumRetag', {
            albumId: h.album.id,
            status: 'RUNNING',
            requestedById: OWNER,
          }),
        ERROR_KEYS.MUSIC_RETAG_RUNNING,
      ],
      [
        'a clean touching the disc',
        () => seedOpenClean({}, [h.tracks[1].id]),
        ERROR_KEYS.MUSIC_CLEAN_RUNNING,
      ],
      [
        'a torrent source',
        () => seedMusicTorrentSource(h.prisma, h.album.id, [h.tracks[0].id]),
        ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE,
        false,
      ],
      [
        'an album upload session open',
        () =>
          h.prisma.seed('mediaSource', {
            kind: 'LOCAL_FOLDER',
            status: 'PENDING',
            musicAlbumId: h.album.id,
            musicTrackId: null,
            musicDiscNumber: null,
            downloadPath: 'imports/album',
          }),
        ERROR_KEYS.MUSIC_ALBUM_UPLOAD_OPEN,
      ],
    ])(
      'with %s cancels and deletes nothing and leaves the session PENDING',
      async (_n, arrange, key, youtube = true) => {
        const session = await closing(youtube);
        arrange();
        const before = {
          sources: h.prisma.rows('mediaSource').length,
          runs: h.prisma.rows('musicAlbumClean').length,
        };
        const rowsBefore = h.prisma
          .rows('musicTrackDownload')
          .map((row) => ({ ...row }));

        expect(
          await rejectionKey(h.uploads.finish(session.mediaSourceId, OWNER)),
        ).toBe(key);

        expectNothingHappened(before);
        expect(sourceOf(session.mediaSourceId).status).toBe('PENDING');
        expect(h.prisma.rows('musicTrackDownload')).toEqual(rowsBefore);
        expect(h.track(disc2[0]).filePath).toBe('Music/A/2-01.flac');
      },
    );

    it('is not refused by a clean that touches only disc 1', async () => {
      const session = await closing();
      seedOpenClean({}, [h.tracks[0].id]);

      await expect(
        h.uploads.finish(session.mediaSourceId, OWNER),
      ).resolves.toBeDefined();
      expect(sourceOf(session.mediaSourceId).status).toBe('READY');
    });
  });
});
