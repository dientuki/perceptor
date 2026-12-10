import { Injectable, Logger } from '@nestjs/common';
import { MusicCoverReworkStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicRetagService } from './music-retag.service';
import { MusicCoverRework } from './entities/music-cover-rework.entity';

const OPEN: MusicCoverReworkStatus[] = ['QUEUED', 'RUNNING'];

// Spec 153, REQ-5 REQ-9 REQ-10 REQ-11 REQ-13 NFR-3 NFR-5
@Injectable()
export class MusicCoverReworkService {
  private readonly logger = new Logger(MusicCoverReworkService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly retags: MusicRetagService,
  ) {}

  async latest(): Promise<MusicCoverRework | null> {
    const newest = await this.prisma.musicCoverRework.findFirst({
      orderBy: { id: 'desc' },
      select: { id: true },
    });
    if (!newest) return null;
    await this.retags.completeReworkIfDone(newest.id);
    const rework = await this.prisma.musicCoverRework.findUniqueOrThrow({
      where: { id: newest.id },
    });
    const runs = await this.prisma.musicAlbumRetag.findMany({
      where: { coverReworkId: rework.id },
      select: {
        status: true,
        retagged: true,
        skippedAdopted: true,
        missing: true,
        noCover: true,
        failed: true,
      },
    });
    const sum = (
      counter:
        'retagged' | 'skippedAdopted' | 'missing' | 'noCover' | 'failed',
    ) => runs.reduce((total, run) => total + run[counter], 0);
    const open = runs.filter((run) => run.status !== 'COMPLETED').length;

    return {
      id: rework.id,
      status: rework.status,
      albumsTotal: rework.albumsTotal,
      albumsProcessed: rework.albumsTotal - open,
      albumsSkippedBusy: rework.albumsSkippedBusy,
      reworked: sum('retagged'),
      skippedAdopted: sum('skippedAdopted'),
      missing: sum('missing'),
      noCover: sum('noCover'),
      failed: sum('failed'),
      startedAt: rework.startedAt,
      finishedAt: rework.finishedAt,
    };
  }

  async start(userId: string): Promise<MusicCoverRework> {
    await this.capabilities.assertMusicEnabled();
    // Spec 153, NFR-5
    const stale = await this.prisma.musicCoverRework.findMany({
      where: { status: { in: OPEN } },
      select: { id: true },
    });
    for (const { id } of stale) await this.retags.completeReworkIfDone(id);

    const { reworkId, itemIds } = await this.retags.whileCreatingRework(() =>
      this.create(userId),
    );
    await this.retags.completeReworkIfDone(reworkId);
    for (const id of itemIds) await this.retags.enqueue(id);
    return (await this.latest())!;
  }

  private async create(
    userId: string,
  ): Promise<{ reworkId: number; itemIds: number[] }> {
    const running = await this.prisma.musicCoverRework.count({
      where: { status: { in: OPEN } },
    });
    if (running > 0) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_COVER_REWORK_RUNNING);
    }

    // Spec 153, REQ-5
    const filed = await this.prisma.musicTrack.findMany({
      where: { filePath: { not: null }, fileAdopted: false },
      select: { albumId: true },
      orderBy: { albumId: 'asc' },
    });
    const albumIds = [...new Set(filed.map((track) => track.albumId))];
    const rework = await this.prisma.musicCoverRework.create({
      data: {
        requestedById: userId,
        albumsTotal: albumIds.length,
        startedAt: new Date(),
      },
      select: { id: true },
    });

    const itemIds: number[] = [];
    for (const albumId of albumIds) {
      let busy = true;
      try {
        const created = await this.prisma.$transaction((tx) =>
          this.retags.createRetag(tx, albumId, {
            requestedById: userId,
            coverOnly: true,
            coverReworkId: rework.id,
          }),
        );
        if ('itemIds' in created) {
          busy = false;
          itemIds.push(...created.itemIds);
        }
      } catch (err) {
        this.logger.error(
          `album ${albumId}: left out of cover rework ${rework.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      // Spec 153, REQ-9
      if (busy) {
        await this.prisma.musicCoverRework.update({
          where: { id: rework.id },
          data: { albumsSkippedBusy: { increment: 1 } },
        });
      }
    }
    return { reworkId: rework.id, itemIds };
  }
}
