import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { hasOpenClean } from './clean-run';
import { awaitsEnrichment, isHolding, PENDING_FILING } from './filing-hold';

const HOLD_FIELDS = {
  source: true,
  editionSource: true,
  enrichmentCheckedAt: true,
  filingHoldSince: true,
} as const;

// Spec 157, REQ-2 REQ-3 REQ-5
@Injectable()
export class MusicFilingHoldService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicFilingHoldService.name);
  private ticking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly convertQueue: MusicConvertQueueService,
  ) {}

  // Spec 157, REQ-2
  async enqueueOrHold(rowId: number, albumId: number): Promise<boolean> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: HOLD_FIELDS,
    });
    const now = new Date();
    if (!album || !isHolding(album, now)) {
      await this.prisma.musicTrackDownload.updateMany({
        where: { id: rowId, filingHeldAt: { not: null } },
        data: { filingHeldAt: null },
      });
      return this.convertQueue.enqueueFiling(rowId);
    }
    await this.prisma.musicAlbum.updateMany({
      where: { id: albumId, filingHoldSince: null },
      data: { filingHoldSince: now },
    });
    await this.prisma.musicTrackDownload.updateMany({
      where: { id: rowId, ...PENDING_FILING, fileStartedAt: null },
      data: { filingHeldAt: now },
    });
    return false;
  }

  // Spec 157, REQ-5
  onApplicationBootstrap(): void {
    void this.release();
  }

  // Spec 157, REQ-5
  @Cron(CronExpression.EVERY_MINUTE)
  async release(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.sweep();
    } catch (error) {
      this.logger.warn(
        `Held music filings not released: ${(error as Error).message}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  private async sweep(): Promise<void> {
    const held = await this.prisma.musicTrackDownload.findMany({
      where: {
        ...PENDING_FILING,
        fileStartedAt: null,
        filingHeldAt: { not: null },
      },
      select: { id: true, mediaSourceId: true },
      orderBy: { id: 'asc' },
    });
    if (held.length === 0) return;
    const sources = await this.prisma.mediaSource.findMany({
      where: { id: { in: [...new Set(held.map((row) => row.mediaSourceId))] } },
      select: { id: true, musicAlbumId: true },
    });
    const albumOfSource = new Map(sources.map((s) => [s.id, s.musicAlbumId]));
    const byAlbum = new Map<number, number[]>();
    for (const row of held) {
      const albumId = albumOfSource.get(row.mediaSourceId);
      if (albumId === null || albumId === undefined) continue;
      byAlbum.set(albumId, [...(byAlbum.get(albumId) ?? []), row.id]);
    }
    const albums = await this.prisma.musicAlbum.findMany({
      where: { id: { in: [...byAlbum.keys()] } },
      select: { id: true, ...HOLD_FIELDS },
    });
    const now = new Date();
    for (const album of albums) {
      if (isHolding(album, now)) continue;
      if (await hasOpenClean(this.prisma, album.id)) continue;
      let released = 0;
      for (const rowId of byAlbum.get(album.id) ?? []) {
        const { count } = await this.prisma.musicTrackDownload.updateMany({
          where: {
            id: rowId,
            ...PENDING_FILING,
            fileStartedAt: null,
            filingHeldAt: { not: null },
          },
          data: { filingHeldAt: null },
        });
        if (count !== 1) continue;
        released += 1;
        if (!(await this.convertQueue.enqueueFiling(rowId)))
          this.logger.warn(
            `music filing of row ${rowId} not queued after its hold; the next api boot retries it`,
          );
      }
      if (released > 0 && awaitsEnrichment(album))
        this.logger.log(
          `music filing hold of album ${album.id} ended at its deadline without settled enrichment`,
        );
    }
  }
}
