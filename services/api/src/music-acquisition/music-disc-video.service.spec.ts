import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MUSIC_YOUTUBE_HOLD_KEY } from '@/queue/music-youtube-hold.service';
import {
  createMusicHarness,
  MusicHarness,
  OWNER,
  rejectionKey,
} from './testing/music-harness';

const VIDEO = 'dQw4w9WgXcQ';
const SLICE = 100_000;

// This suite exists because a full-album video is one file that feeds N track rows (Spec 162,
// REQ-8 REQ-9 REQ-11): a download report that reaches only one row leaves the other tracks
// "downloading" for ever; a video deleted while a retryable track still needs it makes that
// track's Retry silently re-download or cut a missing file; a video kept after the last
// conversion fills the downloads folder with an hour of audio per disc; a bot check reported as an
// ordinary failure marks every track ERROR instead of waiting and retrying (Spec 149), and a
// report about a deleted source that is not refused makes `music` keep a download nobody wants.
// Each of those answers `true`, so nothing surfaces. Rows live in an in-memory Prisma fake and the
// video in a real mkdtemp downloads root.
describe('MusicDiscVideoService', () => {
  let h: MusicHarness;
  let folder: string;
  let videoId: number;

  beforeEach(async () => {
    h = await createMusicHarness();
    folder = join('music', String(h.album.id));
    for (const track of h.tracks) {
      Object.assign(h.track(track.id), {
        youtubeVideoId: VIDEO,
        youtubeChosenByUser: true,
        youtubeSegmentStartMs: (track.position - 1) * SLICE,
        youtubeSegmentEndMs: track.position * SLICE,
      });
    }
    await h.acquisition.acquireAlbum(h.album.id, OWNER);
    videoId = h.prisma.rows('musicDiscVideoDownload')[0].id;
    h.convertQueue.enqueue.mockClear();
  });

  afterEach(() => h.cleanup());

  const fed = () => h.tracks.map((track) => h.liveOf(track.id));
  const video = () =>
    h.prisma.rows('musicDiscVideoDownload', { id: videoId })[0];
  const videoFile = () => join(h.downloadsRoot, folder, 'video.webm');
  const download = async () => {
    await h.discVideos.started(videoId);
    await h.writeDownloaded(join(folder, 'video.webm'), 'the whole video');
    await h.discVideos.downloaded(
      videoId,
      'video.webm',
      'webm',
      'opus',
      160,
      300_000,
    );
  };
  const convert = async (index: number) => {
    const id = fed()[index].id;
    await h.writeDownloaded(join(folder, `t${index}.opus`), 'cut');
    await h.conversion.converted(
      id,
      `t${index}.opus`,
      'CONVERTED',
      'opus',
      'opus',
      128,
      SLICE,
    );
  };

  it('fans the one download out to a conversion per fed row, keeping each segment', async () => {
    await h.discVideos.started(videoId);
    expect(fed().map((row) => row.status)).toEqual([
      'DOWNLOADING',
      'DOWNLOADING',
      'DOWNLOADING',
    ]);
    await h.discVideos.progress(videoId, 0.5);
    expect(fed().every((row) => row.progress === 0.5)).toBe(true);

    await h.writeDownloaded(join(folder, 'video.webm'), 'the whole video');
    await h.discVideos.downloaded(
      videoId,
      'video.webm',
      'webm',
      'opus',
      160,
      300_000,
    );

    expect(h.convertQueue.enqueue.mock.calls.map(([id]) => id).sort()).toEqual(
      fed()
        .map((row) => row.id)
        .sort(),
    );
    expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(3);
    expect(fed()[1]).toMatchObject({
      status: 'READY',
      relativePath: join(folder, 'video.webm'),
      segmentStartMs: SLICE,
      segmentEndMs: 2 * SLICE,
    });
    expect(video()).toMatchObject({
      status: 'READY',
      relativePath: join(folder, 'video.webm'),
    });
    await expect(
      h.discVideos.downloaded(
        videoId,
        'video.webm',
        'webm',
        'opus',
        160,
        300_000,
      ),
    ).resolves.toBe(true);
    expect(h.convertQueue.enqueue).toHaveBeenCalledTimes(3);
  });

  it('answers download_gone for a video whose source was deleted', async () => {
    await h.prisma.musicDiscVideoDownload.deleteMany({
      where: { id: videoId },
    });

    for (const call of [
      () => h.discVideos.started(videoId),
      () => h.discVideos.progress(videoId, 0.1),
      () =>
        h.discVideos.downloaded(videoId, 'video.webm', 'webm', 'opus', 160, 1),
      () =>
        h.discVideos.failed(videoId, ERROR_KEYS.MUSIC_DOWNLOAD_FAILED, true),
    ]) {
      expect(await rejectionKey(call())).toBe(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
    }
  });

  it('keeps the video while a retryable ERROR remains and deletes it after the last conversion', async () => {
    await download();
    await convert(0);
    await h.conversion.failed(
      fed()[2].id,
      ERROR_KEYS.MUSIC_CONVERT_FAILED,
      true,
    );
    await convert(1);

    expect(existsSync(videoFile())).toBe(true);
    expect(video().relativePath).not.toBeNull();

    const retried = fed()[2];
    Object.assign(retried, {
      status: 'READY',
      errorKey: null,
      retryable: false,
    });
    await convert(2);

    expect(existsSync(videoFile())).toBe(false);
    expect(video().relativePath).toBeNull();
  });

  it('deletes the video once the only unconverted rows are non-retryable failures', async () => {
    await download();
    await convert(0);
    await convert(1);
    await h.conversion.failed(
      fed()[2].id,
      ERROR_KEYS.MUSIC_CONVERT_FAILED,
      false,
    );

    expect(existsSync(videoFile())).toBe(false);
  });

  it('writes an ordinary failure to every fed row and keeps it retryable', async () => {
    await h.discVideos.started(videoId);
    await h.discVideos.failed(videoId, ERROR_KEYS.MUSIC_DOWNLOAD_FAILED, true);
    await h.discVideos.failed(videoId, ERROR_KEYS.MUSIC_DOWNLOAD_FAILED, true);

    expect(
      fed().map((row) => [row.status, row.errorKey, row.retryable]),
    ).toEqual(Array(3).fill(['ERROR', ERROR_KEYS.MUSIC_DOWNLOAD_FAILED, true]));
    expect(video().status).toBe('ERROR');
  });

  it('treats a bot check as a hold: rows go back to QUEUED, not ERROR', async () => {
    await h.discVideos.started(videoId);
    await h.discVideos.failed(videoId, ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED, true);

    expect(fed().map((row) => row.status)).toEqual([
      'QUEUED',
      'QUEUED',
      'QUEUED',
    ]);
    expect(video().status).toBe('QUEUED');
    expect(await h.redis.get(MUSIC_YOUTUBE_HOLD_KEY)).not.toBeNull();
    expect(h.release.arm).toHaveBeenCalledTimes(1);
  });

  it('is not recorded twice when the same block is reported again while waiting', async () => {
    await h.discVideos.started(videoId);
    await h.discVideos.failed(videoId, ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED, true);
    const held = await h.redis.get(MUSIC_YOUTUBE_HOLD_KEY);
    await h.discVideos.failed(videoId, ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED, true);

    expect(await h.redis.get(MUSIC_YOUTUBE_HOLD_KEY)).toBe(held);
  });
});
