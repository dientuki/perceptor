import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  MUSIC_CONVERT_CANCEL_CHANNEL,
  MUSIC_CONVERT_JOB,
  MUSIC_CONVERT_QUEUE,
  MUSIC_FILE_JOB,
  MusicConvertCancelMessage,
  MusicConvertJob,
  MusicFileJob,
  MUSIC_TORRENT_SCAN_JOB,
  MusicTorrentScanJob,
  MUSIC_RETAG_JOB,
  MusicRetagJob,
  MUSIC_ALBUM_RENAME_JOB,
  MusicAlbumRenameJob,
  MUSIC_CLEAN_JOB,
  MusicCleanJob,
  MUSIC_DEVICE_REBUILD_JOB,
  MusicDeviceRebuildJob,
  MUSIC_ALBUM_GAIN_JOB,
  MusicAlbumGainJob,
  MUSIC_COVER_CHECK_JOB,
  MusicCoverCheckJob,
} from '@/queue/types';
import { redisConnection } from '@/queue/connection';
import { RedisService } from '@/redis/redis.service';

export const musicConvertJobId = (trackDownloadId: number) =>
  `music-convert-${trackDownloadId}`;

// Spec 128, REQ-2 NFR-4
export const musicFileJobId = (trackDownloadId: number) =>
  `music-file-${trackDownloadId}`;

// Spec 131, REQ-7 NFR-1
export const musicTorrentScanJobId = (mediaSourceId: number) =>
  `music-torrent-scan-${mediaSourceId}`;

// Spec 144, REQ-5 NFR-3
export const musicRetagJobId = (retagItemId: number) =>
  `music-retag-${retagItemId}`;

// Spec 144, REQ-19
export const musicAlbumRenameJobId = (retagId: number) =>
  `music-album-rename-${retagId}`;

// Spec 146, NFR-1
export const musicCleanJobId = (cleanItemId: number) =>
  `music-clean-${cleanItemId}`;

// Spec 178, REQ-10
export const musicAlbumGainJobId = (albumGainId: number) =>
  `music-album-gain-${albumGainId}`;

// Spec 156, REQ-7
export const musicDeviceRebuildJobId = (rebuildId: number) =>
  `music-device-rebuild-${rebuildId}`;

// Spec 182, NFR-4
export const musicCoverCheckJobId = (checkItemId: number) =>
  `music-cover-check-${checkItemId}`;

const COVER_CHECK_PRIORITY = 10;
const COVER_CHECK_CHUNK = 500;

