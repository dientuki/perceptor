import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicYoutubeHoldService } from '@/queue/music-youtube-hold.service';
import {
  NOT_MATCHED_ONLY,
  WAITING_STATUSES,
  YOUTUBE_ROW,
} from './music-acquisition.service';
import { requeueReadingReads } from './youtube-read-requeue';

const TIMER_MARGIN_MS = 100;

// Spec 149, REQ-4 REQ-5 NFR-1
@Injectable()
export class MusicHoldReleaseService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(MusicHoldReleaseService.name);
  private ticking = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: MusicQueueService,
    private readonly hold: MusicYoutubeHoldService,
  ) {}

  onApplicationBootstrap(): void {
    void this.sweepAndLog();
  }

  onModuleDestroy(): void {
    this.disarm();
  }

  arm(until: number): void {
    this.disarm();
    this.timer = setTimeout(
      () => void this.sweepAndLog(),
      Math.max(0, until - Date.now()) + TIMER_MARGIN_MS,
    );
    this.timer.unref();
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(now: Date = new Date()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (await this.hold.active(now)) return;
      const rows = await this.prisma.musicTrackDownload.findMany({
        where: {
          status: { in: WAITING_STATUSES },
          discardedAt: null,
          ...YOUTUBE_ROW,
          ...NOT_MATCHED_ONLY,
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      for (const row of rows) {
        if (!(await this.queue.hasJob(row.id))) {
          await this.queue.enqueue(row.id);
        }
      }
      // Spec 162, REQ-8
      const videos = await this.prisma.musicDiscVideoDownload.findMany({
        where: { status: { in: WAITING_STATUSES } },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      for (const video of videos) {
        if (!(await this.queue.hasDiscVideoJob(video.id))) {
          await this.queue.enqueueDiscVideo(video.id);
        }
      }
      await requeueReadingReads(this.prisma, this.queue);
    } finally {
      this.ticking = false;
    }
  }

  private disarm(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private async sweepAndLog(): Promise<void> {
    try {
      await this.sweep();
    } catch (err) {
      this.logger.warn(
        `music hold release failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
