import { Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { createCleanRun } from './clean-run';

// Spec 170, REQ-8 REQ-9
export async function createTrackReplaceRun(
  tx: Prisma.TransactionClient,
  input: {
    albumId: number;
    trackId: number;
    userId: string;
    replaceSourceId: number;
  },
) {
  return createCleanRun(tx, {
    albumId: input.albumId,
    userId: input.userId,
    trackIds: [input.trackId],
    removeAfter: false,
    replaceSourceId: input.replaceSourceId,
    includeAdopted: true,
    switchAfter: false,
    switchTarget: null,
  });
}

// Spec 170, REQ-9
export async function enqueueTrackReplaceItems(
  queue: Pick<MusicConvertQueueService, 'enqueueClean'>,
  run: { itemIds: number[] } | null,
  logger: Logger,
): Promise<void> {
  if (!run) return;
  for (const id of run.itemIds) {
    if (!(await queue.enqueueClean(id))) {
      logger.warn(
        `music clean item ${id}: not enqueued, the next worker boot retries it`,
      );
    }
  }
}