// Spec 127, REQ-11 NFR-1 NFR-2
@Injectable()
export class MusicConvertQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(MusicConvertQueueService.name);
  private readonly queue = new Queue<
    | MusicConvertJob
    | MusicFileJob
    | MusicTorrentScanJob
    | MusicRetagJob
    | MusicAlbumRenameJob
    | MusicCleanJob
    | MusicDeviceRebuildJob
    | MusicAlbumGainJob
    | MusicCoverCheckJob
  >(MUSIC_CONVERT_QUEUE, {
    connection: redisConnection(),
  });

  constructor(private readonly redis: RedisService) {}

  enqueue(trackDownloadId: number): Promise<boolean> {
    return this.add(
      MUSIC_CONVERT_JOB,
      musicConvertJobId(trackDownloadId),
      trackDownloadId,
    );
  }

  withdraw(trackDownloadId: number): Promise<boolean> {
    return this.remove(musicConvertJobId(trackDownloadId));
  }

  // Spec 128, REQ-2 NFR-4
  enqueueFiling(trackDownloadId: number): Promise<boolean> {
    return this.add(
      MUSIC_FILE_JOB,
      musicFileJobId(trackDownloadId),
      trackDownloadId,
    );
  }

  // Spec 128, REQ-14 NFR-4
  withdrawFiling(trackDownloadId: number): Promise<boolean> {
    return this.remove(musicFileJobId(trackDownloadId));
  }

  // Spec 131, REQ-7 NFR-1
  enqueueScan(mediaSourceId: number): Promise<boolean> {
    return this.add(
      MUSIC_TORRENT_SCAN_JOB,
      musicTorrentScanJobId(mediaSourceId),
      { mediaSourceId },
    );
  }

  // Spec 131, REQ-12 NFR-3
  withdrawScan(mediaSourceId: number): Promise<boolean> {
    return this.remove(musicTorrentScanJobId(mediaSourceId));
  }

  // Spec 144, REQ-5 NFR-3 NFR-4
  enqueueRetag(retagItemId: number): Promise<boolean> {
    return this.add(MUSIC_RETAG_JOB, musicRetagJobId(retagItemId), {
      retagItemId,
    });
  }

  // Spec 144, REQ-13
  withdrawRetag(retagItemId: number): Promise<boolean> {
    return this.remove(musicRetagJobId(retagItemId));
  }

  // Spec 144, REQ-19
  enqueueAlbumRename(retagId: number): Promise<boolean> {
    return this.add(MUSIC_ALBUM_RENAME_JOB, musicAlbumRenameJobId(retagId), {
      retagId,
    });
  }

  // Spec 144, REQ-13
  withdrawAlbumRename(retagId: number): Promise<boolean> {
    return this.remove(musicAlbumRenameJobId(retagId));
  }

  // Spec 146, NFR-1 NFR-2
  enqueueClean(cleanItemId: number): Promise<boolean> {
    return this.add(MUSIC_CLEAN_JOB, musicCleanJobId(cleanItemId), {
      cleanItemId,
    });
  }

  // Spec 178, REQ-10 NFR-5
  enqueueAlbumGain(albumGainId: number): Promise<boolean> {
    return this.add(MUSIC_ALBUM_GAIN_JOB, musicAlbumGainJobId(albumGainId), {
      albumGainId,
    });
  }

  // Spec 178, REQ-10
  withdrawAlbumGain(albumGainId: number): Promise<boolean> {
    return this.remove(musicAlbumGainJobId(albumGainId));
  }

  // Spec 156, REQ-7 NFR-8
  enqueueDeviceRebuild(rebuildId: number): Promise<boolean> {
    return this.add(
      MUSIC_DEVICE_REBUILD_JOB,
      musicDeviceRebuildJobId(rebuildId),
      { rebuildId },
    );
  }

  // Spec 182, NFR-4 NFR-5
  async enqueueCoverChecks(checkItemIds: number[]): Promise<boolean> {
    try {
      for (let i = 0; i < checkItemIds.length; i += COVER_CHECK_CHUNK) {
        await this.queue.addBulk(
          checkItemIds.slice(i, i + COVER_CHECK_CHUNK).map((checkItemId) => ({
            name: MUSIC_COVER_CHECK_JOB,
            data: { checkItemId },
            opts: {
              jobId: musicCoverCheckJobId(checkItemId),
              priority: COVER_CHECK_PRIORITY,
              removeOnComplete: true,
              removeOnFail: true,
            },
          })),
        );
      }
      return true;
    } catch (err) {
      this.logger.warn(
        `music ${MUSIC_COVER_CHECK_JOB} enqueue failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  async publishCancel(trackDownloadId: number): Promise<void> {
    const message: MusicConvertCancelMessage = { trackDownloadId };
    await this.redis.publish(
      MUSIC_CONVERT_CANCEL_CHANNEL,
      JSON.stringify(message),
    );
  }

  private async add(
    name: string,
    jobId: string,
    payload:
      | number
      | MusicTorrentScanJob
      | MusicRetagJob
      | MusicAlbumRenameJob
      | MusicCleanJob
      | MusicDeviceRebuildJob
      | MusicAlbumGainJob,
  ): Promise<boolean> {
    try {
      const existing = await this.queue.getJob(jobId);
      if (existing) await existing.remove().catch(() => undefined);
      await this.queue.add(
        name,
        typeof payload === 'number' ? { trackDownloadId: payload } : payload,
        { jobId, removeOnComplete: true, removeOnFail: true },
      );
      return true;
    } catch (err) {
      this.logger.warn(
        `music ${name} enqueue failed for ${jobId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  private async remove(jobId: string): Promise<boolean> {
    await this.queue.remove(jobId);
    return (await this.queue.getJob(jobId)) == null;
  }

  async onModuleDestroy() {
    await this.queue.close();
  }
}
