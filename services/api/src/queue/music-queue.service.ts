import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  MUSIC_CANCEL_CHANNEL,
  MUSIC_DISC_VIDEO_JOB,
  MUSIC_QUEUE,
  MUSIC_TRACK_JOB,
  MUSIC_YOUTUBE_PLAYLIST_JOB,
  MusicCancelMessage,
  MusicDiscVideoJob,
  MusicTrackJob,
  MusicYoutubePlaylistJob,
} from '@/queue/types';
import { redisConnection } from '@/queue/connection';
import { MusicYoutubeHoldService } from '@/queue/music-youtube-hold.service';
import { RedisService } from '@/redis/redis.service';

export const musicTrackJobId = (trackDownloadId: number) =>
  `music-track-${trackDownloadId}`;

export const musicYoutubePlaylistJobId = (youtubePlaylistReadId: number) =>
  `music-youtube-playlist-${youtubePlaylistReadId}`;

// Spec 162, NFR-4
export const musicDiscVideoJobId = (discVideoDownloadId: number) =>
  `music-disc-video-${discVideoDownloadId}`;

// Spec 126, REQ-12 NFR-3
@Injectable()
export class MusicQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(MusicQueueService.name);
  private readonly queue = new Queue<
    MusicTrackJob | MusicYoutubePlaylistJob | MusicDiscVideoJob
  >(MUSIC_QUEUE, {
    connection: redisConnection(),
  });

  constructor(
    private readonly redis: RedisService,
    private readonly hold: MusicYoutubeHoldService,
  ) {}

  async enqueue(trackDownloadId: number): Promise<boolean> {
    // Spec 149, REQ-5
    if (await this.hold.active(new Date())) return true;
    const jobId = musicTrackJobId(trackDownloadId);
    try {
      const existing = await this.queue.getJob(jobId);
      if (existing) await existing.remove().catch(() => undefined);
      await this.queue.add(
        MUSIC_TRACK_JOB,
        { trackDownloadId },
        { jobId, removeOnComplete: true, removeOnFail: true },
      );
      return true;
    } catch (err) {
      this.logger.warn(
        `music enqueue failed for ${jobId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  // Spec 161, REQ-3 REQ-4
  async enqueueRead(youtubePlaylistReadId: number): Promise<boolean> {
    if (await this.hold.active(new Date())) return true;
    const jobId = musicYoutubePlaylistJobId(youtubePlaylistReadId);
    try {
      const existing = await this.queue.getJob(jobId);
      if (existing) await existing.remove().catch(() => undefined);
      await this.queue.add(
        MUSIC_YOUTUBE_PLAYLIST_JOB,
        { youtubePlaylistReadId },
        { jobId, lifo: true, removeOnComplete: true, removeOnFail: true },
      );
      return true;
    } catch (err) {
      this.logger.warn(
        `music read enqueue failed for ${jobId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  async hasReadJob(youtubePlaylistReadId: number): Promise<boolean> {
    const job = await this.queue.getJob(
      musicYoutubePlaylistJobId(youtubePlaylistReadId),
    );
    return job != null;
  }

  async withdrawRead(youtubePlaylistReadId: number): Promise<boolean> {
    const jobId = musicYoutubePlaylistJobId(youtubePlaylistReadId);
    await this.queue.remove(jobId);
    return (await this.queue.getJob(jobId)) == null;
  }

  async hasJob(trackDownloadId: number): Promise<boolean> {
    const job = await this.queue.getJob(musicTrackJobId(trackDownloadId));
    return job != null;
  }

  async withdraw(trackDownloadId: number): Promise<boolean> {
    const jobId = musicTrackJobId(trackDownloadId);
    await this.queue.remove(jobId);
    return (await this.queue.getJob(jobId)) == null;
  }

  // Spec 162, REQ-8 REQ-14
  async enqueueDiscVideo(discVideoDownloadId: number): Promise<boolean> {
    if (await this.hold.active(new Date())) return true;
    const jobId = musicDiscVideoJobId(discVideoDownloadId);
    try {
      const existing = await this.queue.getJob(jobId);
      if (existing) await existing.remove().catch(() => undefined);
      await this.queue.add(
        MUSIC_DISC_VIDEO_JOB,
        { discVideoDownloadId },
        { jobId, removeOnComplete: true, removeOnFail: true },
      );
      return true;
    } catch (err) {
      this.logger.warn(
        `music disc video enqueue failed for ${jobId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  async hasDiscVideoJob(discVideoDownloadId: number): Promise<boolean> {
    const job = await this.queue.getJob(
      musicDiscVideoJobId(discVideoDownloadId),
    );
    return job != null;
  }

  async withdrawDiscVideo(discVideoDownloadId: number): Promise<boolean> {
    const jobId = musicDiscVideoJobId(discVideoDownloadId);
    await this.queue.remove(jobId);
    return (await this.queue.getJob(jobId)) == null;
  }

  // Spec 162, NFR-4
  async publishCancel(
    target: number | { discVideoDownloadId: number },
  ): Promise<void> {
    const message: MusicCancelMessage =
      typeof target === 'number'
        ? { trackDownloadId: target }
        : { discVideoDownloadId: target.discVideoDownloadId };
    await this.redis.publish(MUSIC_CANCEL_CHANNEL, JSON.stringify(message));
  }

  async onModuleDestroy() {
    await this.queue.close();
  }
}
