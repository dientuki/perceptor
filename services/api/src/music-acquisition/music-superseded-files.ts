import { Logger } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicFilesService } from './music-files.service';

// Spec 146, REQ-5
export const CLEARED_FILE_FACTS = {
  relativePath: null,
  audioContainer: null,
  audioCodec: null,
  audioBitrateKbps: null,
  conversion: null,
  cueStartFrame: null,
  cueEndFrame: null,
  segmentStartMs: null,
  segmentEndMs: null,
};

// Spec 126, REQ-6; Spec 127, REQ-12
export async function dropSupersededFiles(
  prisma: PrismaService,
  files: MusicFilesService,
  logger: Logger,
  trackId: number,
  keepId: number,
  keptPath: string,
): Promise<void> {
  const superseded = await prisma.musicTrackDownload.findMany({
    where: {
      trackId,
      id: { not: keepId },
      discardedAt: { not: null },
      relativePath: { not: null },
    },
    select: {
      id: true,
      relativePath: true,
      cueStartFrame: true,
      discVideoDownloadId: true,
    },
  });
  const cleared: number[] = [];
  for (const old of superseded) {
    try {
      // Spec 141, NFR-2; Spec 162, NFR-2
      if (
        old.cueStartFrame != null ||
        old.discVideoDownloadId != null ||
        old.relativePath === keptPath ||
        (await files.deleteFile(old.relativePath!))
      ) {
        cleared.push(old.id);
      }
    } catch (err) {
      logger.error(
        `could not delete superseded music file of download ${old.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
  if (cleared.length > 0) {
    await prisma.musicTrackDownload.updateMany({
      where: { id: { in: cleared } },
      data: CLEARED_FILE_FACTS,
    });
  }
}
