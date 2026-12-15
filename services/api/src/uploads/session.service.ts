import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import {
  openMusicSessionWhere,
  openMusicTrackSessionWhere,
} from '@/music-acquisition/music-upload-session';

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  findOpenSeasonSession(mediaSourceId: number, userId: string) {
    return this.prisma.mediaSource.findFirst({
      where: {
        id: mediaSourceId,
        kind: 'LOCAL_FOLDER',
        status: 'PENDING',
        seasonId: { not: null },
        season: { show: { users: { some: { userId } } } },
      },
    });
  }

  // Spec 147, REQ-4 NFR-3
  findOpenMusicSession(mediaSourceId: number, userId: string) {
    return this.prisma.mediaSource.findFirst({
      where: openMusicSessionWhere(mediaSourceId, userId),
    });
  }

  // Spec 170, REQ-5
  findOpenMusicTrackSession(mediaSourceId: number, userId: string) {
    return this.prisma.mediaSource.findFirst({
      where: openMusicTrackSessionWhere(mediaSourceId, userId),
    });
  }
}
