import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import { redisConnection } from '@/queue/connection';

// Spec 176, REQ-1
export const AUTO_ACQUIRE_QUEUE = 'auto-acquire';
export const AUTO_ACQUIRE_SEARCH_JOB = 'search';
export const AUTO_ACQUIRE_DELAY_MS = 5 * 60 * 1000;

export type AutoAcquireKind = 'movie' | 'show';

export type AutoAcquireJob = {
  kind: AutoAcquireKind;
  id: number;
};

export type AutoAcquireHandler = (job: AutoAcquireJob) => Promise<void>;

@Injectable()
export class AutoAcquireQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(AutoAcquireQueueService.name);

  private readonly queue = new Queue<AutoAcquireJob>(AUTO_ACQUIRE_QUEUE, {
    connection: redisConnection(),
  });

  private worker: Worker<AutoAcquireJob> | null = null;

  // Spec 176, NFR-1
  setHandler(handler: AutoAcquireHandler) {
    this.worker = new Worker<AutoAcquireJob>(
      AUTO_ACQUIRE_QUEUE,
      (job) => handler(job.data),
      { connection: redisConnection(), concurrency: 1 },
    );
    this.worker.on('error', (error) => {
      this.logger.warn(`auto-acquire worker error: ${String(error)}`);
    });
  }

  // Spec 176, REQ-1 REQ-3 REQ-7
  async schedule(kind: AutoAcquireKind, id: number): Promise<void> {
    await this.queue.add(
      AUTO_ACQUIRE_SEARCH_JOB,
      { kind, id },
      {
        jobId: jobId(kind, id),
        delay: AUTO_ACQUIRE_DELAY_MS,
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }

  // Spec 176, REQ-2
  async cancel(kind: AutoAcquireKind, id: number): Promise<void> {
    await this.queue.remove(jobId(kind, id));
  }

  // Spec 176, NFR-1
  async onModuleDestroy() {
    await this.worker?.close(true);
    await this.queue.close();
  }
}

function jobId(kind: AutoAcquireKind, id: number): string {
  return `${kind}-${id}`;
}
