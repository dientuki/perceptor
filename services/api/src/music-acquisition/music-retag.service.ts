import { Injectable, Logger } from '@nestjs/common';
import { MusicAlbumRetagStatus, MusicRetagOutcome } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { SettingsService } from '@/settings/settings.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { ownedAlbumWhere } from '@/music/ownership';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicAcquisitionService } from './music-acquisition.service';
import { MusicCoverService } from './music-cover.service';
import { MusicFilingService } from './music-filing.service';
import { ACTIVE_ROW_WHERE } from './music-source-activity';
import { buildMusicFileTags, musicTagSettings } from './music-file-tags';
import {
  MusicAlbumRetag,
  MusicRetagItemDetails,
} from './entities/music-album-retag.entity';

const LIBRARY = 'library';
const ORPHAN_ALLOWANCE = 1;
const OPEN: MusicAlbumRetagStatus[] = ['QUEUED', 'RUNNING'];
const BUSY_TRACK = [
  'QUEUED',
  'DOWNLOADING',
  'ENCODING',
  'PAUSED',
  'DOWNLOADED',
];

const COUNTER = {
  RETAGGED: 'retagged',
  MISSING: 'missing',
  FAILED: 'failed',
} as const;

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Spec 144, REQ-5 REQ-9 REQ-10 REQ-11 REQ-12 REQ-13 NFR-4
@Injectable()
export class MusicRetagService {
  private readonly logger = new Logger(MusicRetagService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly roots: MediaRootsService,
    private readonly settings: SettingsService,
    private readonly cover: MusicCoverService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly filing: MusicFilingService,
  ) {}

  async latest(albumId: number): Promise<MusicAlbumRetag | null> {
    const run = await this.prisma.musicAlbumRetag.findFirst({
      where: { albumId },
      orderBy: { id: 'desc' },
    });
    if (!run) return null;
    const failedItems = await this.prisma.musicAlbumRetagItem.findMany({
      where: { retagId: run.id, outcome: 'FAILED' },
      select: { trackId: true, reasonKey: true },
    });
    const tracks = await this.prisma.musicTrack.findMany({
      where: { id: { in: failedItems.map((item) => item.trackId) } },
      select: { id: true, discNumber: true, position: true, title: true },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
    });
    const reasonOf = new Map(
      failedItems.map((item) => [item.trackId, item.reasonKey]),
    );
    return {
      id: run.id,
      status: run.status,
      total: run.total,
      processed: run.processed,
      retagged: run.retagged,
      skippedAdopted: run.skippedAdopted,
      missing: run.missing,
      failed: run.failed,
      failures: tracks.map((track) => ({
        trackId: track.id,
        discNumber: track.discNumber,
        position: track.position,
        title: track.title,
        reasonKey: reasonOf.get(track.id) ?? ERROR_KEYS.MUSIC_RETAG_FAILED,
      })),
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
    };
  }

