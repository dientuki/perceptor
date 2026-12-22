import { Module } from '@nestjs/common';
import { AutoAcquireQueueService } from './auto-acquire-queue.service';

// Spec 176, REQ-3
@Module({
  providers: [AutoAcquireQueueService],
  exports: [AutoAcquireQueueService],
})
export class AutoAcquireQueueModule {}
