import { Injectable } from '@nestjs/common';

import { ScheduledTaskHandler } from '../scheduler.registry';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicRegistrationService } from '@/music/music-registration.service';

const REFRESH_WINDOW_DAYS = 30;
const REFRESH_SPREAD_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

// Spec 145, REQ-3 REQ-4 REQ-5
@Injectable()
export class RefreshArtistsTask implements ScheduledTaskHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registration: MusicRegistrationService,
  ) {}

  async run(): Promise<{ itemsProcessed: number }> {
    const followed = { users: { some: {} } };
    const total = await this.prisma.musicArtist.count({ where: followed });
    const batch = Math.max(1, Math.ceil(total / REFRESH_SPREAD_DAYS));
    const cutoff = new Date(Date.now() - REFRESH_WINDOW_DAYS * DAY_MS);

    const due = await this.prisma.musicArtist.findMany({
      where: {
        ...followed,
        OR: [
          { discographySyncedAt: null },
          { discographySyncedAt: { lt: cutoff } },
        ],
      },
      select: { id: true },
      // Spec 145, REQ-4
      orderBy: [
        { discographyAttemptedAt: { sort: 'asc', nulls: 'first' } },
        { discographySyncedAt: { sort: 'asc', nulls: 'first' } },
        { id: 'asc' },
      ],
    });

    let succeeded = 0;
    let failed = 0;

    for (const artist of due) {
      if (succeeded + failed >= batch) break;
      if (!(await this.registration.claimDiscography(artist.id))) continue;
      try {
        if (await this.registration.syncDiscographyClaimed(artist.id))
          succeeded += 1;
        else failed += 1;
      } catch {
        failed += 1;
      }
    }

    if (failed > 0) {
      throw new Error(
        `refresh_artists: ${failed} of ${succeeded + failed} failed, ${succeeded} succeeded`,
      );
    }

    return { itemsProcessed: succeeded };
  }
}
