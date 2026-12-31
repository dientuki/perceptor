import { Logger } from '@nestjs/common';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
  STRANGER,
} from './testing/music-harness';
import { MUSIC_YOUTUBE_HOLD_KEY } from '@/queue/music-youtube-hold.service';
import { seedMusicTorrentSource } from './testing/music-prisma.fake';

const VIDEO = 'dQw4w9WgXcQ';
const OTHER_VIDEO = 'oHg5SJYRHA0';

// This suite exists because the acquisition triggers and the correction fail as successful
// responses (Spec 126, REQ-2 REQ-6 REQ-11 AC-4 AC-6 AC-13 AC-14): a second "Descargar álbum" that
// opens a second source shows the album twice in /downloads and downloads every track twice; a
// trigger that re-queues a DOWNLOADED track spends a YouTube request for nothing; a correction
// that deletes the old file before the new one exists leaves a DOWNLOADED track with no file when
// the replacement fails; and a correction that keeps the old row live lets its late report
// overwrite the user's choice. The row controls fail the same way (Spec 126, REQ-8 REQ-9 REQ-10 AC-10
// AC-11 AC-12 AC-15): a Delete that leaves the album folder, or removes anything beside it, is invisible
// until the disk fills or the library loses a file; a Discard that keeps a superseded file leaves
// the track reading DOWNLOADED; an unwind that deletes rows after a failed cancel leaves a download
// running against a folder nothing points at. The rows are kept in an in-memory Prisma fake and files in a real
// mkdtemp downloads root, because what is under test is the sequence of rows and files, which a
// call-by-call mock would only restate. A music torrent source (Spec 131, REQ-11 REQ-13) is the same
// album source with a TORRENT_* kind: a reader that still means "music source" as `YOUTUBE_MUSIC`
// leaves it out of /downloads, answers source.not_found to its owner's Delete, lets the edition
// switch under it, and leaves it running with its folder on disk when the last owner removes the
// album.
describe('MusicAcquisitionService', () => {
  let h: MusicHarness;

  beforeEach(async () => {
    h = await createMusicHarness();
  });

  afterEach(() => h.cleanup());

  const sources = () =>
    h.prisma.rows('mediaSource', { musicAlbumId: h.album.id });

  describe('triggers', () => {
    it('opens one source with one queued row per track and enqueues each after commit', async () => {
      const download = await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(sources()).toHaveLength(1);
      expect(sources()[0]).toMatchObject({
        kind: 'YOUTUBE_MUSIC',
        downloadPath: join('music', String(h.album.id)),
      });
      expect(h.tracks.map((track) => h.liveOf(track.id).status)).toEqual([
        'QUEUED',
        'QUEUED',
        'QUEUED',
      ]);
      expect(h.queue.enqueue).toHaveBeenCalledTimes(3);
      expect(h.prisma.locks[0]).toEqual([
        'SELECT id FROM music_albums WHERE id = ? FOR UPDATE',
        h.album.id,
      ]);
      expect(download).toMatchObject({
        mediaSourceId: sources()[0].id,
        label: 'Soda Stereo — Canción animal',
        owned: true,
        status: 'QUEUED',
        jobs: [],
      });
      expect(download.musicTracks.map((child) => child.position)).toEqual([
        1, 2, 3,
      ]);
    });

    it('opens no second source and no new row when the album is pressed again', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const again = await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(sources()).toHaveLength(1);
      expect(again.mediaSourceId).toBe(sources()[0].id);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(3);
      expect(h.queue.enqueue).toHaveBeenCalledTimes(3);
    });

    it('adds a track to the album source that already exists instead of opening a second one', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      await h.acquisition.acquireTrack(h.tracks[1].id, OWNER);

      expect(sources()).toHaveLength(1);
      expect(h.liveOf(h.tracks[1].id).mediaSourceId).toBe(sources()[0].id);
      expect(h.liveOf(h.tracks[2].id)).toBeUndefined();
    });

    it('leaves a downloaded track alone and re-acquires a failed one on a fresh row', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const [done, failed] = h.tracks.map((track) => h.liveOf(track.id));
      Object.assign(done, {
        status: 'READY',
        relativePath: 'music/x/1-1.webm',
      });
      Object.assign(failed, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
        retryable: true,
      });
      h.track(h.tracks[1].id).youtubeVideoId = VIDEO;

      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(h.downloadsOf(h.tracks[0].id)).toHaveLength(1);
      expect(failed.discardedAt).toBeInstanceOf(Date);
      expect(h.liveOf(h.tracks[1].id)).toMatchObject({
        status: 'QUEUED',
        videoId: null,
      });
      expect(h.track(h.tracks[1].id).youtubeVideoId).toBeNull();
    });

    it('keeps the hand-picked video when a failed track is acquired again', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      Object.assign(h.liveOf(h.tracks[0].id), {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_VIDEO_UNAVAILABLE,
      });
      Object.assign(h.track(h.tracks[0].id), {
        youtubeVideoId: VIDEO,
        youtubeChosenByUser: true,
      });

      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);

      expect(h.liveOf(h.tracks[0].id)).toMatchObject({
        status: 'QUEUED',
        videoId: VIDEO,
      });
      expect(h.track(h.tracks[0].id).youtubeVideoId).toBe(VIDEO);
    });

    it('does not re-acquire a track whose failed replacement still holds the old file', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const old = h.liveOf(h.tracks[0].id);
      Object.assign(old, {
        status: 'READY',
        relativePath: 'music/1/1-1.webm',
        discardedAt: new Date(),
      });
      h.prisma.seed('musicTrackDownload', {
        mediaSourceId: old.mediaSourceId,
        trackId: h.tracks[0].id,
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_VIDEO_UNAVAILABLE,
      });

      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);

      expect(h.downloadsOf(h.tracks[0].id)).toHaveLength(2);
      expect(h.queue.enqueue).toHaveBeenCalledTimes(1);
    });

    it('releases the YouTube hold on the next trigger', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const held = h.liveOf(h.tracks[0].id);
      Object.assign(held, {
        status: 'PAUSED',
        errorKey: ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
      });
      sources()[0].errorKey = ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED;
      h.queue.enqueue.mockClear();

      await h.acquisition.acquireTrack(h.tracks[1].id, OWNER);

      expect(held).toMatchObject({ status: 'QUEUED', errorKey: null });
      expect(sources()[0].errorKey).toBeNull();
      expect(h.queue.enqueue).toHaveBeenCalledWith(held.id);
    });

    // Spec 149, REQ-6
    it('starts a fresh block count when it releases rows from the manual hold', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      Object.assign(h.liveOf(h.tracks[0].id), {
        status: 'PAUSED',
        errorKey: ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
      });
      await h.hold.record(new Date());

      await expect(h.acquisition.releaseHold()).resolves.toBe(1);

      expect(await h.redis.get(MUSIC_YOUTUBE_HOLD_KEY)).toBeNull();
    });

    // Spec 149, REQ-5 AC-10
    it('does not end an automatic wait when another track is acquired during it', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      await h.hold.record(new Date());

      await h.acquisition.acquireTrack(h.tracks[1].id, OWNER);

      expect(await h.hold.active(new Date())).toBe(true);
      expect(h.liveOf(h.tracks[1].id).status).toBe('QUEUED');
    });

    it('acquires every album of the artist the caller holds and reports only those with something to do', async () => {
      const second = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Signos',
      });
      h.prisma.seed('musicTrack', {
        albumId: second.id,
        discNumber: 1,
        position: 1,
        title: 'Signos',
      });
      h.prisma.seed('userMusicAlbum', { userId: OWNER, albumId: second.id });
      const foreign = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Not mine',
      });
      h.prisma.seed('musicTrack', {
        albumId: foreign.id,
        discNumber: 1,
        position: 1,
        title: 'X',
      });

      const first = await h.acquisition.acquireArtist(h.artist.id, OWNER);
      const again = await h.acquisition.acquireArtist(h.artist.id, OWNER);

      expect(first.map((download) => download.musicAlbumId).sort()).toEqual(
        [h.album.id, second.id].sort(),
      );
      expect(again).toEqual([]);
      expect(
        h.prisma.rows('mediaSource', { musicAlbumId: foreign.id }),
      ).toHaveLength(0);
    });
  });

  // Spec 157, T007: without this a new acquisition leaves its album waiting
  // behind the enrichment queue with no error anywhere.
  describe('enrichment priority', () => {
    it('prioritizes the album once rows were created', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(h.priority.prioritize).toHaveBeenCalledWith(h.album.id);
    });

    it('never fails the acquisition when the token throws', async () => {
      h.priority.prioritize.mockImplementation(() => {
        throw new Error('boom');
      });

      await expect(
        h.acquisition.acquireAlbum(h.album.id, OWNER),
      ).resolves.toBeDefined();
      expect(sources()).toHaveLength(1);
    });
  });

  describe('refusals', () => {
    it('refuses every trigger and the correction with type_disabled while music is off, writing nothing', async () => {
      h.settings.music_enabled = 'false';

      for (const call of [
        h.acquisition.acquireAlbum(h.album.id, OWNER),
        h.acquisition.acquireTrack(h.tracks[0].id, OWNER),
        h.acquisition.acquireArtist(h.artist.id, OWNER),
        h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER),
        h.acquisition.candidates(h.tracks[0].id, OWNER),
      ]) {
        expect(await rejectionKey(call)).toBe(ERROR_KEYS.MEDIA_TYPE_DISABLED);
      }
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
    });

    it('refuses a caller who does not hold the album, and an unknown id, with not_available', async () => {
      for (const call of [
        h.acquisition.acquireAlbum(h.album.id, STRANGER),
        h.acquisition.acquireTrack(h.tracks[0].id, STRANGER),
        h.acquisition.acquireArtist(h.artist.id, STRANGER),
        h.acquisition.setYoutube(h.tracks[0].id, VIDEO, STRANGER),
        h.acquisition.candidates(h.tracks[0].id, STRANGER),
        h.acquisition.acquireAlbum(9999, OWNER),
        h.acquisition.acquireTrack(9999, OWNER),
      ]) {
        expect(await rejectionKey(call)).toBe(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
      }
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
    });

    it('refuses a link that carries no YouTube video with invalid_youtube_link', async () => {
      h.track(h.tracks[0].id).youtubeVideoId = VIDEO;
      expect(
        await rejectionKey(
          h.acquisition.setYoutube(
            h.tracks[0].id,
            'https://example.com/x',
            OWNER,
          ),
        ),
      ).toBe(ERROR_KEYS.MUSIC_INVALID_YOUTUBE_LINK);
      expect(h.track(h.tracks[0].id).youtubeVideoId).toBe(VIDEO);
    });

    it('accepts a link on a track nothing has matched yet', async () => {
      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);
      expect(h.track(h.tracks[0].id).youtubeVideoId).toBe(VIDEO);
      expect(h.downloadsOf(h.tracks[0].id)).toHaveLength(1);
    });
  });

  describe('correction', () => {
    it('queues the chosen video on a new row and leaves the old file on disk', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const old = h.liveOf(h.tracks[0].id);
      const oldPath = await h.writeDownloaded(
        join('music', String(h.album.id), '1-1.webm'),
      );
      Object.assign(old, {
        status: 'READY',
        relativePath: join('music', String(h.album.id), '1-1.webm'),
        videoId: OTHER_VIDEO,
      });
      h.track(h.tracks[0].id).youtubeVideoId = OTHER_VIDEO;
      h.queue.enqueue.mockClear();

      const track = await h.acquisition.setYoutube(
        h.tracks[0].id,
        `https://music.youtube.com/watch?v=${VIDEO}`,
        OWNER,
      );

      expect(existsSync(oldPath)).toBe(true);
      expect(old.discardedAt).toBeInstanceOf(Date);
      expect(old.relativePath).not.toBeNull();
      const fresh = h.liveOf(h.tracks[0].id);
      expect(fresh).toMatchObject({
        status: 'QUEUED',
        videoId: VIDEO,
        mediaSourceId: old.mediaSourceId,
      });
      expect(h.queue.enqueue).toHaveBeenCalledWith(fresh.id);
      expect(track).toMatchObject({
        youtubeVideoId: VIDEO,
        youtubeChosenByUser: true,
        status: 'QUEUED',
      });
    });

    // Spec 170, REQ-9
    describe('on a track that holds a library file', () => {
      const file = () => {
        Object.assign(h.track(h.tracks[0].id), {
          filePath: 'Music/A/01 Track 1.opus',
          status: 'COMPLETED',
        });
      };

      it('refuses without force with track_replace_required and writes nothing', async () => {
        file();

        expect(
          await rejectionKey(
            h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER),
          ),
        ).toBe(ERROR_KEYS.MUSIC_TRACK_REPLACE_REQUIRED);

        expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
        expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
        expect(h.track(h.tracks[0].id).youtubeVideoId).toBeNull();
        expect(h.queue.enqueue).not.toHaveBeenCalled();
      });

      it('with force creates the row and a clean of that track alone, enqueued after commit', async () => {
        file();
        Object.assign(h.track(h.tracks[1].id), {
          filePath: 'Music/A/02 Track 2.opus',
        });

        await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER, true);

        const row = h.liveOf(h.tracks[0].id);
        expect(row).toMatchObject({ status: 'QUEUED', videoId: VIDEO });
        const run = h.prisma.rows('musicAlbumClean')[0];
        expect(run).toMatchObject({
          replaceSourceId: row.mediaSourceId,
          removeAfter: false,
        });
        const items = h.prisma.rows('musicAlbumCleanItem');
        expect(items.map((item) => item.trackId)).toEqual([h.tracks[0].id]);
        expect(h.convertQueue.enqueueClean).toHaveBeenCalledWith(items[0].id);
      });
    });

    it('leaves a track with no library file unchanged by force', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      h.track(h.tracks[0].id).youtubeVideoId = OTHER_VIDEO;

      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER, true);

      expect(h.prisma.rows('musicAlbumClean')).toHaveLength(0);
      expect(h.convertQueue.enqueueClean).not.toHaveBeenCalled();
      expect(h.liveOf(h.tracks[0].id)).toMatchObject({ videoId: VIDEO });
    });

    it('cancels the old row when it is still downloading', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const old = h.liveOf(h.tracks[0].id);
      old.status = 'DOWNLOADING';
      h.track(h.tracks[0].id).status = 'DOWNLOADING';

      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);

      expect(h.queue.publishCancel).toHaveBeenCalledWith(old.id);
      expect(
        h.prisma.rows('musicTrackDownload', {
          trackId: h.tracks[0].id,
          discardedAt: null,
        }),
      ).toHaveLength(1);
    });

    it('lists the kept candidates with the current one selected', async () => {
      h.prisma.seed('musicTrackCandidate', {
        trackId: h.tracks[0].id,
        videoId: OTHER_VIDEO,
        title: 'b',
        kind: 'VIDEO',
        score: 0.4,
        passed: false,
      });
      h.prisma.seed('musicTrackCandidate', {
        trackId: h.tracks[0].id,
        videoId: VIDEO,
        title: 'a',
        kind: 'SONG',
        score: 0.9,
        passed: true,
      });
      h.track(h.tracks[0].id).youtubeVideoId = VIDEO;

      const candidates = await h.acquisition.candidates(h.tracks[0].id, OWNER);

      expect(
        candidates.map((candidate) => [candidate.videoId, candidate.selected]),
      ).toEqual([
        [VIDEO, true],
        [OTHER_VIDEO, false],
      ]);
      expect(candidates[0].watchUrl).toBe(
        `https://music.youtube.com/watch?v=${VIDEO}`,
      );
    });
  });

  describe('row controls', () => {
    const albumDir = () => join('music', String(h.album.id));
    const sourceId = () => sources()[0].id;

    it('Delete removes exactly the album folder, every row, and returns each track to MISSING', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const [done, running, queued] = h.tracks.map((track) =>
        h.liveOf(track.id),
      );
      await h.writeDownloaded(join(albumDir(), `${done.id}.webm`));
      await h.writeDownloaded(join(albumDir(), `${running.id}.webm.part`));
      Object.assign(done, {
        status: 'READY',
        relativePath: join(albumDir(), `${done.id}.webm`),
      });
      running.status = 'DOWNLOADING';
      const sibling = join(
        h.downloadsRoot,
        'music',
        `${h.album.id}0`,
        'keep.webm',
      );
      await mkdir(join(h.downloadsRoot, 'music', `${h.album.id}0`), {
        recursive: true,
      });
      await writeFile(sibling, 'other album');
      const loose = join(h.downloadsRoot, 'movie.mkv');
      await writeFile(loose, 'film');
      await h.titleStatus.recomputeMusicAlbum(h.album.id);

      await expect(h.acquisition.delete(sourceId(), OWNER)).resolves.toBe(true);

      expect(existsSync(join(h.downloadsRoot, albumDir()))).toBe(false);
      expect(existsSync(sibling)).toBe(true);
      expect(existsSync(loose)).toBe(true);
      expect(existsSync(join(h.downloadsRoot, 'music'))).toBe(true);
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(h.queue.publishCancel).toHaveBeenCalledWith(running.id);
      expect(h.queue.withdraw).toHaveBeenCalledWith(queued.id);
      expect(h.tracks.map((track) => h.track(track.id).status)).toEqual([
        'MISSING',
        'MISSING',
        'MISSING',
      ]);
      expect(h.prisma.rows('musicAlbum', { id: h.album.id })[0].status).toBe(
        'MISSING',
      );
    });

    it('Delete answers source.not_found to a caller who does not hold the album, and touches nothing', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const file = await h.writeDownloaded(join(albumDir(), 'x.webm'));

      expect(
        await rejectionKey(h.acquisition.delete(sourceId(), STRANGER)),
      ).toBe(ERROR_KEYS.SOURCE_NOT_FOUND);
      expect(existsSync(file)).toBe(true);
      expect(sources()).toHaveLength(1);
    });

    it('Delete keeps working while music is off', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      h.settings.music_enabled = 'false';

      await expect(h.acquisition.delete(sourceId(), OWNER)).resolves.toBe(true);
      expect(sources()).toHaveLength(0);
    });

    it('an unwind whose cancel cannot reach the queue deletes no row and no file', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const file = await h.writeDownloaded(join(albumDir(), 'x.webm'));
      h.queue.withdraw.mockRejectedValue(new Error('redis down'));

      await expect(h.acquisition.unwindForAlbums([h.album.id])).rejects.toThrow(
        'redis down',
      );
      expect(existsSync(file)).toBe(true);
      expect(sources()).toHaveLength(1);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(3);
    });

    it('Stop cancels the running track, holds the queued ones, and Start queues them again', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const [running, queued, done] = h.tracks.map((track) =>
        h.liveOf(track.id),
      );
      running.status = 'DOWNLOADING';
      Object.assign(done, {
        status: 'READY',
        relativePath: join(albumDir(), 'd.webm'),
        convertedAt: new Date(),
      });

      const stopped = await h.acquisition.stop(sourceId(), OWNER);

      expect(h.queue.publishCancel).toHaveBeenCalledWith(running.id);
      expect(h.queue.withdraw).toHaveBeenCalledWith(queued.id);
      expect([running.status, queued.status, done.status]).toEqual([
        'PAUSED',
        'PAUSED',
        'READY',
      ]);
      expect(stopped.status).toBe('PAUSED');

      h.queue.enqueue.mockClear();
      const started = await h.acquisition.start(sourceId(), OWNER);

      expect([running.status, queued.status, done.status]).toEqual([
        'QUEUED',
        'QUEUED',
        'READY',
      ]);
      expect(h.queue.enqueue.mock.calls.map(([id]) => id).sort()).toEqual(
        [running.id, queued.id].sort(),
      );
      expect(started.status).toBe('QUEUED');
    });

    it('Start leaves the rows held while music is off', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      await h.acquisition.stop(sourceId(), OWNER);
      h.settings.music_enabled = 'false';
      h.queue.enqueue.mockClear();

      await h.acquisition.start(sourceId(), OWNER);

      expect(h.tracks.map((track) => h.liveOf(track.id).status)).toEqual([
        'PAUSED',
        'PAUSED',
        'PAUSED',
      ]);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    });

    it('Discard deletes the track file and the superseded one, nulls their paths, and leaves the others', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const [old, other] = h.tracks.map((track) => h.liveOf(track.id));
      const oldPath = await h.writeDownloaded(
        join(albumDir(), `${old.id}.webm`),
      );
      const otherPath = await h.writeDownloaded(
        join(albumDir(), `${other.id}.webm`),
      );
      Object.assign(old, {
        status: 'READY',
        relativePath: join(albumDir(), `${old.id}.webm`),
        discardedAt: new Date(),
        audioCodec: 'opus',
      });
      Object.assign(other, {
        status: 'READY',
        relativePath: join(albumDir(), `${other.id}.webm`),
        convertedAt: new Date(),
      });
      const replacement = h.prisma.seed('musicTrackDownload', {
        mediaSourceId: sourceId(),
        trackId: h.tracks[0].id,
        status: 'READY',
      });
      const replacementPath = await h.writeDownloaded(
        join(albumDir(), `${replacement.id}.m4a`),
      );
      replacement.relativePath = join(albumDir(), `${replacement.id}.m4a`);
      await h.titleStatus.recomputeMusicAlbum(h.album.id);

      const download = await h.acquisition.discard(replacement.id, OWNER);

      expect(existsSync(oldPath)).toBe(false);
      expect(existsSync(replacementPath)).toBe(false);
      expect(existsSync(otherPath)).toBe(true);
      expect([
        old.relativePath,
        old.audioCodec,
        replacement.relativePath,
      ]).toEqual([null, null, null]);
      expect(replacement.discardedAt).toBeInstanceOf(Date);
      expect(h.track(h.tracks[0].id).status).toBe('MISSING');
      expect(h.track(h.tracks[1].id).status).toBe('DOWNLOADED');
      expect(download.musicTracks.map((child) => child.trackId)).toEqual([
        h.tracks[1].id,
        h.tracks[2].id,
      ]);
      expect(await readdir(join(h.downloadsRoot, albumDir()))).toEqual([
        `${other.id}.webm`,
      ]);
    });

    it('Discard cancels a running download and answers source.not_found the second time', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const row = h.liveOf(h.tracks[0].id);
      row.status = 'DOWNLOADING';
      h.settings.music_enabled = 'false';

      await h.acquisition.discard(row.id, OWNER);

      expect(h.queue.publishCancel).toHaveBeenCalledWith(row.id);
      expect(await rejectionKey(h.acquisition.discard(row.id, OWNER))).toBe(
        ERROR_KEYS.SOURCE_NOT_FOUND,
      );
      expect(await rejectionKey(h.acquisition.discard(9999, OWNER))).toBe(
        ERROR_KEYS.SOURCE_NOT_FOUND,
      );
    });

    it('Retry queues a retryable failure on a fresh row and re-matches an automatic pick', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const failed = h.liveOf(h.tracks[0].id);
      Object.assign(failed, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
        retryable: true,
        videoId: VIDEO,
      });
      h.track(h.tracks[0].id).youtubeVideoId = VIDEO;
      h.queue.enqueue.mockClear();

      const download = await h.acquisition.retry(failed.id, OWNER);

      const fresh = h.liveOf(h.tracks[0].id);
      expect(failed.discardedAt).toBeInstanceOf(Date);
      expect(fresh).toMatchObject({
        status: 'QUEUED',
        videoId: null,
        mediaSourceId: failed.mediaSourceId,
      });
      expect(h.track(h.tracks[0].id).youtubeVideoId).toBeNull();
      expect(h.queue.enqueue).toHaveBeenCalledWith(fresh.id);
      expect(download.musicTracks.map((child) => child.id)).toEqual([fresh.id]);
    });

    it('Retry keeps a hand-picked video and does nothing for a failure that is not retryable', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const failed = h.liveOf(h.tracks[0].id);
      Object.assign(failed, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_INTERRUPTED,
        retryable: true,
      });
      Object.assign(h.track(h.tracks[0].id), {
        youtubeVideoId: VIDEO,
        youtubeChosenByUser: true,
      });

      await h.acquisition.retry(failed.id, OWNER);
      const fresh = h.liveOf(h.tracks[0].id);
      expect(fresh.videoId).toBe(VIDEO);

      Object.assign(fresh, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_NO_MATCH,
        retryable: false,
      });
      h.queue.enqueue.mockClear();
      await h.acquisition.retry(fresh.id, OWNER);
      expect(h.liveOf(h.tracks[0].id).id).toBe(fresh.id);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    });

    it('Retry is refused while music is off, and for a stranger or an unknown id', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const row = h.liveOf(h.tracks[0].id);

      expect(await rejectionKey(h.acquisition.retry(row.id, STRANGER))).toBe(
        ERROR_KEYS.SOURCE_NOT_FOUND,
      );
      expect(await rejectionKey(h.acquisition.retry(9999, OWNER))).toBe(
        ERROR_KEYS.SOURCE_NOT_FOUND,
      );
      h.settings.music_enabled = 'false';
      expect(await rejectionKey(h.acquisition.retry(row.id, OWNER))).toBe(
        ERROR_KEYS.MEDIA_TYPE_DISABLED,
      );
    });
  });

  // Spec 127, REQ-10 REQ-11 REQ-12 AC-6 AC-7: a Retry that re-downloads a convert_failed track spends a
  // YouTube request the user never asked for; a Discard, Delete or correction that only stops
  // downloads leaves a conversion running that writes an .opus into a folder just cleaned, which
  // nothing ever deletes; a Stop that withdraws a conversion leaves a track in ENCODING forever.
  describe('conversion controls', () => {
    const albumDir = () => join('music', String(h.album.id));
    const sourceId = () => sources()[0].id;

    const downloaded = async (trackIndex: number, started: boolean) => {
      const row = h.liveOf(h.tracks[trackIndex].id);
      const relativePath = join(albumDir(), `${row.id}.webm`);
      const input = await h.writeDownloaded(relativePath);
      const scratch = await h.writeDownloaded(
        `${relativePath}.convert.part`,
        'partial',
      );
      Object.assign(row, {
        status: 'READY',
        relativePath,
        convertStartedAt: started ? new Date() : null,
      });
      await h.titleStatus.recomputeMusicAlbum(h.album.id);
      return { row, input, scratch };
    };

    it('Retry on convert_failed converts again in place, on the convert queue, with no download', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row, input } = await downloaded(0, false);
      Object.assign(row, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_CONVERT_FAILED,
        retryable: true,
        convertOrphanCount: 1,
      });
      h.settings.music_enabled = 'false';
      h.queue.enqueue.mockClear();

      await h.acquisition.retry(row.id, OWNER);

      expect(h.downloadsOf(h.tracks[0].id)).toHaveLength(1);
      expect(row).toMatchObject({
        status: 'READY',
        errorKey: null,
        convertedAt: null,
        convertStartedAt: null,
        convertOrphanCount: 0,
        discardedAt: null,
        relativePath: join(albumDir(), `${row.id}.webm`),
      });
      expect(existsSync(input)).toBe(true);
      expect(h.convertQueue.enqueue).toHaveBeenCalledWith(row.id);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
      expect(h.track(h.tracks[0].id).status).toBe('ENCODING');
    });

    it('Retry on convert_interrupted converts again, and on convert_unreadable downloads again', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row } = await downloaded(0, false);
      Object.assign(row, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_CONVERT_INTERRUPTED,
        retryable: true,
      });

      await h.acquisition.retry(row.id, OWNER);
      expect(h.convertQueue.enqueue).toHaveBeenCalledWith(row.id);

      Object.assign(row, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_CONVERT_UNREADABLE,
        retryable: true,
      });
      h.convertQueue.enqueue.mockClear();
      h.queue.enqueue.mockClear();

      await h.acquisition.retry(row.id, OWNER);

      const fresh = h.liveOf(h.tracks[0].id);
      expect(row.discardedAt).toBeInstanceOf(Date);
      expect(fresh).toMatchObject({ status: 'QUEUED', relativePath: null });
      expect(h.queue.enqueue).toHaveBeenCalledWith(fresh.id);
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
    });

    // Spec 170, REQ-13
    it('Retry on a row of a track upload never downloads from YouTube, whatever the error', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row } = await downloaded(0, false);
      h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: 'READY',
        musicAlbumId: h.album.id,
        musicTrackId: h.tracks[0].id,
        downloadPath: 'imports/one',
      });
      const upload = h.prisma.rows('mediaSource', {
        musicTrackId: h.tracks[0].id,
      })[0];
      Object.assign(row, {
        mediaSourceId: upload.id,
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_CONVERT_UNREADABLE,
        retryable: true,
      });
      h.queue.enqueue.mockClear();
      h.convertQueue.enqueue.mockClear();

      await h.acquisition.retry(row.id, OWNER);

      expect(h.queue.enqueue).not.toHaveBeenCalled();
      expect(row.discardedAt).toBeNull();
      expect(h.downloadsOf(h.tracks[0].id)).toHaveLength(1);
    });

    it('Discard cancels a running conversion and deletes its scratch with the downloaded file', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row, input, scratch } = await downloaded(0, true);

      await h.acquisition.discard(row.id, OWNER);

      expect(h.convertQueue.publishCancel).toHaveBeenCalledWith(row.id);
      expect(h.convertQueue.withdraw).not.toHaveBeenCalled();
      expect(existsSync(scratch)).toBe(false);
      expect(existsSync(input)).toBe(false);
      expect(h.track(h.tracks[0].id).status).toBe('MISSING');
    });

    it('Discard withdraws a conversion still waiting in the queue', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row, scratch } = await downloaded(0, false);

      await h.acquisition.discard(row.id, OWNER);

      expect(h.convertQueue.withdraw).toHaveBeenCalledWith(row.id);
      expect(h.convertQueue.publishCancel).not.toHaveBeenCalled();
      expect(existsSync(scratch)).toBe(false);
    });

    it('Delete cancels the running conversion and withdraws the waiting one before removing the folder', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const running = await downloaded(0, true);
      const waiting = await downloaded(1, false);

      await h.acquisition.delete(sourceId(), OWNER);

      expect(h.convertQueue.publishCancel).toHaveBeenCalledWith(running.row.id);
      expect(h.convertQueue.withdraw).toHaveBeenCalledWith(waiting.row.id);
      expect(existsSync(join(h.downloadsRoot, albumDir()))).toBe(false);
      expect(h.tracks.map((track) => h.track(track.id).status)).toEqual([
        'MISSING',
        'MISSING',
        'MISSING',
      ]);
    });

    it('an unwind whose conversion cancel cannot reach Redis deletes no row and no file', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { input } = await downloaded(0, true);
      h.convertQueue.publishCancel.mockRejectedValue(new Error('redis down'));

      await expect(h.acquisition.unwindForAlbums([h.album.id])).rejects.toThrow(
        'redis down',
      );
      expect(existsSync(input)).toBe(true);
      expect(sources()).toHaveLength(1);
    });

    it('a correction stops the pending conversion of the row it supersedes and keeps its file', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row, input, scratch } = await downloaded(0, true);
      h.track(h.tracks[0].id).youtubeVideoId = OTHER_VIDEO;

      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);

      expect(row.discardedAt).toBeInstanceOf(Date);
      expect(h.convertQueue.publishCancel).toHaveBeenCalledWith(row.id);
      expect(existsSync(scratch)).toBe(false);
      expect(existsSync(input)).toBe(true);
    });

    it('a correction leaves a converted row alone', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row, scratch } = await downloaded(0, false);
      row.convertedAt = new Date();
      h.track(h.tracks[0].id).youtubeVideoId = OTHER_VIDEO;

      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);

      expect(h.convertQueue.publishCancel).not.toHaveBeenCalled();
      expect(h.convertQueue.withdraw).not.toHaveBeenCalled();
      expect(existsSync(scratch)).toBe(true);
    });

    // Spec 143, REQ-2 REQ-4 REQ-5 NFR-3 NFR-4 NFR-5
    it('Stop pauses the running and the queued conversion, keeping their inputs', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const running = await downloaded(0, true);
      const waiting = await downloaded(1, false);

      await h.acquisition.stop(sourceId(), OWNER);

      for (const { row, input, scratch } of [running, waiting]) {
        expect(row).toMatchObject({
          status: 'PAUSED',
          progress: 0,
          errorKey: null,
          convertStartedAt: null,
        });
        expect(existsSync(input)).toBe(true);
        expect(existsSync(scratch)).toBe(false);
      }
      expect(h.convertQueue.publishCancel.mock.calls).toEqual([
        [running.row.id],
      ]);
      expect(h.convertQueue.withdraw.mock.calls).toEqual([[waiting.row.id]]);
      expect(h.track(h.tracks[0].id).status).toBe('PAUSED');
    });

    it('Stop leaves a converted track waiting to be filed alone', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const { row, scratch } = await downloaded(0, false);
      row.convertedAt = new Date();

      await h.acquisition.stop(sourceId(), OWNER);

      expect(row.status).toBe('READY');
      expect(existsSync(scratch)).toBe(true);
      expect(h.convertQueue.withdraw).not.toHaveBeenCalled();
      expect(h.convertQueue.publishCancel).not.toHaveBeenCalled();
    });

    it('Play converts a paused conversion again without downloading it', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row } = await downloaded(0, true);
      await h.acquisition.stop(sourceId(), OWNER);
      h.queue.enqueue.mockClear();

      await h.acquisition.start(sourceId(), OWNER);

      expect(row).toMatchObject({
        status: 'READY',
        convertedAt: null,
        convertStartedAt: null,
        relativePath: join(albumDir(), `${row.id}.webm`),
      });
      expect(h.convertQueue.enqueue.mock.calls).toEqual([[row.id]]);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
      expect(h.track(h.tracks[0].id).status).toBe('ENCODING');
    });

    it('Play downloads again only the tracks stopped before their download finished', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const { row } = await downloaded(0, false);
      const others = [1, 2].map((index) => h.liveOf(h.tracks[index].id));
      await h.acquisition.stop(sourceId(), OWNER);
      h.queue.enqueue.mockClear();

      await h.acquisition.start(sourceId(), OWNER);

      expect(others.map((other) => other.status)).toEqual(['QUEUED', 'QUEUED']);
      expect(h.queue.enqueue.mock.calls).toEqual(
        others.map((other) => [other.id]),
      );
      expect(row.status).toBe('READY');
      expect(h.convertQueue.enqueue.mock.calls).toEqual([[row.id]]);
    });

    it('Play while music is disabled leaves a paused conversion PAUSED', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row } = await downloaded(0, false);
      await h.acquisition.stop(sourceId(), OWNER);
      h.settings.music_enabled = 'false';

      await h.acquisition.start(sourceId(), OWNER);

      expect(row.status).toBe('PAUSED');
      expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
    });

    it('Stop still pauses the track when the cancel cannot reach Redis', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row } = await downloaded(0, true);
      h.convertQueue.publishCancel.mockRejectedValue(new Error('redis down'));
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      await h.acquisition.stop(sourceId(), OWNER);

      expect(row.status).toBe('PAUSED');
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('redis down'));
      warn.mockRestore();
    });
  });

  // Spec 128, REQ-10 REQ-13 REQ-14 AC-8 AC-9 AC-14: a trigger that downloads a track the hand-kept
  // library already holds spends a YouTube request and later files a second copy beside it; a symlink
  // that leads the held check outside the library would be read as "not held" and downloaded; a Retry
  // of file_failed that re-downloads spends a request the user never asked for; a Discard, Delete or
  // correction that leaves a filing running writes a file into the library after the user dropped
  // it; and a Delete that touches a filed file removes music the user kept. None of these raises.
  describe('library filing', () => {
    const FOLDER = 'Music/Soda Stereo/Canción animal';
    const albumDir = () => join('music', String(h.album.id));
    const sourceId = () => sources()[0].id;

    const converted = async (
      trackIndex: number,
      extra: Record<string, unknown> = {},
    ) => {
      const row = h.liveOf(h.tracks[trackIndex].id);
      const relativePath = join(albumDir(), `${row.id}.opus`);
      const input = await h.writeDownloaded(relativePath);
      Object.assign(row, {
        status: 'READY',
        relativePath,
        convertedAt: new Date(),
        ...extra,
      });
      await h.titleStatus.recomputeMusicAlbum(h.album.id);
      return { row, input };
    };

    it('adopts the held tracks before a download, queueing only the one the library lacks', async () => {
      const first = await h.writeLibrary(
        `${FOLDER}/01 Hand kept.mp3`,
        'first bytes',
      );
      const third = await h.writeLibrary(
        `${FOLDER}/03 Other title.flac`,
        'third bytes',
      );

      const download = await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(h.downloadsOf(h.tracks[0].id)).toHaveLength(0);
      expect(h.downloadsOf(h.tracks[2].id)).toHaveLength(0);
      expect(h.liveOf(h.tracks[1].id)).toMatchObject({ status: 'QUEUED' });
      expect(h.queue.enqueue).toHaveBeenCalledTimes(1);
      expect(h.track(h.tracks[0].id)).toMatchObject({
        filePath: `${FOLDER}/01 Hand kept.mp3`,
        status: 'COMPLETED',
        // Spec 144, REQ-8
        fileAdopted: true,
      });
      expect(h.track(h.tracks[2].id)).toMatchObject({
        filePath: `${FOLDER}/03 Other title.flac`,
        status: 'COMPLETED',
      });
      expect(
        h.prisma.rows('musicAlbum', { id: h.album.id })[0].libraryFolder,
      ).toBe(FOLDER);
      expect(await readFile(first, 'utf8')).toBe('first bytes');
      expect(await readFile(third, 'utf8')).toBe('third bytes');
      expect(download.musicTracks.map((child) => child.trackId)).toEqual([
        h.tracks[1].id,
      ]);
    });

    // Spec 178, REQ-7 REQ-12
    it('forgets the loudness outcome of a track it adopts', async () => {
      await h.writeLibrary(`${FOLDER}/01 Hand kept.mp3`);
      h.tracks[0].loudness = 'WRITTEN';

      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(h.track(h.tracks[0].id)).toMatchObject({
        fileAdopted: true,
        loudness: null,
      });
    });

    // Spec 182, REQ-3
    it('forgets the stored cover of a track it adopts', async () => {
      await h.writeLibrary(`${FOLDER}/01 Hand kept.mp3`);
      Object.assign(h.tracks[0], {
        coverSha256: 'a'.repeat(64),
        coverReadAt: new Date(),
      });

      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(h.track(h.tracks[0].id)).toMatchObject({
        fileAdopted: true,
        coverSha256: null,
        coverReadAt: null,
      });
    });

    it('adopts a held track whose download failed, retiring the failed row instead of queueing one', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const failed = h.liveOf(h.tracks[0].id);
      Object.assign(failed, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
        retryable: true,
      });
      await h.titleStatus.recomputeMusicTrack(h.tracks[0].id);
      await h.writeLibrary(`${FOLDER}/01 Track 1.opus`);
      h.queue.enqueue.mockClear();

      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);

      expect(failed.discardedAt).toBeInstanceOf(Date);
      expect(h.liveOf(h.tracks[0].id)).toBeUndefined();
      expect(h.queue.enqueue).not.toHaveBeenCalled();
      expect(h.track(h.tracks[0].id).status).toBe('COMPLETED');
    });

    it('refuses the trigger, writing nothing, when the album folder leads outside the library root', async () => {
      const outside = join(h.base, 'outside');
      await mkdir(join(outside, 'Soda Stereo', 'Canción animal'), {
        recursive: true,
      });
      await writeFile(
        join(outside, 'Soda Stereo', 'Canción animal', '01 Stolen.mp3'),
        'x',
      );
      await symlink(outside, join(h.libraryRoot, 'Music'));

      expect(
        await rejectionKey(h.acquisition.acquireAlbum(h.album.id, OWNER)),
      ).toBe(ERROR_KEYS.MEDIA_ROOT_ESCAPES_ROOT);
      expect(sources()).toHaveLength(0);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(h.tracks.map((track) => h.track(track.id).filePath)).toEqual([
        null,
        null,
        null,
      ]);
    });

    // Spec 157, REQ-2
    it('Retry on file_failed holds the filing while the album awaits enrichment', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row } = await converted(0, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_FILE_FAILED,
        retryable: true,
        fileStartedAt: new Date(),
        fileOrphanCount: 2,
      });
      Object.assign(h.album, {
        source: 'ITUNES',
        editionSource: null,
        enrichmentCheckedAt: null,
        filingHoldSince: null,
      });
      h.convertQueue.enqueueFiling.mockClear();

      await h.acquisition.retry(row.id, OWNER);

      expect(row.status).toBe('READY');
      expect(row.filingHeldAt).toBeInstanceOf(Date);
      expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
    });

    it('Retry on file_failed or file_interrupted files the same row again, with no download', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      for (const key of [
        ERROR_KEYS.MUSIC_FILE_FAILED,
        ERROR_KEYS.MUSIC_FILE_INTERRUPTED,
      ]) {
        const { row, input } = await converted(0, {
          status: 'ERROR',
          errorKey: key,
          retryable: true,
          fileStartedAt: new Date(),
          fileOrphanCount: 2,
        });
        h.queue.enqueue.mockClear();
        h.convertQueue.enqueueFiling.mockClear();

        await h.acquisition.retry(row.id, OWNER);

        expect(h.downloadsOf(h.tracks[0].id)).toHaveLength(1);
        expect(row).toMatchObject({
          status: 'READY',
          errorKey: null,
          fileStartedAt: null,
          fileOrphanCount: 0,
          discardedAt: null,
        });
        expect(row.convertedAt).toBeInstanceOf(Date);
        expect(existsSync(input)).toBe(true);
        expect(h.convertQueue.enqueueFiling).toHaveBeenCalledWith(row.id);
        expect(h.convertQueue.enqueue).not.toHaveBeenCalled();
        expect(h.queue.enqueue).not.toHaveBeenCalled();
        expect(h.track(h.tracks[0].id).status).toBe('DOWNLOADED');
      }
    });

    it('Retry on file_input_missing downloads again on a fresh row', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row } = await converted(0, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_FILE_INPUT_MISSING,
        retryable: true,
      });
      h.queue.enqueue.mockClear();

      await h.acquisition.retry(row.id, OWNER);

      const fresh = h.liveOf(h.tracks[0].id);
      expect(row.discardedAt).toBeInstanceOf(Date);
      expect(fresh).toMatchObject({ status: 'QUEUED', relativePath: null });
      expect(h.queue.enqueue).toHaveBeenCalledWith(fresh.id);
      expect(h.convertQueue.enqueueFiling).not.toHaveBeenCalled();
    });

    it('Discard during a filing publishes the cancel, and of a waiting filing withdraws it', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const running = await converted(0, { fileStartedAt: new Date() });
      const waiting = await converted(1);

      await h.acquisition.discard(running.row.id, OWNER);
      await h.acquisition.discard(waiting.row.id, OWNER);

      expect(h.convertQueue.publishCancel).toHaveBeenCalledWith(running.row.id);
      expect(h.convertQueue.publishCancel).not.toHaveBeenCalledWith(
        waiting.row.id,
      );
      expect(h.convertQueue.withdrawFiling).toHaveBeenCalledWith(
        waiting.row.id,
      );
      expect(
        h.convertQueue.publishCancel.mock.invocationCallOrder[0],
      ).toBeLessThan(h.convertQueue.withdrawFiling.mock.invocationCallOrder[0]);
      expect(existsSync(running.input)).toBe(false);
    });

    it('Delete stops every pending filing first and leaves a filed track and its library file alone', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const filedFile = await h.writeLibrary(
        `${FOLDER}/01 Track 1.opus`,
        'filed bytes',
      );
      const filed = h.liveOf(h.tracks[0].id);
      Object.assign(filed, {
        status: 'READY',
        relativePath: join(albumDir(), 'gone.opus'),
        convertedAt: new Date(),
        filedAt: new Date(),
      });
      h.track(h.tracks[0].id).filePath = `${FOLDER}/01 Track 1.opus`;
      h.prisma.rows('musicAlbum', { id: h.album.id })[0].libraryFolder = FOLDER;
      const running = await converted(1, { fileStartedAt: new Date() });
      const waiting = await converted(2);

      await h.acquisition.delete(sourceId(), OWNER);

      expect(h.convertQueue.publishCancel).toHaveBeenCalledWith(running.row.id);
      expect(h.convertQueue.withdrawFiling).toHaveBeenCalledWith(
        waiting.row.id,
      );
      expect(h.convertQueue.publishCancel).not.toHaveBeenCalledWith(filed.id);
      expect(h.convertQueue.withdrawFiling).not.toHaveBeenCalledWith(filed.id);
      expect(await readFile(filedFile, 'utf8')).toBe('filed bytes');
      expect(h.track(h.tracks[0].id)).toMatchObject({
        filePath: `${FOLDER}/01 Track 1.opus`,
        status: 'COMPLETED',
      });
      expect(
        h.prisma.rows('musicAlbum', { id: h.album.id })[0].libraryFolder,
      ).toBe(FOLDER);
      expect(existsSync(join(h.downloadsRoot, albumDir()))).toBe(false);
    });

    it('an unwind whose filing cancel cannot reach Redis deletes no row and no file', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { input } = await converted(0, { fileStartedAt: new Date() });
      h.convertQueue.publishCancel.mockRejectedValue(new Error('redis down'));

      await expect(h.acquisition.unwindForAlbums([h.album.id])).rejects.toThrow(
        'redis down',
      );
      expect(existsSync(input)).toBe(true);
      expect(sources()).toHaveLength(1);
    });

    it('a correction cancels the running filing of the row it supersedes', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      const { row } = await converted(0, { fileStartedAt: new Date() });
      h.track(h.tracks[0].id).youtubeVideoId = OTHER_VIDEO;

      await h.acquisition.setYoutube(h.tracks[0].id, VIDEO, OWNER);

      expect(row.discardedAt).toBeInstanceOf(Date);
      expect(h.convertQueue.publishCancel).toHaveBeenCalledWith(row.id);
    });
  });

  // Spec 141, NFR-2: deleting "this row's file" would take the image from every sibling track.
  describe('disc image segments', () => {
    const segment = async (status: string) => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      const relativePath = join('music', String(h.album.id), 'album.flac');
      const image = await h.writeDownloaded(relativePath);
      const row = Object.assign(h.liveOf(h.tracks[0].id), {
        status,
        relativePath,
        cueTrackNumber: 1,
        cueStartFrame: 0,
        cueEndFrame: 100,
      });
      return { row, image };
    };

    it('Discard of a pending segment row keeps the image and forgets the segment', async () => {
      const { row, image } = await segment('READY');

      await h.acquisition.discard(row.id, OWNER);

      expect(existsSync(image)).toBe(true);
      expect(row).toMatchObject({ relativePath: null, cueStartFrame: null });
    });

    it('adopting a held track retires its failed segment row and keeps the image', async () => {
      const { row, image } = await segment('ERROR');
      await h.titleStatus.recomputeMusicTrack(h.tracks[0].id);
      await h.writeLibrary('Music/Soda Stereo/Canción animal/01 Track 1.opus');

      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);

      expect(row).toMatchObject({ relativePath: null, cueStartFrame: null });
      expect(existsSync(image)).toBe(true);
    });
  });

  // Spec 144, REQ-12: an acquisition during a retag replaces or adds files under the worker's
  // in-place write; a refusal that also caught Stop would leave the user unable to halt anything.
  describe('retag in progress', () => {
    const retag = () =>
      h.prisma.seed('musicAlbumRetag', {
        albumId: h.album.id,
        status: 'RUNNING',
      });
    const magnet = `magnet:?xt=urn:btih:${'b'.repeat(40)}&dn=Album`;

    it('refuses an album download, writing nothing', async () => {
      retag();

      expect(
        await rejectionKey(h.acquisition.acquireAlbum(h.album.id, OWNER)),
      ).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    });

    it('refuses a magnet add before the torrent client is touched', async () => {
      retag();

      expect(
        await rejectionKey(
          h.torrents.addMagnet(h.album.id, magnet, true, OWNER),
        ),
      ).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
      expect(h.torrent.add).not.toHaveBeenCalled();
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
    });

    it('refuses an edition switch', async () => {
      retag();

      expect(
        await rejectionKey(
          h.acquisition.lockEdition(h.prisma as never, h.album.id),
        ),
      ).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
    });

    it('still stops and starts the album', async () => {
      const download = await h.acquisition.acquireAlbum(h.album.id, OWNER);
      retag();

      await h.acquisition.stop(download.mediaSourceId, OWNER);
      expect(h.liveOf(h.tracks[0].id).status).toBe('PAUSED');
      await h.acquisition.start(download.mediaSourceId, OWNER);
      expect(h.liveOf(h.tracks[0].id).status).toBe('QUEUED');
    });
  });

  // Spec 178, REQ-10: an acquisition during an album gain replaces files under the worker's in-place
  // write; a run left open after its job was withdrawn refuses every operation on the album.
  describe('album gain in progress', () => {
    const gain = () => h.prisma.seed('musicAlbumGain', { albumId: h.album.id });
    const album = () => h.prisma.rows('musicAlbum', { id: h.album.id })[0];

    it('refuses an album download, writing nothing', async () => {
      gain();

      expect(
        await rejectionKey(h.acquisition.acquireAlbum(h.album.id, OWNER)),
      ).toBe(ERROR_KEYS.MUSIC_RETAG_RUNNING);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    });

    it('accepts one once the run is completed', async () => {
      gain().status = 'COMPLETED';

      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(3);
    });

    it('withdraws the job of an open run when the album is unwound, keeping the album owed', async () => {
      const run = gain();

      await h.acquisition.unwindForAlbums([h.album.id]);

      expect(h.convertQueue.withdrawAlbumGain).toHaveBeenCalledWith(run.id);
      expect(h.prisma.rows('musicAlbumGain')).toHaveLength(0);
      expect(album().gainOwedAt).toBeInstanceOf(Date);
    });

    it('keeps the run whose job the worker already holds', async () => {
      gain();
      h.convertQueue.withdrawAlbumGain.mockResolvedValue(false);

      await h.acquisition.unwindForAlbums([h.album.id]);

      expect(h.prisma.rows('musicAlbumGain')).toHaveLength(1);
    });
  });

  // Spec 146, REQ-7
  describe('clean in progress', () => {
    const clean = () =>
      h.prisma.seed('musicAlbumClean', {
        albumId: h.album.id,
        status: 'RUNNING',
      });

    it('refuses an album download, writing nothing', async () => {
      clean();

      expect(
        await rejectionKey(h.acquisition.acquireAlbum(h.album.id, OWNER)),
      ).toBe(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
    });

    it('refuses an edition switch', async () => {
      clean();

      expect(
        await rejectionKey(
          h.acquisition.lockEdition(h.prisma as never, h.album.id),
        ),
      ).toBe(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
    });

    it('still stops the album', async () => {
      const download = await h.acquisition.acquireAlbum(h.album.id, OWNER);
      clean();

      await h.acquisition.stop(download.mediaSourceId, OWNER);

      expect(h.liveOf(h.tracks[0].id).status).toBe('PAUSED');
    });
  });

  // Spec 172, REQ-9 REQ-10: a disc source is not the album's source, so the album-wide gates must
  // stop reading it as one while the disc's own gate refuses what it covers.
  describe('disc upload source', () => {
    const discSource = (discNumber: number, rowStatus: string | null) => {
      const source = h.prisma.seed('mediaSource', {
        kind: 'LOCAL_FOLDER',
        status: rowStatus === null ? 'PENDING' : 'SCANNED',
        musicAlbumId: h.album.id,
        musicDiscNumber: discNumber,
        downloadPath: `imports/disc-${discNumber}`,
      });
      if (rowStatus !== null)
        h.prisma.seed('musicTrackDownload', {
          mediaSourceId: source.id,
          trackId: h.tracks[0].id,
          status: rowStatus,
          progress: 0,
          discardedAt: null,
          filedAt: null,
        });
      return source;
    };
    const free = (disc: number) =>
      h.acquisition.assertDiscFree(h.prisma as never, h.album.id, disc);

    it('is not the album source: an active disc source leaves the album gates quiet', async () => {
      discSource(2, 'DOWNLOADING');

      expect(
        await h.acquisition.activeSource(h.prisma as never, h.album.id),
      ).toBeNull();
      await expect(
        h.acquisition.assertNoActiveTorrent(h.prisma as never, h.album.id),
      ).resolves.toBeUndefined();
    });

    it('refuses its own disc with disc_upload_open and leaves the other disc free', async () => {
      discSource(2, 'DOWNLOADING');

      expect(await rejectionKey(free(2))).toBe(
        ERROR_KEYS.MUSIC_DISC_UPLOAD_OPEN,
      );
      await expect(free(1)).resolves.toBeUndefined();
    });

    it('refuses its disc while the session is open, and not once it is empty of work', async () => {
      const open = discSource(2, null);

      expect(await rejectionKey(free(2))).toBe(
        ERROR_KEYS.MUSIC_DISC_UPLOAD_OPEN,
      );
      await expect(free(1)).resolves.toBeUndefined();

      open.status = 'SCANNED';
      await expect(free(2)).resolves.toBeUndefined();
    });

    it('does not read an open disc session as the open album session', async () => {
      discSource(2, null);

      await expect(
        h.acquisition.assertNoOpenAlbumUpload(h.prisma as never, h.album.id),
      ).resolves.toBeUndefined();
    });

    it('lets the album Descargar leave out a missing disc 2 track while its session is open', async () => {
      Object.assign(h.tracks[2], { discNumber: 2, position: 1 });
      discSource(2, null);

      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      expect(h.liveOf(h.tracks[0].id)).toBeDefined();
      expect(h.downloadsOf(h.tracks[2].id)).toHaveLength(0);
    });

    // Spec 172, REQ-9 REQ-10: tracks[2] sits on disc 2, working under a disc source.
    describe('with disc 2 working', () => {
      beforeEach(() => {
        Object.assign(h.tracks[2], { discNumber: 2, position: 1 });
        const source = discSource(2, null);
        source.status = 'SCANNED';
        h.prisma.seed('musicTrackDownload', {
          mediaSourceId: source.id,
          trackId: h.tracks[2].id,
          status: 'DOWNLOADING',
          progress: 0,
          discardedAt: null,
          filedAt: null,
        });
        h.track(h.tracks[2].id).status = 'DOWNLOADING';
      });

      it('accepts disc 1 acquireTrack and refuses disc 2 with disc_upload_open', async () => {
        await expect(
          h.acquisition.acquireTrack(h.tracks[0].id, OWNER),
        ).resolves.toBeDefined();

        expect(
          await rejectionKey(h.acquisition.acquireTrack(h.tracks[2].id, OWNER)),
        ).toBe(ERROR_KEYS.MUSIC_DISC_UPLOAD_OPEN);
      });

      it('refuses a disc 2 YouTube link and accepts one on disc 1', async () => {
        const link = 'https://youtu.be/dQw4w9WgXcQ';

        expect(
          await rejectionKey(
            h.acquisition.setYoutube(h.tracks[2].id, link, OWNER),
          ),
        ).toBe(ERROR_KEYS.MUSIC_DISC_UPLOAD_OPEN);
        await expect(
          h.acquisition.setYoutube(h.tracks[0].id, link, OWNER),
        ).resolves.toBeDefined();
      });

      it('lets the album Descargar skip disc 2 instead of refusing or touching it', async () => {
        await h.acquisition.acquireAlbum(h.album.id, OWNER);

        expect(h.liveOf(h.tracks[0].id)).toBeDefined();
        expect(h.liveOf(h.tracks[1].id)).toBeDefined();
        const disc2Rows = h.prisma.rows('musicTrackDownload', {
          trackId: h.tracks[2].id,
        });
        expect(disc2Rows).toHaveLength(1);
        expect(disc2Rows[0].mediaSourceId).toBe(
          h.prisma.rows('mediaSource', { musicDiscNumber: 2 })[0].id,
        );
      });

      it('lets disc 1 work through a clean that touches only disc 2', async () => {
        const run = h.prisma.seed('musicAlbumClean', {
          albumId: h.album.id,
          status: 'RUNNING',
          removeAfter: false,
          switchAfter: false,
          replaceSourceId: null,
        });
        h.prisma.seed('musicAlbumCleanItem', {
          cleanId: run.id,
          trackId: h.tracks[2].id,
          relativePath: 'a.flac',
        });

        await expect(
          h.acquisition.acquireTracks(h.album.id, [h.tracks[0].id], OWNER),
        ).resolves.toBeDefined();
        expect(
          await rejectionKey(
            h.acquisition.acquireTracks(h.album.id, [h.tracks[2].id], OWNER),
          ),
        ).toBe(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
      });
    });
  });

  describe('edition lock', () => {
    it('refuses while the album has a source, locking the album row first, and allows it once deleted', async () => {
      await expect(
        h.acquisition.lockEdition(h.prisma as never, h.album.id),
      ).resolves.toBeUndefined();
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      h.prisma.locks.length = 0;

      expect(
        await rejectionKey(
          h.acquisition.lockEdition(h.prisma as never, h.album.id),
        ),
      ).toBe(ERROR_KEYS.MUSIC_EDITION_LOCKED);
      expect(h.prisma.locks[0]).toEqual([
        'SELECT id FROM music_albums WHERE id = ? FOR UPDATE',
        h.album.id,
      ]);

      await h.acquisition.delete(sources()[0].id, OWNER);
      await expect(
        h.acquisition.lockEdition(h.prisma as never, h.album.id),
      ).resolves.toBeUndefined();
    });
  });

  describe('downloadsForMusic', () => {
    it('lists every music source installation-wide, owned only for a holder', async () => {
      await h.acquisition.acquireAlbum(h.album.id, OWNER);

      const [mine] = await h.acquisition.downloadsForMusic(OWNER);
      const [theirs] = await h.acquisition.downloadsForMusic(STRANGER);

      expect(mine).toMatchObject({
        label: 'Soda Stereo — Canción animal',
        owned: true,
        musicAlbumId: h.album.id,
      });
      expect(theirs).toMatchObject({
        label: 'Soda Stereo — Canción animal',
        owned: false,
      });
      expect(theirs.musicTracks).toHaveLength(3);
    });
  });

  // Spec 131, T003
  describe('music torrent source', () => {
    const torrentOf = async () => {
      const seeded = seedMusicTorrentSource(
        h.prisma,
        h.album.id,
        h.tracks.map((track) => track.id),
      );
      const file = await h.writeDownloaded(
        join(seeded.source.downloadPath, 'CD1', '01 - Track 1.flac'),
      );
      await h.titleStatus.recomputeMusicAlbum(h.album.id);
      return { ...seeded, file };
    };

    it('is listed in downloadsForMusic with its torrent kind', async () => {
      const { source } = await torrentOf();

      const [download] = await h.acquisition.downloadsForMusic(OWNER);

      expect(download).toMatchObject({
        mediaSourceId: source.id,
        kind: 'TORRENT_SEARCH',
        musicAlbumId: h.album.id,
      });
      expect(download.musicTracks).toHaveLength(3);
      expect(await h.acquisition.isMusicSource(source.id)).toBe(true);
    });

    // Spec 132, REQ-6 REQ-8
    it('lists an unmatched file on the row of the album the user chose for its folder, not the one its name gives', async () => {
      const { source, torrent } = await torrentOf();
      const dynamo = h.prisma.seed('musicAlbum', {
        artistId: h.artist.id,
        title: 'Dynamo',
      });
      const other = h.prisma.seed('mediaSource', {
        kind: 'TORRENT_SEARCH',
        status: 'SCANNED',
        musicAlbumId: dynamo.id,
        musicTorrentId: torrent.id,
        downloadPath: source.downloadPath,
        unmatchedFiles: [],
      });
      Object.assign(source, {
        status: 'SCANNED',
        unmatchedFiles: ['1992 - Dynamo/99 - Extra.flac'],
      });
      const rowOf = async (id: number) =>
        (await h.acquisition.downloadsForMusic(OWNER)).find(
          (download) => download.mediaSourceId === id,
        )!;

      expect((await rowOf(source.id)).unmatchedFiles).toEqual([]);

      torrent.folderAlbums = [{ folder: '1992 - Dynamo', albumId: h.album.id }];

      expect((await rowOf(source.id)).unmatchedFiles).toEqual([
        '1992 - Dynamo/99 - Extra.flac',
      ]);
      expect((await rowOf(other.id)).unmatchedFiles).toEqual([]);
    });

    it('Delete removes its folder and rows for the owner and answers source.not_found to a stranger', async () => {
      const { source, file } = await torrentOf();

      expect(
        await rejectionKey(h.acquisition.delete(source.id, STRANGER)),
      ).toBe(ERROR_KEYS.SOURCE_NOT_FOUND);
      expect(existsSync(file)).toBe(true);

      await expect(h.acquisition.delete(source.id, OWNER)).resolves.toBe(true);

      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(
        false,
      );
      expect(h.prisma.rows('mediaSource')).toHaveLength(0);
      expect(h.prisma.rows('musicTrackDownload')).toHaveLength(0);
      expect(h.tracks.map((track) => h.track(track.id).status)).toEqual([
        'MISSING',
        'MISSING',
        'MISSING',
      ]);
    });

    it("is unwound with the album on the last owner's removal", async () => {
      const { source } = await torrentOf();

      await h.acquisition.unwindForAlbums([h.album.id]);

      expect(existsSync(join(h.downloadsRoot, source.downloadPath))).toBe(
        false,
      );
      expect(sources()).toHaveLength(0);
    });

    it('locks the edition while it exists', async () => {
      await torrentOf();

      expect(
        await rejectionKey(
          h.acquisition.lockEdition(h.prisma as never, h.album.id),
        ),
      ).toBe(ERROR_KEYS.MUSIC_EDITION_LOCKED);
    });
  });

  // Spec 161, REQ-11: a pin is a download with no search to catch it, so the guard decides alone
  // whether a playlist video replaces what the track has; a wrong pin swaps a hand choice or a
  // library file's source with no error anywhere.
  describe('playlist video pin', () => {
    const pin = (trackId: number, durationMs: number | null = 200_000) =>
      h.acquisition.pinPlaylistVideo(trackId, VIDEO, durationMs, 'playlist');

    it('pins a fitting video and the next acquisition queues the row with it', async () => {
      expect(await pin(h.tracks[0].id)).toBe(true);
      await h.acquisition.acquireTracks(h.album.id, [h.tracks[0].id], OWNER);

      expect(h.liveOf(h.tracks[0].id).videoId).toBe(VIDEO);
      expect(h.track(h.tracks[0].id).youtubeFromPlaylist).toBe(true);
    });

    it('pins nothing outside the window', async () => {
      expect(await pin(h.tracks[0].id, 230_000)).toBe(false);
      expect(h.track(h.tracks[0].id).youtubeVideoId).toBeNull();
    });

    it('never replaces a hand choice', async () => {
      Object.assign(h.track(h.tracks[0].id), {
        youtubeVideoId: OTHER_VIDEO,
        youtubeChosenByUser: true,
      });
      expect(await pin(h.tracks[0].id)).toBe(false);
      expect(h.track(h.tracks[0].id).youtubeVideoId).toBe(OTHER_VIDEO);
    });

    it('never pins onto a track that holds a file', async () => {
      h.track(h.tracks[0].id).filePath = 'Music/a.flac';
      expect(await pin(h.tracks[0].id)).toBe(false);
    });

    it('never pins onto a track with a live download row', async () => {
      await h.acquisition.acquireTrack(h.tracks[0].id, OWNER);
      expect(await pin(h.tracks[0].id)).toBe(false);
      expect(h.track(h.tracks[0].id).youtubeVideoId).toBeNull();
    });

    it('a Retry drops the pinned video and searches again', async () => {
      await pin(h.tracks[0].id);
      await h.acquisition.acquireTracks(h.album.id, [h.tracks[0].id], OWNER);
      const failed = h.liveOf(h.tracks[0].id);
      Object.assign(failed, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
        retryable: true,
      });

      await h.acquisition.retry(failed.id, OWNER);

      expect(h.liveOf(h.tracks[0].id).videoId).toBeNull();
      expect(h.track(h.tracks[0].id)).toMatchObject({
        youtubeVideoId: null,
        youtubeFromPlaylist: false,
      });
    });

    it('a hand choice clears the flag', async () => {
      await pin(h.tracks[0].id);
      await h.acquisition.setYoutube(h.tracks[0].id, OTHER_VIDEO, OWNER);
      expect(h.track(h.tracks[0].id)).toMatchObject({
        youtubeChosenByUser: true,
        youtubeFromPlaylist: false,
      });
    });
  });
  // Spec 162, T006: a disc held in one YouTube video is one download, not one per track. Without
  // the grouping every track downloads the same hour-long video, and a Stop that cancels per row
  // leaves the video running while every row reads PAUSED, with no error anywhere.
  describe('full-album video', () => {
    const SLICE = 30_000;
    const segmentDisc = async () => {
      const extra = [4, 5, 6, 7, 8, 9, 10].map((position) =>
        h.prisma.seed('musicTrack', {
          albumId: h.album.id,
          discNumber: 1,
          position,
          title: `Track ${position}`,
          durationMs: SLICE,
        }),
      );
      const all = [...h.tracks, ...extra];
      for (const track of all) {
        Object.assign(h.track(track.id), {
          youtubeVideoId: VIDEO,
          youtubeChosenByUser: true,
          youtubeSegmentStartMs: (track.position - 1) * SLICE,
          youtubeSegmentEndMs: track.position * SLICE,
        });
      }
      await h.acquisition.acquireAlbum(h.album.id, OWNER);
      return all;
    };
    const videos = () => h.prisma.rows('musicDiscVideoDownload');
    const source = () => sources()[0];

    it('queues one video download, ten fed rows and no per-track job', async () => {
      const all = await segmentDisc();

      expect(videos()).toHaveLength(1);
      expect(h.queue.enqueueDiscVideo).toHaveBeenCalledTimes(1);
      expect(h.queue.enqueueDiscVideo).toHaveBeenCalledWith(videos()[0].id);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
      const rows = all.map((track) => h.liveOf(track.id));
      expect(rows).toHaveLength(10);
      expect(rows[3]).toMatchObject({
        discVideoDownloadId: videos()[0].id,
        segmentStartMs: 3 * SLICE,
        segmentEndMs: 4 * SLICE,
        cueTrackNumber: 4,
        status: 'QUEUED',
      });
    });

    it('Stop publishes one cancel for the video and none per row', async () => {
      await segmentDisc();
      videos()[0].status = 'DOWNLOADING';
      for (const row of h.prisma.rows('musicTrackDownload'))
        row.status = 'DOWNLOADING';

      await h.acquisition.stop(source().id, OWNER);

      expect(h.queue.publishCancel).toHaveBeenCalledTimes(1);
      expect(h.queue.publishCancel).toHaveBeenCalledWith({
        discVideoDownloadId: videos()[0].id,
      });
      expect(videos()[0].status).toBe('PAUSED');
      expect(
        h.prisma.rows('musicTrackDownload').every((r) => r.status === 'PAUSED'),
      ).toBe(true);
    });

    it('Play re-enqueues the video once and no track job', async () => {
      await segmentDisc();
      await h.acquisition.stop(source().id, OWNER);
      h.queue.enqueueDiscVideo.mockClear();

      await h.acquisition.start(source().id, OWNER);

      expect(h.queue.enqueueDiscVideo).toHaveBeenCalledTimes(1);
      expect(h.queue.enqueue).not.toHaveBeenCalled();
      expect(videos()[0].status).toBe('QUEUED');
    });

    it('Delete withdraws a queued video once', async () => {
      await segmentDisc();

      await h.acquisition.delete(source().id, OWNER);

      expect(h.queue.withdrawDiscVideo).toHaveBeenCalledTimes(1);
      expect(h.queue.withdraw).not.toHaveBeenCalled();
    });

    it('Retry with the video file present enqueues a conversion and no download', async () => {
      const all = await segmentDisc();
      Object.assign(videos()[0], {
        status: 'READY',
        relativePath: join('music', String(h.album.id), 'video.webm'),
      });
      const failed = h.liveOf(all[2].id);
      Object.assign(failed, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
        retryable: true,
      });
      h.queue.enqueueDiscVideo.mockClear();

      await h.acquisition.retry(failed.id, OWNER);

      const fresh = h.liveOf(all[2].id);
      expect(fresh.id).not.toBe(failed.id);
      expect(fresh).toMatchObject({
        status: 'READY',
        relativePath: videos()[0].relativePath,
        segmentStartMs: 2 * SLICE,
        cueTrackNumber: 3,
      });
      expect(h.convertQueue.enqueue).toHaveBeenCalledWith(fresh.id);
      expect(h.queue.enqueueDiscVideo).not.toHaveBeenCalled();
      expect(videos()).toHaveLength(1);
    });

    it('Retry without the file downloads the video again', async () => {
      const all = await segmentDisc();
      const failed = h.liveOf(all[0].id);
      Object.assign(videos()[0], { status: 'ERROR' });
      Object.assign(failed, {
        status: 'ERROR',
        errorKey: ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
        retryable: true,
      });
      h.queue.enqueueDiscVideo.mockClear();

      await h.acquisition.retry(failed.id, OWNER);

      expect(videos()).toHaveLength(2);
      expect(h.queue.enqueueDiscVideo).toHaveBeenCalledWith(videos()[1].id);
      expect(h.liveOf(all[0].id).discVideoDownloadId).toBe(videos()[1].id);
    });

    it('Discard releases the video through releaseIfUnneeded without deleting it', async () => {
      const all = await segmentDisc();
      const release = jest.spyOn(h.discVideos, 'releaseIfUnneeded');
      const row = h.liveOf(all[0].id);

      await h.acquisition.discard(row.id, OWNER);

      expect(release).toHaveBeenCalledWith(videos()[0].id);
    });

    it('a hand-picked video clears both segment fields', async () => {
      const all = await segmentDisc();

      await h.acquisition.setYoutube(all[0].id, OTHER_VIDEO, OWNER);

      expect(h.track(all[0].id)).toMatchObject({
        youtubeVideoId: OTHER_VIDEO,
        youtubeSegmentStartMs: null,
        youtubeSegmentEndMs: null,
      });
      expect(h.liveOf(all[0].id).discVideoDownloadId ?? null).toBeNull();
    });
  });
});
