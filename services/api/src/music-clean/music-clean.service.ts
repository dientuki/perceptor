import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import {
  MusicAlbumCleanStatus,
  MusicCleanOutcome,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { ownedAlbumWhere } from '@/music/ownership';
import { MusicLibraryService } from '@/music/music-library.service';
import { PENDING_SWITCH } from '@/music/edition-switch-target';
import { MusicFilingService } from '@/music-acquisition/music-filing.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicTorrentCleanupService } from '@/music-acquisition/music-torrent-cleanup.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { createCleanRun } from '@/music-acquisition/clean-run';
import { ACTIVE_ROW_WHERE } from '@/music-acquisition/music-source-activity';
import { CLEARED_FILE_FACTS } from '@/music-acquisition/music-superseded-files';
import {
  MusicAlbumClean,
  MusicAlbumCleanFailure,
  MusicCleanItemDetails,
} from './entities/music-album-clean.entity';
import { MusicAlbumDiscPlaylistService } from '@/music-playlists/music-album-disc-playlist.service';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';

const LIBRARY = 'library';
const ORPHAN_ALLOWANCE = 1;
const OPEN: MusicAlbumCleanStatus[] = ['QUEUED', 'RUNNING'];
const COUNTER = {
  DELETED: 'deleted',
  MISSING: 'missing',
  REFUSED: 'failed',
  FAILED: 'failed',
} as const;
const BUSY_TRACK = [
  'QUEUED',
  'DOWNLOADING',
  'ENCODING',
  'PAUSED',
  'DOWNLOADED',
];

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

// Spec 146, REQ-1 REQ-2 REQ-4 REQ-7 NFR-3
@Injectable()
export class MusicCleanService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicCleanService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly roots: MediaRootsService,
    private readonly titleStatus: TitleStatusService,
    private readonly filing: MusicFilingService,
    private readonly library: MusicLibraryService,
    private readonly torrentCleanup: MusicTorrentCleanupService,
    private readonly discPlaylists: MusicAlbumDiscPlaylistService,
  ) {}

  // Spec 151, NFR-2 AC-9
  onApplicationBootstrap(): void {
    void this.recoverPendingSwitches().catch((err: unknown) => {
      this.logger.error(
        `pending edition switches not recovered: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  }

  async latest(albumId: number): Promise<MusicAlbumClean | null> {
    const run = await this.prisma.musicAlbumClean.findFirst({
      where: { albumId },
      orderBy: { id: 'desc' },
    });
    if (!run) return null;
    const failedItems = await this.prisma.musicAlbumCleanItem.findMany({
      where: { cleanId: run.id, outcome: { in: ['REFUSED', 'FAILED'] } },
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
    return this.view(
      run,
      tracks.map((track) => ({
        trackId: track.id,
        discNumber: track.discNumber,
        position: track.position,
        title: track.title,
        reasonKey: reasonOf.get(track.id) ?? ERROR_KEYS.MUSIC_CLEAN_FAILED,
      })),
    );
  }

  private view(
    run: Prisma.MusicAlbumCleanGetPayload<object>,
    failures: MusicAlbumCleanFailure[],
  ): MusicAlbumClean {
    return {
      id: run.id,
      status: run.status,
      total: run.total,
      processed: run.processed,
      deleted: run.deleted,
      skippedAdopted: run.skippedAdopted,
      missing: run.missing,
      failed: run.failed,
      failures,
      removeAfter: run.removeAfter,
      removed: run.removed,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      switchAfter: run.switchAfter,
      switched: run.switched,
    };
  }

  cleanableCount(albumId: number): Promise<number> {
    return this.prisma.musicTrack.count({
      where: { albumId, filePath: { not: null }, fileAdopted: false },
    });
  }

  // Spec 146, REQ-1 REQ-2 REQ-4 REQ-7 REQ-8 REQ-12
  async start(
    albumId: number,
    trackIds: number[] | null,
    removeAfter: boolean,
    userId: string,
  ): Promise<MusicAlbumClean> {
    await this.capabilities.assertMusicEnabled();
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!album) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);

    const chosen = trackIds === null ? null : [...new Set(trackIds)];
    if (chosen !== null) {
      const own = await this.prisma.musicTrack.count({
        where: { albumId, id: { in: chosen } },
      });
      if (own !== chosen.length) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_CLEAN_TRACK_INVALID);
      }
    }

    const { run, itemIds } = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      await this.acquisition.assertNotCleaning(tx, albumId);
      await this.acquisition.assertNotRetagging(tx, albumId);
      const tracks = await tx.musicTrack.findMany({
        where: { albumId },
        select: { status: true },
      });
      const activeRows = await tx.musicTrackDownload.count({
        where: { ...ACTIVE_ROW_WHERE, mediaSource: { musicAlbumId: albumId } },
      });
      if (
        activeRows > 0 ||
        tracks.some((track) => BUSY_TRACK.includes(track.status))
      ) {
        throw i18nError.conflict(ERROR_KEYS.MUSIC_CLEAN_BUSY);
      }

      const created = await createCleanRun(tx, {
        albumId,
        userId,
        trackIds: chosen,
        removeAfter,
        replaceSourceId: null,
        includeAdopted: false,
        switchAfter: false,
        switchTarget: null,
      });
      return created!;
    });

    // Spec 146, REQ-11
    for (const id of itemIds) await this.enqueue(id);
    return this.view(run, []);
  }

  // Spec 146, REQ-3 REQ-4 REQ-6 NFR-1
  async claim(id: number): Promise<MusicCleanItemDetails> {
    const item = await this.openItem(id);
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: item.trackId },
    });
    if (!track) throw gone();
    if (track.filePath === null) {
      await this.settle(id, 'MISSING', null);
      throw gone();
    }
    // Spec 147, REQ-8
    if (
      (track.fileAdopted && !item.allowAdopted) ||
      track.filePath !== item.relativePath
    ) {
      return this.refuse(id);
    }
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: track.albumId },
      select: { libraryFolder: true },
    });
    if (!album) throw gone();
    if (album.libraryFolder === null) return this.refuse(id);

    return {
      id,
      outputRoot: await this.roots.resolveFromRoot(LIBRARY, '.'),
      relativePath: item.relativePath,
      albumFolder: album.libraryFolder,
    };
  }

  async started(id: number): Promise<boolean> {
    const item = await this.openItem(id);
    await this.prisma.musicAlbumCleanItem.updateMany({
      where: { id, outcome: null, startedAt: null },
      data: { startedAt: new Date() },
    });
    await this.prisma.musicAlbumClean.updateMany({
      where: { id: item.cleanId, status: 'QUEUED' },
      data: { status: 'RUNNING' },
    });
    return true;
  }

  // Spec 146, REQ-5 REQ-6 REQ-9
  async finished(
    id: number,
    outcome: MusicCleanOutcome,
    reasonKey: string | null,
  ): Promise<boolean> {
    const item = await this.prisma.musicAlbumCleanItem.findUnique({
      where: { id },
    });
    if (!item) throw gone();
    if (item.outcome !== null) return true;
    let stored: string | null = null;
    if (outcome === 'REFUSED') {
      stored = reasonKey?.slice(0, 100) || ERROR_KEYS.MUSIC_CLEAN_REFUSED;
    } else if (outcome === 'FAILED') {
      stored = reasonKey?.slice(0, 100) || ERROR_KEYS.MUSIC_CLEAN_FAILED;
    }
    await this.settle(id, outcome, stored);
    return true;
  }

  // Spec 146, NFR-2
  async reconcileOrphans(): Promise<number> {
    const runs = await this.prisma.musicAlbumClean.findMany({
      where: { status: { in: OPEN } },
      select: { id: true },
    });
    const items = await this.prisma.musicAlbumCleanItem.findMany({
      where: { cleanId: { in: runs.map((run) => run.id) }, outcome: null },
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
          ERROR_KEYS.MUSIC_CLEAN_INTERRUPTED,
        );
        continue;
      }
      const { count } = await this.prisma.musicAlbumCleanItem.updateMany({
        where: { id: item.id, outcome: null, orphanCount: item.orphanCount },
        data: { startedAt: null, orphanCount: item.orphanCount + 1 },
      });
      if (count > 0) await this.enqueue(item.id);
    }
    for (const run of runs) {
      if (await this.complete(this.prisma, run.id)) await this.afterRun(run.id);
    }
    await this.recoverPendingSwitches();
    return orphaned;
  }

  // Spec 151, NFR-2
  private async recoverPendingSwitches(): Promise<void> {
    const runs = await this.prisma.musicAlbumClean.findMany({
      where: { status: 'COMPLETED', ...PENDING_SWITCH },
      select: { id: true, albumId: true, failed: true },
      orderBy: { id: 'asc' },
    });
    for (const run of runs) await this.settleSwitch(run.id, run);
  }

  // Spec 151, REQ-3
  private async settleSwitch(
    cleanId: number,
    run: { albumId: number; failed: number },
  ): Promise<void> {
    if (run.failed === 0) {
      await this.library.applyPendingSwitch(cleanId);
      return;
    }
    const { count } = await this.prisma.musicAlbumClean.updateMany({
      where: { id: cleanId, switched: false },
      data: { switchTarget: Prisma.DbNull },
    });
    if (count > 0) {
      this.logger.warn(
        `album ${run.albumId}: edition switch abandoned (${run.failed} file(s) not deleted)`,
      );
    }
  }

  private async refuse(id: number): Promise<never> {
    await this.settle(id, 'REFUSED', ERROR_KEYS.MUSIC_CLEAN_REFUSED);
    throw gone();
  }

  private async openItem(id: number) {
    const item = await this.prisma.musicAlbumCleanItem.findUnique({
      where: { id },
    });
    if (!item || item.outcome !== null) throw gone();
    return item;
  }

  // Spec 146, REQ-5
  private async settle(
    id: number,
    outcome: MusicCleanOutcome,
    reasonKey: string | null,
  ): Promise<void> {
    const settled = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicAlbumCleanItem.updateMany({
        where: { id, outcome: null },
        data: { outcome, reasonKey },
      });
      if (count === 0) return null;
      const item = await tx.musicAlbumCleanItem.findUniqueOrThrow({
        where: { id },
        select: { cleanId: true, trackId: true, relativePath: true },
      });
      const cleared = outcome === 'DELETED' || outcome === 'MISSING';
      const clean = await tx.musicAlbumClean.findUniqueOrThrow({
        where: { id: item.cleanId },
        select: { replaceSourceId: true },
      });
      // Spec 147, REQ-8
      const spare =
        clean.replaceSourceId === null
          ? {}
          : { mediaSourceId: { not: clean.replaceSourceId } };
      let withdrawn: number | null = null;
      if (!cleared && clean.replaceSourceId !== null) {
        withdrawn = await this.withdrawReplaceRow(
          tx,
          clean.replaceSourceId,
          item.trackId,
        );
      }
      if (cleared) {
        await tx.musicTrack.updateMany({
          where: { id: item.trackId, filePath: item.relativePath },
          // Spec 178, REQ-7; Spec 182, REQ-3
          data: {
            filePath: null,
            fileAdopted: false,
            loudness: null,
            coverSha256: null,
            coverReadAt: null,
          },
        });
        await tx.musicTrackDownload.updateMany({
          where: { trackId: item.trackId, discardedAt: null, ...spare },
          data: { discardedAt: new Date() },
        });
        // Spec 146, REQ-5
        await tx.musicTrackDownload.updateMany({
          where: { trackId: item.trackId, ...spare },
          data: CLEARED_FILE_FACTS,
        });
      }
      await tx.musicAlbumClean.update({
        where: { id: item.cleanId },
        data: {
          processed: { increment: 1 },
          [COUNTER[outcome]]: { increment: 1 },
        },
      });
      return {
        trackId: cleared || withdrawn !== null ? item.trackId : null,
        withdrawnFrom: withdrawn,
        completed: (await this.complete(tx, item.cleanId))
          ? item.cleanId
          : null,
      };
    });
    if (!settled) return;
    if (settled.trackId !== null) {
      await this.titleStatus.recomputeMusicTrack(settled.trackId);
    }
    if (settled.withdrawnFrom !== null) {
      await this.torrentCleanup.finishIfDone(settled.withdrawnFrom);
    }
    if (settled.completed !== null) await this.afterRun(settled.completed);
  }

  // Spec 147, REQ-9
  private async withdrawReplaceRow(
    tx: Prisma.TransactionClient,
    sourceId: number,
    trackId: number,
  ): Promise<number | null> {
    const row = await tx.musicTrackDownload.findFirst({
      where: { mediaSourceId: sourceId, trackId, discardedAt: null },
      select: { id: true, sourcePath: true },
    });
    if (!row) return null;
    await tx.musicTrackDownload.updateMany({
      where: { id: row.id, discardedAt: null },
      data: { discardedAt: new Date() },
    });
    if (row.sourcePath !== null) {
      const source = await tx.mediaSource.findUnique({
        where: { id: sourceId },
        select: { unmatchedFiles: true },
      });
      const listed = Array.isArray(source?.unmatchedFiles)
        ? (source.unmatchedFiles as unknown[]).filter(
            (entry): entry is string => typeof entry === 'string',
          )
        : [];
      if (!listed.includes(row.sourcePath)) {
        await tx.mediaSource.update({
          where: { id: sourceId },
          data: { unmatchedFiles: [...listed, row.sourcePath] },
        });
      }
    }
    return sourceId;
  }

  // Spec 146, REQ-10 REQ-11
  private async afterRun(cleanId: number): Promise<void> {
    const run = await this.prisma.musicAlbumClean.findUnique({
      where: { id: cleanId },
      select: {
        albumId: true,
        deleted: true,
        failed: true,
        removeAfter: true,
        switchAfter: true,
        requestedById: true,
      },
    });
    if (!run) return;
    // Spec 151, REQ-1 REQ-3
    if (run.switchAfter) await this.settleSwitch(cleanId, run);
    // Spec 161, REQ-17
    await this.discPlaylists.applyCompletedClean(cleanId);
    // Spec 147, REQ-8
    await this.filing.enqueuePendingForAlbum(run.albumId);
    await this.filing.dropCoverIfIdle(run.albumId);
    if (run.deleted > 0) await this.filing.notifyAlbum(run.albumId);
    // Spec 156, REQ-7 REQ-9
    await oweDeviceRebuilds(this.prisma, { albumIds: [run.albumId] });
    if (!run.removeAfter || run.failed > 0) return;
    try {
      await this.library.removeAlbum(run.albumId, run.requestedById);
      await this.prisma.musicAlbumClean.updateMany({
        where: { id: cleanId },
        data: { removed: true },
      });
      this.logger.log(`album ${run.albumId}: removed after its clean`);
    } catch (err) {
      this.logger.error(
        `album ${run.albumId}: not removed after its clean: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private async complete(
    client: Pick<PrismaService, 'musicAlbumClean' | 'musicAlbumCleanItem'>,
    cleanId: number,
  ): Promise<boolean> {
    const left = await client.musicAlbumCleanItem.count({
      where: { cleanId, outcome: null },
    });
    if (left > 0) return false;
    const { count } = await client.musicAlbumClean.updateMany({
      where: { id: cleanId, status: { in: OPEN } },
      data: { status: 'COMPLETED', finishedAt: new Date() },
    });
    return count > 0;
  }

  private async enqueue(itemId: number): Promise<void> {
    if (!(await this.convertQueue.enqueueClean(itemId))) {
      this.logger.warn(
        `music clean item ${itemId}: not enqueued, the next worker boot retries it`,
      );
    }
  }
}
