import { Injectable, Logger } from '@nestjs/common';
import { posix } from 'node:path';
import {
  MediaStatus,
  MusicAlbumRenameKind,
  MusicAlbumRenameOutcome,
  MusicAlbumRetagStatus,
  MusicRetagOutcome,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { SettingsService } from '@/settings/settings.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { ownedAlbumWhere } from '@/music/ownership';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS, ErrorKey } from '@/i18n/error-keys';
import { MusicAcquisitionService } from './music-acquisition.service';
import { CoverAlbum, MusicCoverService } from './music-cover.service';
import { MusicFilingService } from './music-filing.service';
import { ACTIVE_ROW_WHERE } from './music-source-activity';
import { buildMusicFileTags, musicTagSettings } from './music-file-tags';
import {
  MusicAlbumRenameDetails,
  MusicAlbumRetag,
  MusicRetagItemDetails,
} from './entities/music-album-retag.entity';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';
import { MusicLibraryPathsService } from './music-library-paths.service';
import { renamedStem } from './library-path';
import { FileCover, fileCoverColumns } from './file-cover';

const LIBRARY = 'library';
const ORPHAN_ALLOWANCE = 1;
const OPEN: MusicAlbumRetagStatus[] = ['QUEUED', 'RUNNING'];
const BUSY_TRACK: MediaStatus[] = [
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
  NO_COVER: 'noCover',
} as const;

export type RetagCreation = { busy: ErrorKey } | { itemIds: number[] };

type RetagOrigin = {
  requestedById: string;
  coverOnly: boolean;
  coverReworkId: number | null;
  // Spec 144, REQ-21
  rename?: RenameFacts & { outcome: 'UNCHANGED' };
};

// Spec 144, REQ-19 REQ-21
export type RenameFacts = {
  // Spec 171, REQ-1
  kind?: MusicAlbumRenameKind;
  toCompilation?: boolean | null;
  fromTitle: string;
  toTitle: string | null;
  fromFolder: string;
  toFolder: string;
};

export type RenameStart = { busy: ErrorKey } | { retagId: number };

const RENAME_COLUMNS = (rename: RenameFacts) => ({
  renameKind: rename.kind ?? 'TITLE',
  renameToCompilation: rename.toCompilation ?? null,
  renameFromTitle: rename.fromTitle,
  renameToTitle: rename.toTitle,
  renameFromFolder: rename.fromFolder,
  renameToFolder: rename.toFolder,
});

// Spec 144, REQ-19 AC-14
function folderPrefix(folder: string): string {
  return `${folder.replace(/\/+$/, '')}/`;
}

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
  private creatingRework = false;
  private compilationMoved: ((albumId: number) => Promise<void>) | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly roots: MediaRootsService,
    private readonly settings: SettingsService,
    private readonly cover: MusicCoverService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly filing: MusicFilingService,
    private readonly paths: MusicLibraryPathsService,
  ) {}

  // Spec 171, REQ-10
  onCompilationMoved(listener: (albumId: number) => Promise<void>): void {
    this.compilationMoved = listener;
  }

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
    // Spec 144, REQ-21
    const catalog =
      run.renameFromTitle === null
        ? null
        : await this.prisma.musicAlbum.findUnique({
            where: { id: albumId },
            select: { title: true },
          });
    return {
      id: run.id,
      status: run.status,
      total: run.total,
      processed: run.processed,
      retagged: run.retagged,
      skippedAdopted: run.skippedAdopted,
      missing: run.missing,
      failed: run.failed,
      coverOnly: run.coverOnly,
      noCover: run.noCover,
      failures: tracks.map((track) => ({
        trackId: track.id,
        discNumber: track.discNumber,
        position: track.position,
        title: track.title,
        reasonKey: reasonOf.get(track.id) ?? ERROR_KEYS.MUSIC_RETAG_FAILED,
      })),
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      rename:
        run.renameFromTitle === null
          ? null
          : {
              fromTitle: run.renameFromTitle,
              toTitle: run.renameToTitle ?? catalog?.title ?? '',
              outcome: run.renameOutcome,
              reasonKey: run.renameReasonKey,
              kind: run.renameKind,
              toCompilation: run.renameToCompilation,
            },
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

    const created = await this.prisma.$transaction((tx) =>
      this.createRetag(tx, albumId, {
        requestedById: userId,
        coverOnly: false,
        coverReworkId: null,
      }),
    );
    if ('busy' in created) throw i18nError.conflict(created.busy);

    for (const id of created.itemIds) await this.enqueue(id);
    return (await this.latest(albumId))!;
  }

  // Spec 144, REQ-5 REQ-8 REQ-12; Spec 153, REQ-5 REQ-9
  async createRetag(
    tx: Prisma.TransactionClient,
    albumId: number,
    origin: RetagOrigin,
  ): Promise<RetagCreation> {
    await this.acquisition.lockAlbum(tx, albumId);
    const busy = await this.busyReason(tx, albumId);
    if (busy !== null) return { busy };
    const { rename, ...rest } = origin;
    const run = await tx.musicAlbumRetag.create({
      data: {
        albumId,
        ...rest,
        startedAt: new Date(),
        ...(rename
          ? { ...RENAME_COLUMNS(rename), renameOutcome: rename.outcome }
          : {}),
      },
      select: { id: true },
    });
    return { itemIds: await this.createItems(tx, run.id, albumId, origin) };
  }

  // Spec 144, REQ-5 REQ-19
  async createItems(
    tx: Prisma.TransactionClient,
    retagId: number,
    albumId: number,
    origin: Pick<RetagOrigin, 'coverOnly'>,
  ): Promise<number[]> {
    // Spec 154, REQ-6
    if (!origin.coverOnly) {
      await tx.musicAlbum.updateMany({
        where: { id: albumId },
        data: { retagOwedAt: null, retagOwedById: null },
      });
      // Spec 163, REQ-4
      await tx.musicAlbum.updateMany({
        where: { id: albumId, editionMbid: { not: null } },
        data: { filedWithoutIdentityAt: null },
      });
    }
    const tracks = await tx.musicTrack.findMany({
      where: { albumId },
      select: {
        id: true,
        filePath: true,
        fileAdopted: true,
      },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
    });

    const filed = tracks.filter((track) => track.filePath !== null);
    const wanted = filed.filter((track) => !track.fileAdopted);
    const skipped = filed.length - wanted.length;
    await tx.musicAlbumRetag.update({
      where: { id: retagId },
      data: {
        total: filed.length,
        skippedAdopted: skipped,
        processed: skipped,
        ...(wanted.length === 0
          ? { status: 'COMPLETED' as const, finishedAt: new Date() }
          : {}),
      },
    });
    if (wanted.length === 0) return [];
    await tx.musicAlbumRetagItem.createMany({
      data: wanted.map((track) => ({ retagId, trackId: track.id })),
    });
    const items = await tx.musicAlbumRetagItem.findMany({
      where: { retagId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    return items.map((item) => item.id);
  }

  // Spec 144, REQ-19 REQ-21
  async startRename(
    tx: Prisma.TransactionClient,
    albumId: number,
    requestedById: string,
    rename: RenameFacts,
  ): Promise<RenameStart> {
    await this.acquisition.lockAlbum(tx, albumId);
    const busy = await this.busyReason(tx, albumId);
    if (busy !== null) return { busy };
    const run = await tx.musicAlbumRetag.create({
      data: {
        albumId,
        requestedById,
        coverOnly: false,
        coverReworkId: null,
        startedAt: new Date(),
        ...RENAME_COLUMNS(rename),
      },
      select: { id: true },
    });
    return { retagId: run.id };
  }

  // Spec 144, REQ-19 NFR-8
  async claimRename(retagId: number): Promise<MusicAlbumRenameDetails> {
    const run = await this.prisma.musicAlbumRetag.findUnique({
      where: { id: retagId },
    });
    if (
      !run ||
      run.renameFromFolder === null ||
      run.renameToFolder === null ||
      run.renameOutcome !== null ||
      !OPEN.includes(run.status)
    ) {
      throw gone();
    }
    await this.prisma.musicAlbumRetag.updateMany({
      where: { id: retagId, status: 'QUEUED' },
      data: { status: 'RUNNING' },
    });
    return {
      retagId,
      outputRoot: await this.roots.resolveFromRoot(LIBRARY, '.'),
      fromRelative: run.renameFromFolder,
      toRelative: run.renameToFolder,
      // Spec 171, REQ-4 NFR-2
      moveParent: run.renameKind === 'COMPILATION',
      musicRelative: posix.dirname(posix.dirname(run.renameFromFolder)),
    };
  }

  // Spec 144, REQ-19 REQ-20 REQ-21 NFR-8
  async renamed(
    retagId: number,
    outcome: MusicAlbumRenameOutcome,
    reasonKey: string | null,
  ): Promise<boolean> {
    const run = await this.prisma.musicAlbumRetag.findUnique({
      where: { id: retagId },
    });
    if (!run || run.renameFromFolder === null) throw gone();
    if (run.renameOutcome !== null) return true;

    if (outcome === 'FAILED') {
      await this.prisma.musicAlbumRetag.updateMany({
        where: { id: retagId, renameOutcome: null },
        data: {
          renameOutcome: 'FAILED',
          renameReasonKey:
            reasonKey?.slice(0, 100) || ERROR_KEYS.MUSIC_RENAME_FAILED,
          status: 'COMPLETED',
          finishedAt: new Date(),
        },
      });
      return true;
    }

    const itemIds = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicAlbumRetag.updateMany({
        where: { id: retagId, renameOutcome: null },
        data: { renameOutcome: outcome, renameReasonKey: null },
      });
      if (count === 0) return null;
      if (outcome === 'RENAMED') {
        await this.moveStoredPaths(
          tx,
          run.albumId,
          run.renameFromFolder!,
          run.renameToFolder!,
        );
      }
      // Spec 171, REQ-7
      await tx.musicAlbum.update({
        where: { id: run.albumId },
        data:
          run.renameKind === 'COMPILATION'
            ? { compilation: run.renameToCompilation === true }
            : { titleOverride: run.renameToTitle },
      });
      return this.createItems(tx, retagId, run.albumId, run);
    });
    if (itemIds === null) return true;
    // Spec 171, REQ-10
    if (run.renameKind === 'COMPILATION' && run.renameToCompilation === true) {
      await this.notifyCompilationMoved(run.albumId);
    }
    for (const id of itemIds) await this.enqueue(id);
    if (itemIds.length === 0) await this.afterRun(retagId);
    return true;
  }

  // Spec 171, REQ-10
  private async notifyCompilationMoved(albumId: number): Promise<void> {
    if (this.compilationMoved === null) return;
    try {
      await this.compilationMoved(albumId);
    } catch (err) {
      this.logger.warn(
        `album ${albumId}: track artists not linked after the move: ${reason(err)}`,
      );
    }
  }

  // Spec 144, REQ-19 AC-14
  private async moveStoredPaths(
    tx: Prisma.TransactionClient,
    albumId: number,
    from: string,
    to: string,
  ): Promise<void> {
    await tx.musicAlbum.update({
      where: { id: albumId },
      data: { libraryFolder: to },
    });
    const prefix = folderPrefix(from);
    const tracks = await tx.musicTrack.findMany({
      where: { albumId, filePath: { not: null } },
      select: { id: true, filePath: true },
    });
    for (const track of tracks) {
      if (!track.filePath?.startsWith(prefix)) continue;
      await tx.musicTrack.update({
        where: { id: track.id },
        data: {
          filePath: `${folderPrefix(to)}${track.filePath.slice(prefix.length)}`,
        },
      });
    }
  }

  // Spec 144, REQ-12; Spec 154, REQ-7
  async busyReason(
    tx: Prisma.TransactionClient,
    albumId: number,
  ): Promise<ErrorKey | null> {
    if (await this.acquisition.isRetagging(tx, albumId)) {
      return ERROR_KEYS.MUSIC_RETAG_RUNNING;
    }
    if (await this.acquisition.isCleaning(tx, albumId)) {
      return ERROR_KEYS.MUSIC_CLEAN_RUNNING;
    }
    const busyTracks = await tx.musicTrack.count({
      where: { albumId, status: { in: BUSY_TRACK } },
    });
    const activeRows = await tx.musicTrackDownload.count({
      where: { ...ACTIVE_ROW_WHERE, mediaSource: { musicAlbumId: albumId } },
    });
    return busyTracks > 0 || activeRows > 0
      ? ERROR_KEYS.MUSIC_RETAG_BUSY
      : null;
  }

  // Spec 153, REQ-11
  async whileCreatingRework<T>(work: () => Promise<T>): Promise<T> {
    if (this.creatingRework) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_COVER_REWORK_RUNNING);
    }
    this.creatingRework = true;
    try {
      return await work();
    } finally {
      this.creatingRework = false;
    }
  }

  // Spec 153, REQ-10 NFR-5
  async completeReworkIfDone(reworkId: number): Promise<void> {
    if (this.creatingRework) return;
    const open = await this.prisma.musicAlbumRetag.count({
      where: { coverReworkId: reworkId, status: { in: OPEN } },
    });
    if (open > 0) return;
    await this.prisma.musicCoverRework.updateMany({
      where: { id: reworkId, status: { in: OPEN } },
      data: { status: 'COMPLETED', finishedAt: new Date() },
    });
  }

  // Spec 144, REQ-6 REQ-7 REQ-13
  async claim(id: number): Promise<MusicRetagItemDetails> {
    const item = await this.openItem(id);
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: item.trackId },
    });
    if (!track) throw gone();
    if (track.filePath === null) {
      await this.settle(id, 'MISSING', null, null);
      throw gone();
    }
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: track.albumId },
    });
    if (!album) throw gone();

    const run = await this.prisma.musicAlbumRetag.findUnique({
      where: { id: item.retagId },
      select: { coverOnly: true },
    });
    if (!run) throw gone();

    const tagSettings = musicTagSettings(await this.settings.getMap());
    const { coverSize, coverQuality } = tagSettings;
    const renameTo =
      track.fileRenameOwed && !track.fileAdopted && !run.coverOnly
        ? await this.renameTarget(track, album.libraryFolder)
        : null;
    // Spec 153, REQ-7 NFR-4
    const coverPath = run.coverOnly
      ? null
      : await this.stageAlbumCover(album, coverSize);
    // Spec 153, REQ-14
    const coverCopyFrom = run.coverOnly
      ? await this.coverCopySource(item.retagId)
      : null;
    const coverCandidates = run.coverOnly
      ? await this.coverCandidatePaths(album.id)
      : [];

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
        tagSettings,
        null,
      ),
      coverQuality,
      coverOnly: run.coverOnly,
      renameTo,
      coverCopyFrom,
      coverCandidates,
    };
  }

  // Spec 153, REQ-14
  private async coverCopySource(retagId: number): Promise<string | null> {
    const done = await this.prisma.musicAlbumRetagItem.findMany({
      where: { retagId, outcome: 'RETAGGED' },
      select: { trackId: true },
      orderBy: { id: 'asc' },
    });
    const tracks = await this.prisma.musicTrack.findMany({
      where: {
        id: { in: done.map((item) => item.trackId) },
        filePath: { not: null },
        fileAdopted: false,
      },
      select: { id: true, filePath: true },
    });
    const pathOf = new Map(tracks.map((track) => [track.id, track.filePath]));
    const source = done.find((item) => pathOf.has(item.trackId));
    return source ? pathOf.get(source.trackId)! : null;
  }

  // Spec 153, REQ-14
  private async coverCandidatePaths(albumId: number): Promise<string[]> {
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId, filePath: { not: null }, fileAdopted: false },
      select: { filePath: true },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
    });
    return tracks.map((track) => track.filePath!);
  }

  // Spec 173, REQ-11
  private async renameTarget(
    track: {
      albumId: number;
      discNumber: number;
      position: number;
      title: string;
      titleOverride: string | null;
      filePath: string | null;
    },
    folder: string | null,
  ): Promise<string | null> {
    if (track.filePath === null) return null;
    const placement = await this.paths.placement(track, folder ?? '');
    const dir = posix.dirname(track.filePath);
    const extension = posix.extname(track.filePath);
    const stem = posix.basename(track.filePath, extension);
    const next = renamedStem(
      stem,
      track.titleOverride ?? track.title,
      placement.heldPrefixes,
    );
    if (next === null) return null;
    return posix.join(dir, `${next}${extension}`);
  }

  // Spec 153, REQ-7 NFR-4
  async stageCover(id: number): Promise<string | null> {
    const item = await this.openItem(id);
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: item.trackId },
    });
    if (!track) throw gone();
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: track.albumId },
    });
    if (!album) throw gone();
    try {
      const { coverSize } = musicTagSettings(await this.settings.getMap());
      return await this.stageAlbumCover(album, coverSize);
    } catch (err) {
      this.logger.warn(
        `album ${album.id}: no cover staged for the retag: ${reason(err)}`,
      );
      return null;
    }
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
    // Spec 153, REQ-10
    const run = await this.prisma.musicAlbumRetag.findUnique({
      where: { id: item.retagId },
      select: { coverReworkId: true },
    });
    if (run && run.coverReworkId !== null) {
      await this.prisma.musicCoverRework.updateMany({
        where: { id: run.coverReworkId, status: 'QUEUED' },
        data: { status: 'RUNNING' },
      });
    }
    return true;
  }

  async finished(
    id: number,
    outcome: MusicRetagOutcome,
    reasonKey: string | null,
    renamedTo: string | null = null,
    // Spec 182, REQ-3 NFR-3
    cover: FileCover = null,
  ): Promise<boolean> {
    const item = await this.prisma.musicAlbumRetagItem.findUnique({
      where: { id },
    });
    if (!item) throw gone();
    if (item.outcome !== null) return true;
    // Spec 173, REQ-11
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: item.trackId },
      select: { filePath: true, fileAdopted: true },
    });
    const run = await this.prisma.musicAlbumRetag.findUnique({
      where: { id: item.retagId },
      select: { coverOnly: true },
    });
    const accepted =
      track?.filePath != null &&
      !track.fileAdopted &&
      outcome !== 'FAILED' &&
      renamedTo !== null &&
      this.sameFolderAndExtension(track.filePath, renamedTo);
    await this.settle(
      id,
      outcome,
      outcome === 'FAILED'
        ? reasonKey?.slice(0, 100) || ERROR_KEYS.MUSIC_RETAG_FAILED
        : null,
      cover,
      {
        trackId: item.trackId,
        renamedTo: accepted ? renamedTo : null,
        clearOwed: outcome !== 'FAILED' && run?.coverOnly === false,
      },
    );
    return true;
  }

  // Spec 173, REQ-11
  private sameFolderAndExtension(current: string, next: string): boolean {
    if (next === current || next.split('/').includes('..')) return false;
    return (
      posix.dirname(next) === posix.dirname(current) &&
      posix.extname(next) === posix.extname(current) &&
      posix.basename(next, posix.extname(next)) !== ''
    );
  }

  // Spec 144, NFR-4
  async reconcileOrphans(): Promise<number> {
    const runs = await this.prisma.musicAlbumRetag.findMany({
      where: { status: { in: OPEN } },
      select: {
        id: true,
        albumId: true,
        renameFromFolder: true,
        renameOutcome: true,
      },
    });
    if (runs.length === 0) return 0;
    // Spec 144, REQ-19 NFR-4
    for (const run of runs) {
      if (run.renameFromFolder !== null && run.renameOutcome === null) {
        if (!(await this.convertQueue.enqueueAlbumRename(run.id))) {
          this.logger.warn(
            `music album rename ${run.id}: not enqueued, the next worker boot retries it`,
          );
        }
      }
    }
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
          null,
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

  private async stageAlbumCover(
    album: CoverAlbum,
    coverSize: number,
  ): Promise<string | null> {
    try {
      return await this.cover.stage(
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
      return null;
    }
  }

  async enqueue(itemId: number): Promise<void> {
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
    cover: FileCover,
    rename?: { trackId: number; renamedTo: string | null; clearOwed: boolean },
  ): Promise<void> {
    const completed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicAlbumRetagItem.updateMany({
        where: { id, outcome: null },
        data: { outcome, reasonKey },
      });
      if (count === 0) return null;
      const item = await tx.musicAlbumRetagItem.findUniqueOrThrow({
        where: { id },
        select: { retagId: true, trackId: true },
      });
      // Spec 182, REQ-3 NFR-3
      await this.storeCover(tx, item.trackId, outcome, reasonKey, cover);
      // Spec 173, REQ-11
      if (rename && (rename.renamedTo !== null || rename.clearOwed)) {
        await tx.musicTrack.update({
          where: { id: rename.trackId },
          data: {
            fileRenameOwed: false,
            ...(rename.renamedTo !== null
              ? { filePath: rename.renamedTo }
              : {}),
          },
        });
        if (rename.renamedTo !== null) {
          const owner = await tx.musicTrack.findUnique({
            where: { id: rename.trackId },
            select: { albumId: true },
          });
          if (owner) await oweDeviceRebuilds(tx, { albumIds: [owner.albumId] });
        }
      }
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

  // Spec 182, REQ-2 REQ-3 NFR-3
  private async storeCover(
    tx: Prisma.TransactionClient,
    trackId: number,
    outcome: MusicRetagOutcome,
    reasonKey: string | null,
    cover: FileCover,
  ): Promise<void> {
    const columns = fileCoverColumns(outcome === 'MISSING' ? null : cover);
    if (outcome !== 'MISSING' && columns.coverReadAt === null) {
      const nothingWritten =
        outcome === 'NO_COVER' ||
        (outcome === 'FAILED' &&
          reasonKey === ERROR_KEYS.MUSIC_RETAG_UNWRITABLE);
      if (nothingWritten) return;
      this.logger.warn(
        `music track ${trackId}: cover not read after a retag, stored picture cleared`,
      );
    }
    await tx.musicTrack.updateMany({
      where: {
        id: trackId,
        ...(columns.coverReadAt === null ? {} : { filePath: { not: null } }),
      },
      data: columns,
    });
  }

  private async complete(
    client: Pick<PrismaService, 'musicAlbumRetag' | 'musicAlbumRetagItem'>,
    retagId: number,
  ): Promise<boolean> {
    // Spec 144, REQ-19
    const run = await client.musicAlbumRetag.findUnique({
      where: { id: retagId },
      select: { renameFromFolder: true, renameOutcome: true },
    });
    if (!run) return false;
    if (run.renameFromFolder !== null && run.renameOutcome === null)
      return false;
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
      select: {
        albumId: true,
        retagged: true,
        coverReworkId: true,
        renameOutcome: true,
        renameToFolder: true,
        renameFromFolder: true,
        renameKind: true,
      },
    });
    if (!run) return;
    if (run.coverReworkId !== null) {
      await this.completeReworkIfDone(run.coverReworkId);
    }
    await this.filing.dropCoverIfIdle(run.albumId);
    // Spec 144, REQ-22
    if (
      run.renameOutcome === 'RENAMED' &&
      run.renameToFolder !== null &&
      run.renameKind === 'COMPILATION' &&
      run.renameFromFolder !== null
    ) {
      // Spec 171, REQ-11
      for (const folder of [run.renameFromFolder, run.renameToFolder]) {
        await this.filing.notifyFolder(
          posix.dirname(folder),
          `album ${run.albumId}`,
        );
      }
    } else if (run.renameOutcome === 'RENAMED' && run.renameToFolder !== null) {
      await this.filing.notifyFolder(
        posix.dirname(run.renameToFolder),
        `album ${run.albumId}`,
      );
    } else if (run.retagged > 0) {
      await this.filing.notifyAlbum(run.albumId);
    }
    // Spec 156, REQ-7
    await oweDeviceRebuilds(this.prisma, { albumIds: [run.albumId] });
  }
}
