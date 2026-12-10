import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicRetagService } from './music-retag.service';

// Spec 154, REQ-6
@Injectable()
export class MusicOwedRetagService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicOwedRetagService.name);
  private ticking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly retags: MusicRetagService,
  ) {}

  onApplicationBootstrap(): void {
    void this.sweep();
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const owed = await this.prisma.musicAlbum.findMany({
        where: { retagOwedAt: { not: null } },
        select: { id: true, retagOwedById: true },
        orderBy: { id: 'asc' },
      });
      for (const album of owed) await this.start(album.id, album.retagOwedById);
    } catch (error) {
      this.logger.warn(`Owed music retags not started: ${(error as Error).message}`);
    } finally {
      this.ticking = false;
    }
  }

  private async start(albumId: number, owedById: string | null): Promise<void> {
    try {
      const created = await this.prisma.$transaction((tx) =>
        this.retags.createRetag(tx, albumId, {
          requestedById: owedById ?? '',
          coverOnly: false,
          coverReworkId: null,
        }),
      );
      if ('busy' in created) return;
      for (const id of created.itemIds) await this.retags.enqueue(id);
    } catch (error) {
      this.logger.warn(
        `Owed retag of album ${albumId} not started: ${(error as Error).message}`,
      );
    }
  }
}
