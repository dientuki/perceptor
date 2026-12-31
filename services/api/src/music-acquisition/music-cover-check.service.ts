import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import {
  MusicCoverCheckOutcome,
  MusicCoverCheckStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  coverMismatch,
  FileCover,
  fileCoverColumns,
  FileCoverColumns,
} from './file-cover';
import {
  MusicCoverCheck,
  MusicCoverCheckItemDetails,
} from './entities/music-cover-check.entity';
import { MusicAlbumCoverMismatch } from './entities/music-album-cover-mismatch.entity';

const LIBRARY = 'library';
const ORPHAN_ALLOWANCE = 1;
const CHUNK = 1000;
const OPEN: MusicCoverCheckStatus[] = ['QUEUED', 'RUNNING'];
const UNREAD: FileCoverColumns = { coverSha256: null, coverReadAt: null };

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

function running() {
  return i18nError.conflict(ERROR_KEYS.MUSIC_COVER_CHECK_RUNNING);
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Spec 182, REQ-2 REQ-7 REQ-8 NFR-4 NFR-5
@Injectable()
export class MusicCoverCheckService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicCoverCheckService.name);
  private starting = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly roots: MediaRootsService,
    private readonly convertQueue: MusicConvertQueueService,
  ) {}

  // Spec 182, NFR-5
  onApplicationBootstrap() {
    void this.requeueUnstarted().catch((err) =>
      this.logger.warn(`music cover check requeue failed: ${reason(err)}`),
    );
  }

  // Spec 182, NFR-5
  async requeueUnstarted(): Promise<void> {
    const checks = await this.openChecks();
    if (checks.length === 0) return;
    const items = await this.prisma.musicCoverCheckItem.findMany({
      where: {
        checkId: { in: checks },
        outcome: null,
        startedAt: null,
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    await this.enqueue(items.map((item) => item.id));
    for (const id of checks) await this.complete(this.prisma, id);
  }

  async latest(): Promise<MusicCoverCheck | null> {
    const check = await this.prisma.musicCoverCheck.findFirst({
      orderBy: { id: 'desc' },
    });
    if (!check) return null;
    const count = (outcome: MusicCoverCheckOutcome) =>
      this.prisma.musicCoverCheckItem.count({
        where: { checkId: check.id, outcome },
      });
    const read = await count('READ');
    const missing = await count('MISSING');
    const failed = await count('FAILED');
    return {
      id: check.id,
      status: check.status,
      total: check.total,
      processed: read + missing + failed,
      missing,
      failed,
      startedAt: check.startedAt,
      finishedAt: check.finishedAt,
    };
  }

  // Spec 182, REQ-7 REQ-8
  async start(userId: string): Promise<MusicCoverCheck> {
    await this.capabilities.assertMusicEnabled();
    if (this.starting) throw running();
    this.starting = true;
    try {
      const checkId = await this.create(userId);
      const items = await this.prisma.musicCoverCheckItem.findMany({
        where: { checkId },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      await this.enqueue(items.map((item) => item.id));
    } finally {
      this.starting = false;
    }
    return (await this.latest())!;
  }

  private async create(userId: string): Promise<number> {
    if ((await this.openChecks()).length > 0) throw running();
    return this.prisma.$transaction(
      async (tx) => {
        await tx.musicCoverCheck.deleteMany({
          where: { status: 'COMPLETED' },
        });
        const tracks = await tx.musicTrack.findMany({
          where: { filePath: { not: null } },
          select: { id: true },
          orderBy: { id: 'asc' },
        });
        const check = await tx.musicCoverCheck.create({
          data: {
            requestedById: userId,
            total: tracks.length,
            startedAt: new Date(),
            ...(tracks.length === 0
              ? { status: 'COMPLETED' as const, finishedAt: new Date() }
              : {}),
          },
          select: { id: true },
        });
        for (let from = 0; from < tracks.length; from += CHUNK) {
          await tx.musicCoverCheckItem.createMany({
            data: tracks
              .slice(from, from + CHUNK)
              .map((track) => ({ checkId: check.id, trackId: track.id })),
          });
        }
        return check.id;
      },
      { timeout: 60_000 },
    );
  }

  // Spec 182, REQ-7 NFR-5
  async claim(id: number): Promise<MusicCoverCheckItemDetails> {
    const item = await this.prisma.musicCoverCheckItem.findUnique({
      where: { id },
    });
    if (!item || item.outcome !== null) throw gone();
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: item.trackId },
      select: { filePath: true },
    });
    if (!track?.filePath) {
      await this.settle(id, 'MISSING', UNREAD);
      throw gone();
    }

    let outputRoot: string;
    try {
      outputRoot = await this.roots.resolveFromRoot(LIBRARY, '.');
    } catch (err) {
      this.logger.error(
        `music cover check item ${id}: no library root: ${reason(err)}`,
      );
      await this.settle(id, 'FAILED', null);
      throw gone();
    }

    await this.prisma.musicCoverCheckItem.updateMany({
      where: { id, outcome: null, startedAt: null },
      data: { startedAt: new Date() },
    });
    await this.prisma.musicCoverCheck.updateMany({
      where: { id: item.checkId, status: 'QUEUED' },
      data: { status: 'RUNNING' },
    });
    return { id, outputRoot, relativePath: track.filePath };
  }

  // Spec 182, REQ-3 REQ-7 NFR-5
  async finished(
    id: number,
    outcome: MusicCoverCheckOutcome,
    cover: FileCover,
  ): Promise<boolean> {
    const item = await this.prisma.musicCoverCheckItem.findUnique({
      where: { id },
    });
    if (!item) throw gone();
    if (item.outcome !== null) return true;

    const track = await this.prisma.musicTrack.findUnique({
      where: { id: item.trackId },
      select: { filePath: true },
    });
    if (!track) {
      await this.settle(id, 'MISSING', null);
      throw gone();
    }
    if (!track.filePath || outcome === 'MISSING') {
      await this.settle(id, 'MISSING', UNREAD);
      return true;
    }
    if (outcome === 'FAILED') {
      await this.settle(id, 'FAILED', null);
      return true;
    }
    const columns = fileCoverColumns(cover);
    if (columns.coverReadAt === null) {
      this.logger.warn(
        `music cover check item ${id}: reported read with no usable cover`,
      );
      await this.settle(id, 'FAILED', null);
      return true;
    }
    await this.settle(id, 'READ', columns);
    return true;
  }

  // Spec 182, REQ-4 REQ-5 REQ-6
  async mismatch(albumId: number): Promise<MusicAlbumCoverMismatch | null> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: { retagOwedAt: true },
    });
    if (!album || album.retagOwedAt !== null) return null;
    const retagging = await this.prisma.musicAlbumRetag.count({
      where: { albumId, status: { in: ['QUEUED', 'RUNNING'] } },
    });
    if (retagging > 0) return null;

    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId },
      select: {
        id: true,
        discNumber: true,
        position: true,
        title: true,
        titleOverride: true,
        filePath: true,
        fileAdopted: true,
        coverSha256: true,
        coverReadAt: true,
      },
    });
    const mix = coverMismatch(tracks);
    if (!mix) return null;
    const byId = new Map(tracks.map((track) => [track.id, track]));
    return {
      fixable: mix.fixable,
      tracks: mix.trackIds.map((trackId) => {
        const track = byId.get(trackId)!;
        return {
          trackId,
          discNumber: track.discNumber,
          position: track.position,
          title: track.titleOverride ?? track.title,
          adopted: track.fileAdopted,
        };
      }),
    };
  }

  // Spec 182, NFR-5
  async reconcileOrphans(): Promise<number> {
    const checks = await this.openChecks();
    if (checks.length === 0) return 0;
    const items = await this.prisma.musicCoverCheckItem.findMany({
      where: { checkId: { in: checks }, outcome: null },
      select: { id: true, startedAt: true, orphanCount: true },
      orderBy: { id: 'asc' },
    });
    const requeue: number[] = [];
    let orphaned = 0;
    for (const item of items) {
      if (item.startedAt === null) {
        requeue.push(item.id);
        continue;
      }
      orphaned += 1;
      if (item.orphanCount >= ORPHAN_ALLOWANCE) {
        await this.settle(item.id, 'FAILED', null);
        continue;
      }
      const { count } = await this.prisma.musicCoverCheckItem.updateMany({
        where: { id: item.id, outcome: null, orphanCount: item.orphanCount },
        data: { startedAt: null, orphanCount: item.orphanCount + 1 },
      });
      if (count > 0) requeue.push(item.id);
    }
    await this.enqueue(requeue);
    for (const id of checks) await this.complete(this.prisma, id);
    return orphaned;
  }

  private async openChecks(): Promise<number[]> {
    const checks = await this.prisma.musicCoverCheck.findMany({
      where: { status: { in: OPEN } },
      select: { id: true },
    });
    return checks.map((check) => check.id);
  }

  private async enqueue(itemIds: number[]): Promise<void> {
    if (itemIds.length === 0) return;
    if (!(await this.convertQueue.enqueueCoverChecks(itemIds))) {
      this.logger.warn(
        `${itemIds.length} music cover check item(s) not enqueued, the next boot retries them`,
      );
    }
  }

  // Spec 182, REQ-3 NFR-3
  private async settle(
    id: number,
    outcome: MusicCoverCheckOutcome,
    columns: FileCoverColumns | null,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicCoverCheckItem.updateMany({
        where: { id, outcome: null },
        data: { outcome },
      });
      if (count === 0) return;
      const item = await tx.musicCoverCheckItem.findUniqueOrThrow({
        where: { id },
        select: { checkId: true, trackId: true },
      });
      if (columns !== null) {
        await tx.musicTrack.updateMany({
          where: {
            id: item.trackId,
            ...(columns.coverReadAt === null
              ? {}
              : { filePath: { not: null } }),
          },
          data: columns,
        });
      }
      await this.complete(tx, item.checkId);
    });
  }

  private async complete(
    client: Pick<
      Prisma.TransactionClient,
      'musicCoverCheck' | 'musicCoverCheckItem'
    >,
    checkId: number,
  ): Promise<void> {
    const left = await client.musicCoverCheckItem.findFirst({
      where: { checkId, outcome: null },
      select: { id: true },
    });
    if (left) return;
    await client.musicCoverCheck.updateMany({
      where: { id: checkId, status: { in: OPEN } },
      data: { status: 'COMPLETED', finishedAt: new Date() },
    });
  }
}
