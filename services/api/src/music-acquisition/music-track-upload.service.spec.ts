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

// This suite exists because a one-track upload fails silently in four ways (Spec 170, REQ-5 REQ-8
// REQ-9 REQ-11 REQ-12): a start that checks the album-session conflict before the torrent or the
// retag/clean guard answers a misleading key, and one that skips the filed-track check lets a
// plain click replace a library file; a second start that keeps the abandoned session leaves a
// PENDING source that blocks the album forever; a close that lets a second file through converts
// two files for one track; a close on a filed track without the replace marker files over nothing
// and adopts the old file; and a close with the marker that enqueues the conversion at once and
// never opens the clean leaves the old file in the library. Rows live in the in-memory Prisma
// fake, the queues are recording doubles and the downloads root is a real mkdtemp directory.
describe('MusicTrackUploadService', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
  });

  afterEach(() => h.cleanup());

  const trackId = () => h.tracks[0].id;
  const start = (force = false, user = OWNER) =>
    h.trackUploads.start(trackId(), force, user);
  const sources = () =>
    h.prisma.rows('mediaSource', { musicTrackId: trackId() });
  const filed = () =>
    Object.assign(h.track(trackId()), {
      filePath: 'Music/A/01 Track 1.opus',
      status: 'COMPLETED',
    });
  const place = async (mediaSourceId: number, name: string) => {
    const source = h.prisma.rows('mediaSource', { id: mediaSourceId })[0];
    await h.writeDownloaded(join(source.downloadPath, name));
    return name;
  };

  describe('start', () => {
    it('opens one PENDING LOCAL_FOLDER source for the track and mints a ticket for it', async () => {
      const session = await start();

      const [source] = sources();
      expect(session).toMatchObject({
        mediaSourceId: source.id,
        trackId: trackId(),
        token: 'ticket-force-false',
      });
      expect(source).toMatchObject({
        kind: 'LOCAL_FOLDER',
        status: 'PENDING',
        musicAlbumId: h.album.id,
      });
      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(true);
      expect(h.tickets.mint).toHaveBeenCalledWith(
        OWNER,
        { mediaSourceId: source.id },
        false,
      );
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
    });

    it('refuses a stranger and a missing track with not_available, writing nothing', async () => {
      expect(await rejectionKey(start(false, STRANGER))).toBe(
        ERROR_KEYS.MUSIC_NOT_AVAILABLE,
      );
      expect(await rejectionKey(h.trackUploads.start(9999, false, OWNER))).toBe(
        ERROR_KEYS.MUSIC_NOT_AVAILABLE,
      );
      expect(sources()).toHaveLength(0);
    });

    it('refuses in the spec order: torrent, retag, clean, album session, filed track', async () => {
      filed();
      const album = h.album.id;
      const albumSession = h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'PENDING',
        musicAlbumId: album,
        downloadPath: 'imports/album-session',
      });
      const clean = h.prisma.seed('musicAlbumClean', { albumId: album });
      // Spec 172, REQ-16
      h.prisma.seed('musicAlbumCleanItem', {
        cleanId: clean.id,
        trackId: trackId(),
        relativePath: 'a.flac',
      });
      const retag = h.prisma.seed('musicAlbumRetag', {
        albumId: album,
        status: 'RUNNING',
        requestedById: OWNER,
      });
      const { source: torrent } = seedMusicTorrentSource(
        h.prisma,
        album,
        h.tracks.map((track) => track.id),
      );

      expect(await rejectionKey(start())).toBe(
        ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE,
      );
      torrent.status = 'COMPLETED';
      h.prisma
        .rows('musicTrackDownload')
        .forEach((row) => (row.discardedAt = new Date()));
      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
      retag.status = 'COMPLETED';
      expect(await rejectionKey(start())).toBe(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
      clean.status = 'COMPLETED';
      expect(await rejectionKey(start())).toBe(
        ERROR_KEYS.MUSIC_ALBUM_UPLOAD_OPEN,
      );
      albumSession.status = 'READY';
      expect(await rejectionKey(start())).toBe(
        ERROR_KEYS.MUSIC_TRACK_REPLACE_REQUIRED,
      );
      expect(sources()).toHaveLength(0);
      expect(h.tickets.mint).not.toHaveBeenCalled();

      await expect(start(true)).resolves.toMatchObject({ trackId: trackId() });
      expect(h.tickets.mint).toHaveBeenCalledWith(
        OWNER,
        expect.anything(),
        true,
      );
    });

    it('deletes the unfinished session of the same track and its folder, keeping other tracks sessions', async () => {
      const first = await start();
      const firstFolder = join(
        h.downloadsRoot,
        sources()[0].downloadPath as string,
      );
      const other = await h.trackUploads.start(h.tracks[1].id, false, OWNER);

      const second = await start();

      expect(second.mediaSourceId).not.toBe(first.mediaSourceId);
      expect(sources().map((source) => source.id)).toEqual([
        second.mediaSourceId,
      ]);
      expect(existsSync(firstFolder)).toBe(false);
      expect(
        h.prisma.rows('mediaSource', { id: other.mediaSourceId }),
      ).toHaveLength(1);
    });

    it('does not count an open track session as a torrent or as work in flight', async () => {
      await start();

      await expect(
        h.acquisition.acquireTrack(h.tracks[1].id, OWNER),
      ).resolves.toBeDefined();
    });
  });

  describe('close', () => {
    it('flips the source READY, writes one READY row with the uploaded path and enqueues one conversion', async () => {
      const session = await start();
      const name = await place(session.mediaSourceId, '01.mp3');

      await h.trackUploads.close(session.mediaSourceId, 'up-1', name, OWNER);

      const [source] = sources();
      expect(source.status).toBe('READY');
      const rows = h.prisma.rows('musicTrackDownload');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        mediaSourceId: source.id,
        trackId: trackId(),
        status: 'READY',
        relativePath: join(source.downloadPath, '01.mp3'),
        sourcePath: '01.mp3',
        audioContainer: 'mp3',
      });
      expect(h.convertQueue.enqueue.mock.calls).toEqual([[rows[0].id]]);
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
    });

    it('answers a second file with upload.session_not_open and converts only the first', async () => {
      const session = await start();
      const name = await place(session.mediaSourceId, '01.mp3');
      await h.trackUploads.close(session.mediaSourceId, 'up-1', name, OWNER);

      expect(
        await rejectionKey(
          h.trackUploads.close(session.mediaSourceId, 'up-2', '02.mp3', OWNER),
        ),
      ).toBe(ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN);

      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(1);
      expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(1);
    });

    it('supersedes the track rows in flight and leaves the other tracks alone', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const session = await start();
      const old = h.liveOf(trackId());
      const sibling = h.liveOf(h.tracks[1].id);
      const name = await place(session.mediaSourceId, '01.mp3');

      await h.trackUploads.close(session.mediaSourceId, 'up-1', name, OWNER);

      expect(old.discardedAt).toBeInstanceOf(Date);
      expect(sibling.discardedAt).toBeNull();
      expect(h.liveOf(trackId()).mediaSourceId).toBe(session.mediaSourceId);
    });

    it('with the replace marker on a filed track opens a one-track clean and enqueues no conversion before it', async () => {
      filed();
      Object.assign(h.track(h.tracks[1].id), { filePath: 'Music/A/02.opus' });
      h.tickets.isReplaceAuthorised.mockResolvedValue(true);
      const session = await start(true);
      const name = await place(session.mediaSourceId, '01.mp3');

      await h.trackUploads.close(session.mediaSourceId, 'up-1', name, OWNER);

      const [run] = h.prisma.rows('musicAlbumClean');
      expect(run).toMatchObject({ replaceSourceId: session.mediaSourceId });
      expect(
        h.prisma
          .rows('musicAlbumCleanItem', { cleanId: run.id })
          .map((item) => item.trackId),
      ).toEqual([trackId()]);
      expect(h.convertQueue.enqueueClean).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
      expect(h.liveOf(trackId()).status).toBe('READY');
    });

    it('without the marker on a filed track answers track_replace_required and puts the source back to PENDING', async () => {
      const session = await start();
      const name = await place(session.mediaSourceId, '01.mp3');
      filed();

      expect(
        await rejectionKey(
          h.trackUploads.close(session.mediaSourceId, 'up-1', name, OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_TRACK_REPLACE_REQUIRED);

      expect(sources()[0].status).toBe('PENDING');
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
    });
  });
});
