import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { MusicLoudnessOutcome, Prisma } from '@prisma/client';
import { posix } from 'node:path';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaServerService } from '@/media-server/media-server.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { SettingsService } from '@/settings/settings.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';
import { MusicFileDetails } from './entities/music-file-details.entity';
import { hasOpenClean } from './clean-run';
import { lockMusicAlbum } from './album-lock';
import { oweAlbumGain } from './owed-gain';
import { oweRetag } from './owed-retag';
import { FileCover, fileCoverColumns, filedCoversDiffer } from './file-cover';
import { PENDING_FILING } from './filing-hold';
import { MusicFilingHoldService } from './music-filing-hold.service';
import { MusicFilesService } from './music-files.service';
import { MusicTorrentCleanupService } from './music-torrent-cleanup.service';
import { MusicCoverService } from './music-cover.service';
import { MusicLibraryPathsService } from './music-library-paths.service';
import { musicProvenance } from './provenance';
import {
  buildMusicFileTags,
  MusicProvenance,
  musicTagSettings,
  TaggedTrack as Track,
} from './music-file-tags';

const LIBRARY = 'library';
const ORPHAN_ALLOWANCE = 1;
const IN_FLIGHT = ['QUEUED', 'DOWNLOADING', 'ENCODING', 'DOWNLOADED'];

type Row = {
  id: number;
  mediaSourceId: number;
  trackId: number;
  cueTrackNumber?: number | null;
  discVideoDownloadId?: number | null;
  status: string;
  errorKey: string | null;
  relativePath: string | null;
  convertedAt: Date | null;
  fileStartedAt: Date | null;
  filedAt: Date | null;
  discardedAt: Date | null;
  videoId: string | null;
  sourcePath: string | null;
  conversion: string | null;
  downloadedAt: Date | null;
  sourceCodec: string | null;
  sourceBitrateKbps: number | null;
  sourceBitrateMode: string | null;
  sourceBitDepth: number | null;
  sourceSampleRateHz: number | null;
};

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

