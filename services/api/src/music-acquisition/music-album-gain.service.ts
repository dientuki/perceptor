import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MusicAlbumGainOutcome, MusicAlbumRetagStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';
import { MusicAcquisitionService } from './music-acquisition.service';
import { MusicFilingService } from './music-filing.service';
import { MusicRetagService } from './music-retag.service';
import { earnsAlbumGain } from './owed-gain';
import { MusicAlbumGainDetails } from './entities/music-album-gain.entity';

const LIBRARY = 'library';
const ORPHAN_ALLOWANCE = 1;
const OPEN: MusicAlbumRetagStatus[] = ['QUEUED', 'RUNNING'];

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

// Spec 178, REQ-6 REQ-10 REQ-13 NFR-5 NFR-6
@Injectable()
export class MusicAlbumGainService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicAlbumGainService.name);
  private ticking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly roots: MediaRootsService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly retags: MusicRetagService,
    private readonly filing: MusicFilingService,
  ) {}

  onApplicationBootstrap(): void {
    void this.sweep();
  }

  // Spec 178, REQ-10
  @Cron(CronExpression.EVERY_MINUTE)
  async sweep(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const owed = await this.prisma.musicAlbum.findMany({
        where: { gainOwedAt: { not: null } },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      for (const album of owed) await this.start(album.id);
    } catch (error) {
      this.logger.warn(
        `Owed music album gains not started: ${(error as Error).message}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  // Spec 178, REQ-6 REQ-7 REQ-10
  private async start(albumId: number): Promise<void> {
    try {
      const id = await this.prisma.$transaction(async (tx) => {
        await this.acquisition.lockAlbum(tx, albumId);
        if ((await this.retags.busyReason(tx, albumId)) !== null) return null;
        const { count } = await tx.musicAlbum.updateMany({
          where: { id: albumId, gainOwedAt: { not: null } },
          data: { gainOwedAt: null },
        });
        if (count === 0) return null;
        const tracks = await tx.musicTrack.findMany({
          where: { albumId },
          select: { filePath: true, fileAdopted: true, loudness: true },
        });
        if (!earnsAlbumGain(tracks)) return null;
        const run = await tx.musicAlbumGain.create({
          data: { albumId },
          select: { id: true },
        });
        return run.id;
      });
      if (id === null) return;
      this.logger.log(`album ${albumId}: album gain ${id} started`);
      await this.enqueue(id);
    } catch (error) {
      this.logger.warn(
        `Owed album gain of album ${albumId} not started: ${(error as Error).message}`,
      );
    }
  }

  // Spec 178, REQ-6 REQ-8 REQ-12
  async claim(id: number): Promise<MusicAlbumGainDetails> {
    const run = await this.openRun(id);
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId: run.albumId },
      select: {
        id: true,
        filePath: true,
        fileAdopted: true,
        loudness: true,
      },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
    });
    const files = tracks.flatMap((track) =>
      track.filePath === null || track.fileAdopted
        ? []
        : [
            {
              trackId: track.id,
              relativePath: track.filePath,
              silent: track.loudness === 'SILENT',
            },
          ],
    );
    // Spec 178, REQ-7 REQ-12
    if (files.length !== tracks.length) {
      await this.finished(id, 'FAILED', 0, ERROR_KEYS.MUSIC_RETAG_UNWRITABLE);
      throw gone();
    }
    return {
      id,
      outputRoot: await this.roots.resolveFromRoot(LIBRARY, '.'),
      files,
    };
  }

  async started(id: number): Promise<boolean> {
    await this.openRun(id);
    await this.prisma.musicAlbumGain.updateMany({
      where: { id, status: { in: OPEN }, startedAt: null },
      data: { status: 'RUNNING', startedAt: new Date() },
    });
    return true;
  }

  // Spec 178, REQ-13 NFR-4 NFR-6
  async finished(
    id: number,
    outcome: MusicAlbumGainOutcome,
    written: number,
    reasonKey: string | null,
  ): Promise<boolean> {
    const run = await this.prisma.musicAlbumGain.findUnique({ where: { id } });
    if (!run) throw gone();
    if (run.status === 'COMPLETED') return true;
    const stored =
      outcome === 'FAILED'
        ? reasonKey?.slice(0, 100) || ERROR_KEYS.MUSIC_RETAG_FAILED
        : null;
    const { count } = await this.prisma.musicAlbumGain.updateMany({
      where: { id, status: { in: OPEN } },
      data: {
        status: 'COMPLETED',
        outcome,
        written,
        reasonKey: stored,
        finishedAt: new Date(),
      },
    });
    if (count === 0) return true;
    if (stored !== null) {
      this.logger.warn(
        `album ${run.albumId}: album gain ${id} failed: ${stored} (${written} file(s) written)`,
      );
    }
    if (written > 0) {
      await this.filing.notifyAlbum(run.albumId);
      // Spec 156, REQ-7
      await oweDeviceRebuilds(this.prisma, { albumIds: [run.albumId] });
    }
    return true;
  }

  // Spec 178, NFR-5
  async reconcileOrphans(): Promise<number> {
    const runs = await this.prisma.musicAlbumGain.findMany({
      where: { status: { in: OPEN } },
      select: { id: true, startedAt: true, orphanCount: true },
      orderBy: { id: 'asc' },
    });
    let orphaned = 0;
    for (const run of runs) {
      if (run.startedAt === null) {
        await this.enqueue(run.id);
        continue;
      }
      orphaned += 1;
      if (run.orphanCount >= ORPHAN_ALLOWANCE) {
        await this.finished(
          run.id,
          'FAILED',
          0,
          ERROR_KEYS.MUSIC_RETAG_INTERRUPTED,
        );
        continue;
      }
      const { count } = await this.prisma.musicAlbumGain.updateMany({
        where: {
          id: run.id,
          status: { in: OPEN },
          orphanCount: run.orphanCount,
        },
        data: { startedAt: null, orphanCount: run.orphanCount + 1 },
      });
      if (count > 0) await this.enqueue(run.id);
    }
    return orphaned;
  }

  private async openRun(id: number) {
    const run = await this.prisma.musicAlbumGain.findUnique({ where: { id } });
    if (!run || run.status === 'COMPLETED') throw gone();
    return run;
  }

  private async enqueue(id: number): Promise<void> {
    if (!(await this.convertQueue.enqueueAlbumGain(id))) {
      this.logger.warn(
        `music album gain ${id}: not enqueued, the next worker boot retries it`,
      );
    }
  }
}
