import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { redisConnection } from '@/queue/connection';

// Spec 105: api-internal. Neither produced nor consumed by the worker service.
export const SUBTITLE_TRANSLATION_RUN_QUEUE = 'subtitle-translation-run';
export const SUBTITLE_TRANSLATION_RUN_JOB = 'translate';

export type SubtitleTranslationRunJob = {
  subtitleTranslationId: number;
};

export type SubtitleTranslationRunHandler = (id: number) => Promise<void>;

// Spec 105, REQ-10
@Injectable()
export class SubtitleTranslationRunQueueService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(SubtitleTranslationRunQueueService.name);

  private readonly queue = new Queue<SubtitleTranslationRunJob>(
    SUBTITLE_TRANSLATION_RUN_QUEUE,
    { connection: redisConnection() },
  );

  private worker: Worker<SubtitleTranslationRunJob> | null = null;

  private handler: SubtitleTranslationRunHandler | null = null;

  setHandler(handler: SubtitleTranslationRunHandler) {
    this.handler = handler;
  }

  onModuleInit() {
    this.worker = new Worker<SubtitleTranslationRunJob>(
      SUBTITLE_TRANSLATION_RUN_QUEUE,
      (job) => this.dispatch(job.data.subtitleTranslationId),
      { connection: redisConnection(), concurrency: 1 },
    );
    this.worker.on('error', (error) => {
      this.logger.warn(
        `subtitle-translation-run worker error: ${String(error)}`,
      );
    });
  }

  async addTranslate(subtitleTranslationId: number) {
    return this.queue.add(
      SUBTITLE_TRANSLATION_RUN_JOB,
      { subtitleTranslationId },
      { attempts: 1, removeOnComplete: true, removeOnFail: true },
    );
  }

  private async dispatch(id: number): Promise<void> {
    if (!this.handler) {
      this.logger.warn(
        `Run of subtitle translation ${id} dropped: no handler registered`,
      );
      return;
    }

    try {
      await this.handler(id);
    } catch (error) {
      this.logger.error(
        `Subtitle translation ${id} handler threw: ${String(error)}`,
      );
    }
  }

  async onModuleDestroy() {
    await this.worker?.close();
    await this.queue.close();
  }
}