const awaitingFiling = (row: Row) =>
  row.status === 'READY' &&
  row.convertedAt !== null &&
  row.filedAt === null &&
  row.relativePath !== null;

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Spec 128, REQ-2 REQ-7 REQ-8 REQ-9 REQ-10 REQ-11 NFR-1 NFR-3 NFR-4 NFR-5 NFR-9
@Injectable()
export class MusicFilingService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicFilingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly roots: MediaRootsService,
    private readonly titleStatus: TitleStatusService,
    private readonly files: MusicFilesService,
    private readonly paths: MusicLibraryPathsService,
    private readonly cover: MusicCoverService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly mediaServer: MediaServerService,
    private readonly torrentCleanup: MusicTorrentCleanupService,
    private readonly settings: SettingsService,
    private readonly filingHold: MusicFilingHoldService,
  ) {}

  // Spec 128, NFR-9
  onApplicationBootstrap() {
    void this.backfill().catch((err) =>
      this.logger.warn(`music filing backfill failed: ${reason(err)}`),
    );
  }

  // Spec 128, NFR-9
  async backfill(): Promise<number> {
    const rows = await this.notCleaning(
      await this.prisma.musicTrackDownload.findMany({
        where: {
          ...PENDING_FILING,
          fileStartedAt: null,
          relativePath: { not: null },
        },
        select: { id: true, mediaSourceId: true },
        orderBy: { id: 'asc' },
      }),
    );
    const sources = await this.prisma.mediaSource.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.mediaSourceId))] } },
      select: { id: true, musicAlbumId: true },
    });
    const albumOfSource = new Map(sources.map((s) => [s.id, s.musicAlbumId]));
    let enqueued = 0;
    for (const row of rows) {
      // Spec 157, REQ-2
      const albumId = albumOfSource.get(row.mediaSourceId);
      if (albumId == null) continue;
      if (await this.filingHold.enqueueOrHold(row.id, albumId)) enqueued += 1;
    }
    if (rows.length > 0)
      this.logger.log(
        `music filing backfill: ${enqueued}/${rows.length} enqueued`,
      );
    return enqueued;
  }

  // Spec 147, REQ-8
  async enqueuePendingForAlbum(albumId: number): Promise<number> {
    if (await hasOpenClean(this.prisma, albumId)) return 0;
    const rows = await this.prisma.musicTrackDownload.findMany({
      where: {
        ...PENDING_FILING,
        fileStartedAt: null,
        relativePath: { not: null },
        mediaSource: { musicAlbumId: albumId },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    let enqueued = 0;
    for (const row of rows) {
      // Spec 157, REQ-2
      if (await this.filingHold.enqueueOrHold(row.id, albumId)) enqueued += 1;
    }
    // Spec 170, REQ-9
    const unconverted = await this.prisma.musicTrackDownload.findMany({
      where: {
        status: 'READY',
        convertedAt: null,
        discardedAt: null,
        convertStartedAt: null,
        relativePath: { not: null },
        mediaSource: { musicAlbumId: albumId, musicTrackId: { not: null } },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const row of unconverted) {
      if (!(await this.convertQueue.enqueue(row.id)))
        this.logger.warn(
          `music conversion of row ${row.id} not queued after its clean; the next api boot retries it`,
        );
    }
    return enqueued;
  }

  // Spec 147, REQ-8
  private async notCleaning<T extends { mediaSourceId: number }>(
    rows: T[],
  ): Promise<T[]> {
    if (rows.length === 0) return rows;
    const sources = await this.prisma.mediaSource.findMany({
      where: { id: { in: [...new Set(rows.map((row) => row.mediaSourceId))] } },
      select: { id: true, musicAlbumId: true },
    });
    const cleaning = new Set<number>();
    for (const albumId of new Set(sources.map((s) => s.musicAlbumId))) {
      if (albumId !== null && (await hasOpenClean(this.prisma, albumId)))
        cleaning.add(albumId);
    }
    const blocked = new Set(
      sources
        .filter((s) => s.musicAlbumId !== null && cleaning.has(s.musicAlbumId))
        .map((s) => s.id),
    );
    return rows.filter((row) => !blocked.has(row.mediaSourceId));
  }

  // Spec 128, NFR-4 AC-11
  async reconcileOrphans(): Promise<number> {
    const orphaned = await this.notCleaning(
      await this.prisma.musicTrackDownload.findMany({
        where: { ...PENDING_FILING, fileStartedAt: { not: null } },
        select: {
          id: true,
          mediaSourceId: true,
          trackId: true,
          fileOrphanCount: true,
        },
      }),
    );
    for (const row of orphaned) {
      const guard = {
        id: row.id,
        ...PENDING_FILING,
        fileStartedAt: { not: null },
        fileOrphanCount: row.fileOrphanCount,
      };
      if (row.fileOrphanCount >= ORPHAN_ALLOWANCE) {
        const { count } = await this.prisma.musicTrackDownload.updateMany({
          where: guard,
          data: {
            status: 'ERROR',
            errorKey: ERROR_KEYS.MUSIC_FILE_INTERRUPTED,
            retryable: true,
            fileStartedAt: null,
            fileOrphanCount: row.fileOrphanCount + 1,
          },
        });
        if (count > 0) {
          await this.titleStatus.recomputeMusicTrack(row.trackId);
          // Spec 131, REQ-8 NFR-2
          await this.torrentCleanup.finishIfDone(row.mediaSourceId);
        }
        continue;
      }
      const { count } = await this.prisma.musicTrackDownload.updateMany({
        where: guard,
        data: { fileStartedAt: null, fileOrphanCount: row.fileOrphanCount + 1 },
      });
      if (count > 0 && !(await this.convertQueue.enqueueFiling(row.id))) {
        this.logger.warn(
          `music track download ${row.id}: orphaned filing not requeued, the next api boot retries it`,
        );
      }
    }
    return orphaned.length;
  }

  // Spec 128, REQ-3 REQ-6 REQ-7 REQ-8 REQ-9 REQ-10 NFR-1 NFR-3; Spec 138, REQ-3 REQ-8 REQ-10
  async details(id: number): Promise<MusicFileDetails> {
    const row = await this.liveRow(id);
    if (!awaitingFiling(row)) throw gone();
    const track = await this.trackOf(row.trackId);
    // Spec 147, REQ-8
    if (await hasOpenClean(this.prisma, track.albumId)) throw gone();
    let album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: track.albumId },
    });
    // Spec 163, REQ-1
    if (album.editionMbid === null) {
      const { count } = await this.prisma.musicAlbum.updateMany({
        where: { id: album.id, editionMbid: null },
        data: { filedWithoutIdentityAt: new Date() },
      });
      if (count === 0) {
        album = await this.prisma.musicAlbum.findUniqueOrThrow({
          where: { id: track.albumId },
        });
      }
    }

    let placement: Awaited<ReturnType<MusicLibraryPathsService['placement']>>;
    let inputPath: string;
    let outputRoot: string;
    try {
      const folder = await this.paths.fixFolder(
        album.id,
        await this.paths.folderFor(album.id),
      );
      placement = await this.paths.placement(track, folder);
      inputPath = await this.files.containerPath(row.relativePath!);
      outputRoot = await this.roots.resolveFromRoot(LIBRARY, '.');
    } catch (err) {
      this.logger.error(
        `music track download ${id}: no library destination: ${reason(err)}`,
      );
      await this.fail(row, ERROR_KEYS.MUSIC_FILE_FAILED, true);
      throw gone();
    }

    const tagSettings = musicTagSettings(await this.settings.getMap());
    const { coverSize, coverQuality } = tagSettings;

    return {
      id,
      inputPath,
      outputRoot,
      relativeStem: placement.relativeStem,
      heldPrefixes: placement.heldPrefixes,
      coverPath: await this.cover.stage(
        {
          id: album.id,
          mbid: album.mbid,
          editionMbid: album.editionMbid,
          coverOriginalUrl: album.coverOriginalUrl,
          source: album.source,
        },
        coverSize,
      ),
      coverSize,
      coverQuality,
      tags: await buildMusicFileTags(
        this.prisma,
        track,
        album,
        tagSettings,
        await this.provenanceOf(row),
      ),
    };
  }

  // Spec 128, NFR-5
  async started(id: number): Promise<boolean> {
    const row = await this.liveRow(id);
    if (!awaitingFiling(row)) throw gone();
    if (row.fileStartedAt !== null) return true;

    const { count } = await this.prisma.musicTrackDownload.updateMany({
      where: { id, ...PENDING_FILING },
      data: { fileStartedAt: new Date() },
    });
    if (count === 0 && !awaitingFiling(await this.liveRow(id))) throw gone();
    return true;
  }

  // Spec 128, REQ-2 REQ-10 REQ-11 NFR-3 NFR-5
  async filed(
    id: number,
    relativePath: string,
    adopted: boolean,
    // Spec 178, REQ-1 NFR-1
    loudness: MusicLoudnessOutcome | null = null,
    // Spec 182, REQ-3 NFR-3
    cover: FileCover = null,
  ): Promise<boolean> {
    const row = await this.liveRow(id);
    const track = await this.trackOf(row.trackId);

    if (row.filedAt !== null) {
      if (track.filePath === posix.normalize(relativePath)) return true;
      throw gone();
    }
    if (!awaitingFiling(row)) throw gone();

    let filePath: string;
    try {
      filePath = await this.validFilePath(track.albumId, relativePath);
    } catch (err) {
      await this.fail(row, ERROR_KEYS.MUSIC_FILE_FAILED, true);
      throw err;
    }

    // Spec 182, REQ-3 NFR-3
    const coverColumns = fileCoverColumns(cover);
    if (coverColumns.coverReadAt === null) {
      this.logger.warn(
        `music track download ${id}: the filed file's cover was not read`,
      );
    }

    const recorded = await this.prisma.$transaction(async (tx) => {
      // Spec 178, REQ-6
      await lockMusicAlbum(tx, track.albumId);
      const { count } = await tx.musicTrackDownload.updateMany({
        where: { id, ...PENDING_FILING },
        data: {
          filedAt: new Date(),
          fileStartedAt: null,
          errorKey: null,
          retryable: false,
        },
      });
      if (count === 0) return false;
      await tx.musicTrack.update({
        where: { id: track.id },
        // Spec 144, REQ-8
        data: {
          filePath,
          fileAdopted: adopted,
          // Spec 178, REQ-7 REQ-12
          loudness: adopted ? null : loudness,
          ...coverColumns,
        },
      });
      // Spec 178, REQ-6 REQ-9
      if (!adopted) await oweAlbumGain(tx, track.albumId);
      // Spec 182, REQ-1 REQ-2
      if (!adopted) await this.oweRetagIfMixed(tx, track.albumId);
      return true;
    });
    if (!recorded) {
      const again = await this.liveRow(id);
      if (
        again.filedAt !== null &&
        (await this.trackOf(again.trackId)).filePath === filePath
      )
        return true;
      throw gone();
    }

    await this.deleteInput(id, row.relativePath!);
    await this.titleStatus.recomputeMusicTrack(track.id);
    await this.settleAlbum(track.albumId, !adopted);
    // Spec 131, REQ-8 NFR-2 AC-3
    await this.torrentCleanup.finishIfDone(row.mediaSourceId);
    // Spec 156, REQ-7
    await oweDeviceRebuilds(this.prisma, { albumIds: [track.albumId] });
    return true;
  }

  // Spec 182, REQ-1
  private async oweRetagIfMixed(
    tx: Prisma.TransactionClient,
    albumId: number,
  ): Promise<void> {
    const tracks = await tx.musicTrack.findMany({
      where: { albumId },
      select: {
        id: true,
        discNumber: true,
        position: true,
        filePath: true,
        fileAdopted: true,
        coverSha256: true,
        coverReadAt: true,
      },
    });
    if (filedCoversDiffer(tracks)) await oweRetag(tx, [albumId]);
  }

  // Spec 128, REQ-2 NFR-5
  async failed(
    id: number,
    errorKey: string,
    retryable: boolean,
  ): Promise<boolean> {
    const key = errorKey.slice(0, 100);
    const row = await this.liveRow(id);
    if (row.status === 'ERROR' && row.errorKey === key) return true;
    if (!awaitingFiling(row)) throw gone();

    if (!(await this.fail(row, key, retryable))) {
      const again = await this.liveRow(id);
      if (again.status === 'ERROR' && again.errorKey === key) return true;
      throw gone();
    }
    const track = await this.trackOf(row.trackId);
    await this.settleAlbum(track.albumId, false);
    return true;
  }

  private async fail(
    row: Row,
    errorKey: string,
    retryable: boolean,
  ): Promise<boolean> {
    const { count } = await this.prisma.musicTrackDownload.updateMany({
      where: { id: row.id, ...PENDING_FILING },
      data: { status: 'ERROR', errorKey, retryable, fileStartedAt: null },
    });
    if (count > 0) {
      await this.titleStatus.recomputeMusicTrack(row.trackId);
      // Spec 131, REQ-8 NFR-2
      await this.torrentCleanup.finishIfDone(row.mediaSourceId);
    }
    return count > 0;
  }

  private async validFilePath(
    albumId: number,
    reported: string,
  ): Promise<string> {
    const invalid = () =>
      i18nError.badRequest(ERROR_KEYS.MEDIA_ROOT_INVALID_PATH);
    if (
      reported === '' ||
      reported.includes('\0') ||
      posix.isAbsolute(reported) ||
      reported.includes('\\')
    ) {
      throw invalid();
    }
    const normalized = posix.normalize(reported);
    if (normalized.split('/').includes('..')) throw invalid();

    const album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: albumId },
      select: { libraryFolder: true },
    });
    const folder =
      album.libraryFolder === null
        ? null
        : posix.normalize(album.libraryFolder);
    if (folder === null || !normalized.startsWith(`${folder}/`))
      throw invalid();

    await this.roots.resolveFromRoot(LIBRARY, normalized);
    return normalized;
  }

  // Spec 128, REQ-11 NFR-3
  private async settleAlbum(albumId: number, notify: boolean): Promise<void> {
    if (!(await this.dropCoverIfIdle(albumId))) return;
    if (notify) await this.notifyAlbum(albumId);
  }

  // Spec 128, REQ-11; Spec 144, REQ-11
  async dropCoverIfIdle(albumId: number): Promise<boolean> {
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId },
      select: { id: true, status: true },
    });
    if (tracks.some((track) => IN_FLIGHT.includes(track.status))) return false;
    await this.cover.drop(albumId);
    return true;
  }

  // Spec 128, REQ-11 NFR-3; Spec 144, REQ-11
  async notifyAlbum(albumId: number): Promise<void> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: { libraryFolder: true },
    });
    if (!album?.libraryFolder) return;
    await this.notifyFolder(album.libraryFolder, `album ${albumId}`);
  }

  // Spec 144, REQ-22
  async notifyFolder(relative: string, label = relative): Promise<void> {
    try {
      const folder = await this.roots.resolveFromRoot(LIBRARY, relative);
      this.logger.log(`${label}: notifying the media server about ${relative}`);
      await this.mediaServer.notifyCreated(folder);
    } catch (err) {
      this.logger.error(`${label}: media server not notified: ${reason(err)}`);
    }
  }

  // Spec 136, REQ-1 REQ-6 NFR-1
  private async provenanceOf(row: Row): Promise<MusicProvenance> {
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: row.mediaSourceId },
      select: { kind: true, releaseTitle: true },
    });
    // Spec 162, REQ-12
    const track =
      row.discVideoDownloadId != null
        ? await this.prisma.musicTrack.findUnique({
            where: { id: row.trackId },
            select: { youtubeSegmentStartMs: true, youtubeSegmentEndMs: true },
          })
        : null;
    return musicProvenance({
      ...row,
      kind: source?.kind ?? '',
      releaseTitle: source?.releaseTitle ?? null,
      segmentStartMs: track?.youtubeSegmentStartMs ?? null,
      segmentEndMs: track?.youtubeSegmentEndMs ?? null,
    });
  }

  private async deleteInput(id: number, inputPath: string): Promise<void> {
    try {
      if (!(await this.files.deleteFile(inputPath))) {
        this.logger.error(
          `could not delete the converted input of music track download ${id}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `could not delete the converted input of music track download ${id}: ${reason(err)}`,
      );
    }
  }

  private async trackOf(trackId: number): Promise<Track> {
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
    });
    if (!track) throw gone();
    return track;
  }

  private async liveRow(id: number): Promise<Row> {
    const row = await this.prisma.musicTrackDownload.findUnique({
      where: { id },
    });
    if (!row || row.discardedAt !== null) throw gone();
    return row;
  }
}