  // Spec 144, REQ-5 REQ-8 REQ-12
  async start(albumId: number, userId: string): Promise<MusicAlbumRetag> {
    await this.capabilities.assertMusicEnabled();
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!album) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);

    const itemIds = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      await this.acquisition.assertNotRetagging(tx, albumId);
      await this.acquisition.assertNotCleaning(tx, albumId);
      const tracks = await tx.musicTrack.findMany({
        where: { albumId },
        select: {
          id: true,
          status: true,
          filePath: true,
          fileAdopted: true,
        },
        orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
      });
      const activeRows = await tx.musicTrackDownload.count({
        where: { ...ACTIVE_ROW_WHERE, mediaSource: { musicAlbumId: albumId } },
      });
      if (
        activeRows > 0 ||
        tracks.some((track) => BUSY_TRACK.includes(track.status))
      ) {
        throw i18nError.conflict(ERROR_KEYS.MUSIC_RETAG_BUSY);
      }

      const filed = tracks.filter((track) => track.filePath !== null);
      const wanted = filed.filter((track) => !track.fileAdopted);
      const skipped = filed.length - wanted.length;
      const run = await tx.musicAlbumRetag.create({
        data: {
          albumId,
          requestedById: userId,
          total: filed.length,
          skippedAdopted: skipped,
          processed: skipped,
          startedAt: new Date(),
          ...(wanted.length === 0
            ? { status: 'COMPLETED' as const, finishedAt: new Date() }
            : {}),
        },
        select: { id: true },
      });
      if (wanted.length === 0) return [];
      await tx.musicAlbumRetagItem.createMany({
        data: wanted.map((track) => ({ retagId: run.id, trackId: track.id })),
      });
      const items = await tx.musicAlbumRetagItem.findMany({
        where: { retagId: run.id },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      return items.map((item) => item.id);
    });

    for (const id of itemIds) await this.enqueue(id);
    return (await this.latest(albumId))!;
  }

  // Spec 144, REQ-6 REQ-7 REQ-13
  async claim(id: number): Promise<MusicRetagItemDetails> {
    const item = await this.openItem(id);
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: item.trackId },
    });
    if (!track) throw gone();
    if (track.filePath === null) {
      await this.settle(id, 'MISSING', null);
      throw gone();
    }
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: track.albumId },
    });
    if (!album) throw gone();

    const { coverSize, genresMax } = musicTagSettings(
      await this.settings.getMap(),
    );
    let coverPath: string | null = null;
    try {
      coverPath = await this.cover.stage(
        {
          id: album.id,
          mbid: album.mbid,
          editionMbid: album.editionMbid,
          coverOriginalUrl: album.coverOriginalUrl,
          source: album.source,
        },
        coverSize,
      );
    } catch (err) {
      this.logger.warn(
        `album ${album.id}: no cover staged for the retag: ${reason(err)}`,
      );
    }

    return {
      id,
      outputRoot: await this.roots.resolveFromRoot(LIBRARY, '.'),
      relativePath: track.filePath,
      coverPath,
      coverSize,
      tags: await buildMusicFileTags(
        this.prisma,
        track,
        album,
        genresMax,
        null,
      ),
    };
  }

  async started(id: number): Promise<boolean> {
    const item = await this.openItem(id);
    await this.prisma.musicAlbumRetagItem.updateMany({
      where: { id, outcome: null, startedAt: null },
      data: { startedAt: new Date() },
    });
    await this.prisma.musicAlbumRetag.updateMany({
      where: { id: item.retagId, status: 'QUEUED' },
      data: { status: 'RUNNING' },
    });
    return true;
  }

  async finished(
    id: number,
    outcome: MusicRetagOutcome,
    reasonKey: string | null,
  ): Promise<boolean> {
    const item = await this.prisma.musicAlbumRetagItem.findUnique({
      where: { id },
    });
    if (!item) throw gone();
    if (item.outcome !== null) return true;
    await this.settle(
      id,
      outcome,
      outcome === 'FAILED'
        ? reasonKey?.slice(0, 100) || ERROR_KEYS.MUSIC_RETAG_FAILED
        : null,
    );
    return true;
  }

  // Spec 144, NFR-4
  async reconcileOrphans(): Promise<number> {
    const runs = await this.prisma.musicAlbumRetag.findMany({
      where: { status: { in: OPEN } },
      select: { id: true, albumId: true },
    });
    if (runs.length === 0) return 0;
    const items = await this.prisma.musicAlbumRetagItem.findMany({
      where: { retagId: { in: runs.map((run) => run.id) }, outcome: null },
      select: { id: true, startedAt: true, orphanCount: true },
      orderBy: { id: 'asc' },
    });
    let orphaned = 0;
    for (const item of items) {
      if (item.startedAt === null) {
        await this.enqueue(item.id);
        continue;
      }
      orphaned += 1;
      if (item.orphanCount >= ORPHAN_ALLOWANCE) {
        await this.settle(
          item.id,
          'FAILED',
          ERROR_KEYS.MUSIC_RETAG_INTERRUPTED,
        );
        continue;
      }
      const { count } = await this.prisma.musicAlbumRetagItem.updateMany({
        where: { id: item.id, outcome: null, orphanCount: item.orphanCount },
        data: { startedAt: null, orphanCount: item.orphanCount + 1 },
      });
      if (count > 0) await this.enqueue(item.id);
    }
    for (const run of runs) {
      if (await this.complete(this.prisma, run.id)) await this.afterRun(run.id);
    }
    return orphaned;
  }

  private async enqueue(itemId: number): Promise<void> {
    if (!(await this.convertQueue.enqueueRetag(itemId))) {
      this.logger.warn(
        `music retag item ${itemId}: not enqueued, the next worker boot retries it`,
      );
    }
  }

  private async openItem(id: number) {
    const item = await this.prisma.musicAlbumRetagItem.findUnique({
      where: { id },
    });
    if (!item || item.outcome !== null) throw gone();
    return item;
  }

  private async settle(
    id: number,
    outcome: MusicRetagOutcome,
    reasonKey: string | null,
  ): Promise<void> {
    const completed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicAlbumRetagItem.updateMany({
        where: { id, outcome: null },
        data: { outcome, reasonKey },
      });
      if (count === 0) return null;
      const item = await tx.musicAlbumRetagItem.findUniqueOrThrow({
        where: { id },
        select: { retagId: true },
      });
      await tx.musicAlbumRetag.update({
        where: { id: item.retagId },
        data: {
          processed: { increment: 1 },
          [COUNTER[outcome]]: { increment: 1 },
        },
      });
      return (await this.complete(tx, item.retagId)) ? item.retagId : null;
    });
    if (completed !== null) await this.afterRun(completed);
  }

  private async complete(
    client: Pick<PrismaService, 'musicAlbumRetag' | 'musicAlbumRetagItem'>,
    retagId: number,
  ): Promise<boolean> {
    const left = await client.musicAlbumRetagItem.count({
      where: { retagId, outcome: null },
    });
    if (left > 0) return false;
    const { count } = await client.musicAlbumRetag.updateMany({
      where: { id: retagId, status: { in: OPEN } },
      data: { status: 'COMPLETED', finishedAt: new Date() },
    });
    return count > 0;
  }

  // Spec 144, REQ-11
  private async afterRun(retagId: number): Promise<void> {
    const run = await this.prisma.musicAlbumRetag.findUnique({
      where: { id: retagId },
      select: { albumId: true, retagged: true },
    });
    if (!run) return;
    await this.filing.dropCoverIfIdle(run.albumId);
    if (run.retagged > 0) await this.filing.notifyAlbum(run.albumId);
  }
}
