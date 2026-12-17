import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  createMusicHarness,
  errorKeyOf,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from './testing/music-harness';
import { seedMusicTorrentSource } from './testing/music-prisma.fake';
import { MusicReplaceService } from './music-replace.service';
import { MusicUploadResolver } from './music-upload.resolver';

// This suite exists because an album upload session replaces the album when it closes, and every
// way that goes wrong is silent (Spec 147, REQ-6 REQ-10 REQ-12 REQ-13): a session opened while one
// is already open leaves two folders and the second one's files are never scanned; a close that
// flips the source READY before it checks the folder, or before it checks for a running retag,
// leaves a session nobody can reopen and a scan with nothing to match; a close that skips the
// replace scans the new files over the old ones and files both; a close that enqueues the scan
// twice converts every track twice; and an open session that counts as work in flight makes the
// files modal warn about itself on every reopen. The rows live in the in-memory Prisma fake, the
// queues are recording doubles and the downloads root is a real mkdtemp directory, because the
// folder removal on Delete is a real recursive delete.
describe('MusicUploadService', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
  });

  afterEach(() => h.cleanup());

  const sessions = () =>
    h.prisma.rows('mediaSource', { musicAlbumId: h.album.id });
  const open = async (force = false) =>
    h.uploads.start(h.album.id, null, force, OWNER);
  const upload = async (session: { mediaSourceId: number }, name: string) => {
    const source = h.prisma.rows('mediaSource', {
      id: session.mediaSourceId,
    })[0];
    return h.writeDownloaded(join(source.downloadPath, name));
  };

  describe('start', () => {
    it('opens one PENDING LOCAL_FOLDER source with an empty folder and no rows', async () => {
      const session = await open();

      const [source] = sessions();
      expect(session).toEqual({
        mediaSourceId: source.id,
        albumId: h.album.id,
        discNumber: null,
      });
      expect(source).toMatchObject({ kind: 'LOCAL_FOLDER', status: 'PENDING' });
      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(true);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
    });

    it('returns the open session instead of opening a second one', async () => {
      const first = await open();
      const second = await open();

      expect(second).toEqual(first);
      expect(sessions()).toHaveLength(1);
    });

    it('refuses an album the caller does not own', async () => {
      expect(
        await rejectionKey(h.uploads.start(h.album.id, null, false, STRANGER)),
      ).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      expect(sessions()).toHaveLength(0);
    });

    it('asks for the replacement warning while the album holds files, opening nothing', async () => {
      h.track(h.tracks[0].id).filePath = 'Music/a.flac';

      expect(await rejectionKey(open())).toBe(
        ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED,
      );
      expect(sessions()).toHaveLength(0);

      await open(true);
      expect(sessions()).toHaveLength(1);
    });

    it('opens nothing and touches nothing in flight when accepted: the replace waits for the close', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const before = h.prisma.rows('musicTrackDownload').length;

      await open(true);

      expect(
        h.prisma.rows('mediaSource', { kind: 'YOUTUBE_MUSIC' }),
      ).toHaveLength(1);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(before);
      expect(h.queue.withdraw).not.toHaveBeenCalled();
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
    });
  });

  // Spec 170, REQ-5
  describe('beside a one-track upload session', () => {
    const trackSession = () =>
      h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'PENDING',
        musicAlbumId: h.album.id,
        musicTrackId: h.tracks[0].id,
        downloadPath: 'imports/track-session',
      });

    it('opens its own album session instead of reusing the track one', async () => {
      const track = trackSession();

      const session = await open();

      expect(session.mediaSourceId).not.toBe(track.id);
      expect(sessions()).toHaveLength(2);
    });

    it('refuses to close a track session as an album: the album would be replaced by one file', async () => {
      const track = trackSession();

      expect(await rejectionKey(h.uploads.finish(track.id, OWNER))).toBe(
        ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN,
      );
      expect(track.status).toBe('PENDING');
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
    });
  });

  // Spec 157, T007
  describe('enrichment priority', () => {
    it('prioritizes the album when the session is created, not when one is reused', async () => {
      await open();
      await open();

      expect(h.priority.prioritize).toHaveBeenCalledTimes(1);
      expect(h.priority.prioritize).toHaveBeenCalledWith(h.album.id);
    });

    it('never fails the session when the token throws', async () => {
      h.moduleRef.get.mockImplementation(() => {
        throw new Error('no provider');
      });

      await expect(open()).resolves.toMatchObject({ albumId: h.album.id });
    });
  });

  describe('finish', () => {
    it('refuses an empty folder with session_empty and leaves the session PENDING', async () => {
      const session = await open();

      expect(
        await rejectionKey(h.uploads.finish(session.mediaSourceId, OWNER)),
      ).toBe(ERROR_KEYS.UPLOAD_SESSION_EMPTY);

      expect(sessions()[0].status).toBe('PENDING');
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
    });

    it('does not count a non-audio file as an upload', async () => {
      const session = await open();
      await upload(session, 'cover.jpg');

      expect(
        await rejectionKey(h.uploads.finish(session.mediaSourceId, OWNER)),
      ).toBe(ERROR_KEYS.UPLOAD_SESSION_EMPTY);
    });

    it('is refused during a retag with the session open and nothing cancelled or deleted', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      h.track(h.tracks[0].id).filePath = 'Music/a.flac';
      const session = await open(true);
      await upload(session, '01.flac');
      h.prisma.seed('musicAlbumRetag', {
        albumId: h.album.id,
        status: 'RUNNING',
        requestedById: OWNER,
      });

      expect(
        await rejectionKey(h.uploads.finish(session.mediaSourceId, OWNER)),
      ).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);

      expect(
        h.prisma.rows('mediaSource', { id: session.mediaSourceId })[0].status,
      ).toBe('PENDING');
      expect(
        h.prisma.rows('mediaSource', { kind: 'YOUTUBE_MUSIC' }),
      ).toHaveLength(1);
      expect(h.queue.withdraw).not.toHaveBeenCalled();
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
    });

    it('readies the source, replaces the album and enqueues exactly one scan', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      h.track(h.tracks[0].id).filePath = 'Music/a.flac';
      const session = await open(true);
      await upload(session, '01.flac');
      await upload(session, 'album.cue');

      const album = await h.uploads.finish(session.mediaSourceId, OWNER);

      const [source] = h.prisma.rows('mediaSource', {
        id: session.mediaSourceId,
      });
      expect(source.status).toBe('READY');
      expect(album.id).toBe(h.album.id);
      expect(
        h.prisma.rows('mediaSource', { kind: 'YOUTUBE_MUSIC' }),
      ).toHaveLength(0);
      const rows = h.prisma.rows('musicTrackDownload', {
        mediaSourceId: source.id,
        discardedAt: null,
      });
      expect(
        rows.map((row) => [row.trackId, row.status, row.progress]),
      ).toEqual(h.tracks.map((track) => [track.id, 'DOWNLOADING', 1]));
      const [run] = h.prisma.rows('musicAlbumClean');
      expect(run).toMatchObject({
        albumId: h.album.id,
        removeAfter: false,
        replaceSourceId: source.id,
      });
      expect(
        h.prisma.rows('musicAlbumCleanItem', { cleanId: run.id }),
      ).toHaveLength(1);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledWith(source.id);
    });

    it('cannot be closed twice: the second close finds no open session', async () => {
      const session = await open();
      await upload(session, '01.flac');
      await h.uploads.finish(session.mediaSourceId, OWNER);

      expect(
        await rejectionKey(h.uploads.finish(session.mediaSourceId, OWNER)),
      ).toBe(ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN);
      expect(h.convertQueue.enqueueScan).toHaveBeenCalledTimes(1);
    });

    it('puts the session back to PENDING when the replace cannot unwind the old source', async () => {
      const { source: old } = seedMusicTorrentSource(
        h.prisma,
        h.album.id,
        h.tracks.map((track) => track.id),
      );
      const session = await open(true);
      await upload(session, '01.flac');
      h.torrent.remove.mockRejectedValueOnce(new Error('down'));

      await expect(
        h.uploads.finish(session.mediaSourceId, OWNER),
      ).rejects.toBeDefined();

      expect(
        h.prisma.rows('mediaSource', { id: session.mediaSourceId })[0].status,
      ).toBe('PENDING');
      expect(h.prisma.rows('mediaSource', { id: old.id })).toHaveLength(1);
      expect(h.convertQueue.enqueueScan).not.toHaveBeenCalled();
    });
  });

  describe('an open session in the album page and in /downloads', () => {
    it('does not count as work in flight, so the files modal never warns about itself', async () => {
      await open();
      const resolver = new MusicUploadResolver(h.uploads, h.replacer);

      expect(await resolver.acquisitionInFlight(h.album as never)).toBe(false);
      expect(await resolver.libraryFileCount(h.album as never)).toBe(0);
    });

    it('counts library files and a live row as what a replace would delete', async () => {
      h.track(h.tracks[0].id).filePath = 'Music/a.flac';
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const resolver = new MusicUploadResolver(h.uploads, h.replacer);

      expect(await resolver.libraryFileCount(h.album as never)).toBe(1);
      expect(await resolver.acquisitionInFlight(h.album as never)).toBe(true);
    });

    it('lists the row-less session, and Delete removes its folder leaving the album as it was', async () => {
      h.track(h.tracks[0].id).filePath = 'Music/a.flac';
      const session = await open(true);
      await upload(session, '01.flac');
      await upload(session, '02.flac');
      const [source] = sessions();

      const listed = await h.acquisition.downloadsForMusic(OWNER);
      expect(listed.map((row) => row.mediaSourceId)).toContain(source.id);

      await h.acquisition.delete(source.id, OWNER);

      expect(sessions()).toHaveLength(0);
      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(
        false,
      );
      expect(h.track(h.tracks[0].id).filePath).toBe('Music/a.flac');
      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
    });
  });

  it('answers a stranger closing the session with session_not_open', async () => {
    const session = await open();
    await upload(session, '01.flac');

    const failure = await h.uploads
      .finish(session.mediaSourceId, STRANGER)
      .catch((err: unknown) => err);

    expect(errorKeyOf(failure)).toBe(ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN);
  });
});
