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
      await this.promoteLateIdentity();
      const owed = await this.prisma.musicAlbum.findMany({
        where: { retagOwedAt: { not: null } },
        select: { id: true, retagOwedById: true },
        orderBy: { id: 'asc' },
      });
      for (const album of owed) await this.start(album.id, album.retagOwedById);
    } catch (error) {
      this.logger.warn(
        `Owed music retags not started: ${(error as Error).message}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  // Spec 163, REQ-2 REQ-3 REQ-5 REQ-7
  private async promoteLateIdentity(): Promise<void> {
    const marked = await this.prisma.musicAlbum.findMany({
      where: {
        filedWithoutIdentityAt: { not: null },
        editionMbid: { not: null },
      },
      select: { id: true, retagOwedAt: true },
      orderBy: { id: 'asc' },
    });
    for (const album of marked) {
      const owner = await this.prisma.userMusicAlbum.findFirst({
        where: { albumId: album.id },
        select: { userId: true },
        orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
      });
      if (!owner) continue;
      const guard = {
        id: album.id,
        filedWithoutIdentityAt: { not: null },
        editionMbid: { not: null },
      };
      const result =
        album.retagOwedAt === null
          ? await this.prisma.musicAlbum.updateMany({
              where: { ...guard, retagOwedAt: null },
              data: {
                retagOwedAt: new Date(),
                retagOwedById: owner.userId,
                filedWithoutIdentityAt: null,
              },
            })
          : await this.prisma.musicAlbum.updateMany({
              where: guard,
              data: { filedWithoutIdentityAt: null },
            });
      if (result.count > 0) {
        this.logger.log(
          `Album ${album.id} filed without identity is now owed a retag`,
        );
      }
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
