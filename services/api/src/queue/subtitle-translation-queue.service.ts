import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import {
  SUBTITLE_TRANSLATION_QUEUE,
  SUBTITLE_TRANSLATION_STAGE_JOB,
  SubtitleTranslationJob,
} from '@/queue/types';
import { redisConnection } from '@/queue/connection';

// Spec 105, REQ-11
@Injectable()
export class SubtitleTranslationQueueService implements OnModuleDestroy {
  private readonly queue = new Queue<SubtitleTranslationJob>(
    SUBTITLE_TRANSLATION_QUEUE,
    { connection: redisConnection() },
  );

  async addStageSource(payload: SubtitleTranslationJob) {
    return this.queue.add(SUBTITLE_TRANSLATION_STAGE_JOB, payload, {
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    });
  }

  async onModuleDestroy() {
    await this.queue.close();
  }
}
