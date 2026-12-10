import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  MUSIC_CANCEL_CHANNEL,
  MUSIC_QUEUE,
  MUSIC_TRACK_JOB,
  MusicCancelMessage,
  MusicTrackJob,
} from '@/queue/types';
import { redisConnection } from '@/queue/connection';
import { MusicYoutubeHoldService } from '@/queue/music-youtube-hold.service';
import { RedisService } from '@/redis/redis.service';

export const musicTrackJobId = (trackDownloadId: number) =>
  `music-track-${trackDownloadId}`;

// Spec 126, REQ-12 NFR-3
@Injectable()
export class MusicQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(MusicQueueService.name);
  private readonly queue = new Queue<MusicTrackJob>(MUSIC_QUEUE, {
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

  async hasJob(trackDownloadId: number): Promise<boolean> {
    const job = await this.queue.getJob(musicTrackJobId(trackDownloadId));
    return job != null;
  }

  async withdraw(trackDownloadId: number): Promise<boolean> {
    const jobId = musicTrackJobId(trackDownloadId);
    await this.queue.remove(jobId);
    return (await this.queue.getJob(jobId)) == null;
  }

  async publishCancel(trackDownloadId: number): Promise<void> {
    const message: MusicCancelMessage = { trackDownloadId };
    await this.redis.publish(MUSIC_CANCEL_CHANNEL, JSON.stringify(message));
  }

  async onModuleDestroy() {
    await this.queue.close();
  }
}
