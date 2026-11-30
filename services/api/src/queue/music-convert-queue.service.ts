import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  MUSIC_CONVERT_CANCEL_CHANNEL,
  MUSIC_CONVERT_JOB,
  MUSIC_CONVERT_QUEUE,
  MusicConvertCancelMessage,
  MusicConvertJob,
} from '@/queue/types';
import { redisConnection } from '@/queue/connection';
import { RedisService } from '@/redis/redis.service';

export const musicConvertJobId = (trackDownloadId: number) =>
  `music-convert-${trackDownloadId}`;

// Spec 127, REQ-11 NFR-1 NFR-2
@Injectable()
export class MusicConvertQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(MusicConvertQueueService.name);
  private readonly queue = new Queue<MusicConvertJob>(MUSIC_CONVERT_QUEUE, {
    connection: redisConnection(),
  });

  constructor(private readonly redis: RedisService) {}

  async enqueue(trackDownloadId: number): Promise<boolean> {
    const jobId = musicConvertJobId(trackDownloadId);
    try {
      const existing = await this.queue.getJob(jobId);
      if (existing) await existing.remove().catch(() => undefined);
      await this.queue.add(
        MUSIC_CONVERT_JOB,
        { trackDownloadId },
        { jobId, removeOnComplete: true, removeOnFail: true },
      );
      return true;
    } catch (err) {
      this.logger.warn(
        `music conversion enqueue failed for ${jobId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  async withdraw(trackDownloadId: number): Promise<boolean> {
    const jobId = musicConvertJobId(trackDownloadId);
    await this.queue.remove(jobId);
    return (await this.queue.getJob(jobId)) == null;
  }

  async publishCancel(trackDownloadId: number): Promise<void> {
    const message: MusicConvertCancelMessage = { trackDownloadId };
    await this.redis.publish(
      MUSIC_CONVERT_CANCEL_CHANNEL,
      JSON.stringify(message),
    );
  }

  async onModuleDestroy() {
    await this.queue.close();
  }
}
