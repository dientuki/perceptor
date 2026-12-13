import { Injectable, Logger } from '@nestjs/common';

import { ScheduledTaskHandler } from '../scheduler.registry';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicLibraryService } from '@/music/music-library.service';
import {
  ACQUIRE_DELAY_DAYS,
  daysBefore,
  isDueRelease,
  utcToday,
} from '@/music/release-date';

const MAX_ALBUMS_PER_RUN = 10;

// Spec 155, REQ-5 REQ-6 REQ-7 REQ-8 REQ-9 REQ-10
@Injectable()
export class AcquireMusicTask implements ScheduledTaskHandler {
  private readonly logger = new Logger(AcquireMusicTask.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly library: MusicLibraryService,
  ) {}

  async run(): Promise<{ itemsProcessed: number }> {
    const today = utcToday(new Date());
    const candidates = await this.prisma.musicAlbum.findMany({
      where: {
        users: { some: { autoAcquire: true } },
        status: 'MISSING',
        firstReleaseDate: { lte: daysBefore(today, ACQUIRE_DELAY_DAYS) },
      },
      select: {
        id: true,
        firstReleaseDate: true,
        createdAt: true,
        users: {
          where: { autoAcquire: true },
          // Spec 155, REQ-7
          orderBy: [{ autoAcquireAt: 'asc' }, { userId: 'asc' }],
          select: { userId: true },
        },
      },
    });
    const due = candidates
      .filter((album) => isDueRelease(album.firstReleaseDate, today))
      .sort(
        (a, b) =>
          a.firstReleaseDate!.localeCompare(b.firstReleaseDate!) || a.id - b.id,
      )
      .slice(0, MAX_ALBUMS_PER_RUN);

    let succeeded = 0;
    let failed = 0;

    for (const album of due) {
      try {
        // Spec 155, REQ-8
        if (utcToday(album.createdAt) < album.firstReleaseDate!) {
          const { trackCount } = await this.library.rereadTracklist(album.id);
          if (trackCount === 0) throw new Error('the catalog lists no track');
        }
        await this.acquisition.acquireAlbum(
          album.id,
          album.users[0].userId,
          true,
        );
        succeeded += 1;
      } catch (error) {
        failed += 1;
        this.logger.warn(
          `album ${album.id} not acquired: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    if (failed > 0) {
      throw new Error(
        `acquire_music: ${failed} of ${succeeded + failed} failed, ${succeeded} succeeded`,
      );
    }

    return { itemsProcessed: succeeded };
  }
}
