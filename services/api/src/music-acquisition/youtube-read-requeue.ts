import { PrismaService } from '@/prisma/prisma.service';
import { MusicQueueService } from '@/queue/music-queue.service';

// Spec 161, REQ-14
export async function requeueReadingReads(
  prisma: PrismaService,
  queue: MusicQueueService,
): Promise<number> {
  const reads = await prisma.youtubePlaylistRead.findMany({
    where: { state: 'READING' },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  let enqueued = 0;
  for (const read of reads) {
    if (await queue.hasReadJob(read.id)) continue;
    if (await queue.enqueueRead(read.id)) enqueued += 1;
  }
  return enqueued;
}
