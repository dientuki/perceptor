import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { dirname, isAbsolute, join, normalize, relative } from 'node:path';
import { PrismaService } from '@/prisma/prisma.service';
import { SettingsService } from '@/settings/settings.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicConvertDetails } from './entities/music-convert-details.entity';
import { MusicFilesService, segmentNumber } from './music-files.service';
import { normalizeBitrateMode } from './source-quality';
import { dropSupersededFiles } from './music-superseded-files';
import { MusicTorrentCleanupService } from './music-torrent-cleanup.service';
import { MusicFilingHoldService } from './music-filing-hold.service';
import { hasOpenClean } from './clean-run';
import { MusicDiscVideoService } from './music-disc-video.service';

// Spec 136, REQ-7
export type MusicSourceFacts = {
  sourceCodec: string | null;
  sourceBitrateKbps: number | null;
  sourceBitrateMode: string | null;
  sourceBitDepth: number | null;
  sourceSampleRateHz: number | null;
};

const positiveOrNull = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : null;

export const MUSIC_CONVERSIONS = ['CONVERTED', 'REMUXED', 'KEPT'] as const;
export const DEFAULT_MUSIC_FORMAT = 'opus';

const PENDING_CONVERSION = {
  status: 'READY',
  convertedAt: null,
  discardedAt: null,
} as const;
const ORPHAN_ALLOWANCE = 1;

type Row = {
  id: number;
  mediaSourceId: number;
  trackId: number;
  status: string;
  errorKey: string | null;
  relativePath: string | null;
  convertedAt: Date | null;
  convertStartedAt: Date | null;
  discardedAt: Date | null;
  cueTrackNumber: number | null;
  cueStartFrame: number | null;
  cueEndFrame: number | null;
  // Spec 162, NFR-2
  discVideoDownloadId: number | null;
  segmentStartMs: number | null;
  segmentEndMs: number | null;
};

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

// Spec 141, NFR-2; Spec 162, NFR-2
const isSegment = (row: {
  cueStartFrame: number | null;
  segmentStartMs: number | null;
}) => row.cueStartFrame != null || row.segmentStartMs != null;

const awaitingConversion = (row: Row) =>
  row.status === 'READY' &&
  row.convertedAt === null &&
  row.relativePath !== null;

// Spec 127, REQ-8 REQ-9 REQ-10 REQ-12 REQ-13 NFR-1 NFR-2 NFR-3 NFR-5
@Injectable()
export class MusicConversionService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicConversionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly titleStatus: TitleStatusService,
    private readonly files: MusicFilesService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly torrentCleanup: MusicTorrentCleanupService,
    private readonly filingHold: MusicFilingHoldService,
    private readonly discVideos: MusicDiscVideoService,
  ) {}

  // Spec 127, NFR-1
  onApplicationBootstrap() {
    void this.backfill().catch((err) =>
      this.logger.warn(`music conversion backfill failed: ${String(err)}`),
    );
  }

  // Spec 127, NFR-1 AC-11
  async backfill(): Promise<number> {
    const rows = await this.prisma.musicTrackDownload.findMany({
      where: {
        ...PENDING_CONVERSION,
        convertStartedAt: null,
        relativePath: { not: null },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    let enqueued = 0;
    for (const row of rows) {
      if (await this.convertQueue.enqueue(row.id)) enqueued += 1;
    }
    if (rows.length > 0)
      this.logger.log(
        `music conversion backfill: ${enqueued}/${rows.length} enqueued`,
      );
    return enqueued;
  }

  // Spec 127, NFR-2 AC-8
  async reconcileOrphans(): Promise<number> {
    const orphaned = await this.prisma.musicTrackDownload.findMany({
      where: {
        ...PENDING_CONVERSION,
        convertStartedAt: { not: null },
        relativePath: { not: null },
      },
      select: {
        id: true,
        mediaSourceId: true,
        trackId: true,
        relativePath: true,
        convertOrphanCount: true,
        cueTrackNumber: true,
        cueStartFrame: true,
        segmentStartMs: true,
      },
    });
    for (const row of orphaned) {
      await this.files.deleteConvertScratch(
        row.relativePath!,
        segmentNumber(row),
      );
      const guard = {
        id: row.id,
        ...PENDING_CONVERSION,
        convertStartedAt: { not: null },
        convertOrphanCount: row.convertOrphanCount,
      };
      if (row.convertOrphanCount >= ORPHAN_ALLOWANCE) {
        const { count } = await this.prisma.musicTrackDownload.updateMany({
          where: guard,
          data: {
            status: 'ERROR',
            errorKey: ERROR_KEYS.MUSIC_CONVERT_INTERRUPTED,
            retryable: true,
            convertStartedAt: null,
            convertOrphanCount: row.convertOrphanCount + 1,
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
        data: {
          convertStartedAt: null,
          convertOrphanCount: row.convertOrphanCount + 1,
        },
      });
      if (count > 0 && !(await this.convertQueue.enqueue(row.id))) {
        this.logger.warn(
          `music track download ${row.id}: orphaned conversion not requeued, the next api boot retries it`,
        );
      }
    }
    return orphaned.length;
  }

  // Spec 127, REQ-8 REQ-13 NFR-5
  async details(id: number): Promise<MusicConvertDetails> {
    const row = await this.liveRow(id);
    if (!awaitingConversion(row)) throw gone();

    const settings = await this.settings.getMap();
    return {
      id,
      inputPath: await this.files.containerPath(row.relativePath!),
      targetFormat: settings.music_format || DEFAULT_MUSIC_FORMAT,
      conversionEnabled: settings.music_conversion_enabled === 'true',
      // Spec 141, REQ-3
      ...(row.cueStartFrame != null
        ? {
            segment: {
              startFrame: row.cueStartFrame,
              endFrame: row.cueEndFrame,
              trackNumber: row.cueTrackNumber!,
            },
          }
        : // Spec 162, NFR-2
          row.segmentStartMs != null
          ? {
              segment: {
                startMs: row.segmentStartMs,
                endMs: row.segmentEndMs,
                trackNumber: row.cueTrackNumber!,
              },
            }
          : {}),
    };
  }

  async started(id: number): Promise<boolean> {
    const row = await this.liveRow(id);
    if (!awaitingConversion(row)) throw gone();
    if (row.convertStartedAt !== null) return true;

    const { count } = await this.prisma.musicTrackDownload.updateMany({
      where: { id, ...PENDING_CONVERSION },
      data: { convertStartedAt: new Date() },
    });
    if (count === 0 && !awaitingConversion(await this.liveRow(id)))
      throw gone();
    return true;
  }

  // Spec 127, REQ-9 REQ-12 NFR-3; Spec 136, REQ-7
  async converted(
    id: number,
    relativePath: string,
    conversion: string,
    container: string,
    codec: string,
    bitrateKbps: number | null,
    durationMs: number | null,
    facts?: Partial<MusicSourceFacts>,
  ): Promise<boolean> {
    const row = await this.liveRow(id);
    if (row.status !== 'READY' || row.relativePath === null) throw gone();
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: row.mediaSourceId },
    });
    if (!source?.downloadPath) throw gone();

    let finalPath: string;
    try {
      if (!(MUSIC_CONVERSIONS as readonly string[]).includes(conversion)) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_CONVERT_FAILED);
      }
      finalPath = await this.finalPath(
        source.downloadPath,
        row.relativePath,
        relativePath,
      );
      // Spec 141, NFR-2
      if (isSegment(row) && finalPath === row.relativePath) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_CONVERT_FAILED);
      }
    } catch (err) {
      if (row.convertedAt === null)
        await this.fail(row, ERROR_KEYS.MUSIC_CONVERT_FAILED, true);
      throw err;
    }

    if (row.convertedAt !== null) {
      if (row.relativePath === finalPath) return true;
      throw gone();
    }

    const { count } = await this.prisma.musicTrackDownload.updateMany({
      where: { id, ...PENDING_CONVERSION },
      data: {
        relativePath: finalPath,
        cueStartFrame: null,
        cueEndFrame: null,
        segmentStartMs: null,
        segmentEndMs: null,
        conversion,
        audioContainer: container.slice(0, 16),
        audioCodec: codec.slice(0, 64),
        audioBitrateKbps: bitrateKbps,
        ...(durationMs !== null ? { durationMs } : {}),
        sourceCodec: facts?.sourceCodec?.trim().slice(0, 64) || null,
        sourceBitrateKbps: positiveOrNull(facts?.sourceBitrateKbps),
        sourceBitrateMode: normalizeBitrateMode(facts?.sourceBitrateMode),
        sourceBitDepth: positiveOrNull(facts?.sourceBitDepth),
        sourceSampleRateHz: positiveOrNull(facts?.sourceSampleRateHz),
        convertedAt: new Date(),
        convertStartedAt: null,
        errorKey: null,
        retryable: false,
      },
    });
    if (count === 0) {
      const again = await this.liveRow(id);
      if (
        again.status === 'READY' &&
        again.convertedAt !== null &&
        again.relativePath === finalPath
      )
        return true;
      throw gone();
    }

    // Spec 141, NFR-2
    if (!isSegment(row) && finalPath !== row.relativePath)
      await this.deleteInput(id, row.relativePath);
    await dropSupersededFiles(
      this.prisma,
      this.files,
      this.logger,
      row.trackId,
      id,
      finalPath,
    );
    await this.titleStatus.recomputeMusicTrack(row.trackId);
    // Spec 162, REQ-11
    if (row.discVideoDownloadId != null)
      await this.discVideos.releaseIfUnneeded(row.discVideoDownloadId);
    // Spec 147, REQ-8
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: row.trackId },
      select: { albumId: true },
    });
    if (!track) return true;
    if (await hasOpenClean(this.prisma, track.albumId)) return true;
    // Spec 128, REQ-2 NFR-9; Spec 157, REQ-2
    if (!(await this.filingHold.enqueueOrHold(id, track.albumId))) {
      this.logger.warn(
        `music track download ${id}: filing not enqueued now (held for enrichment or queue unavailable), the hold sweep or the next api boot retries it`,
      );
    }
    return true;
  }

  // Spec 127, REQ-10 NFR-3
  async failed(
    id: number,
    errorKey: string,
    retryable: boolean,
  ): Promise<boolean> {
    const key = errorKey.slice(0, 100);
    const row = await this.liveRow(id);
    if (row.status === 'ERROR' && row.errorKey === key) return true;
    if (!awaitingConversion(row)) throw gone();

    if (!(await this.fail(row, key, retryable))) {
      const again = await this.liveRow(id);
      if (again.status === 'ERROR' && again.errorKey === key) return true;
      throw gone();
    }
    return true;
  }

  private async fail(
    row: Row,
    errorKey: string,
    retryable: boolean,
  ): Promise<boolean> {
    const { count } = await this.prisma.musicTrackDownload.updateMany({
      where: { id: row.id, ...PENDING_CONVERSION },
      data: { status: 'ERROR', errorKey, retryable, convertStartedAt: null },
    });
    if (count > 0) {
      await this.titleStatus.recomputeMusicTrack(row.trackId);
      // Spec 131, REQ-8 NFR-2
      await this.torrentCleanup.finishIfDone(row.mediaSourceId);
      // Spec 162, REQ-11
      if (!retryable && row.discVideoDownloadId != null)
        await this.discVideos.releaseIfUnneeded(row.discVideoDownloadId);
    }
    return count > 0;
  }

  private async finalPath(
    downloadPath: string,
    inputPath: string,
    reported: string,
  ): Promise<string> {
    if (reported === '' || reported.includes('\0') || isAbsolute(reported)) {
      throw i18nError.badRequest(ERROR_KEYS.MEDIA_ROOT_INVALID_PATH);
    }
    const inSource = relative(
      normalize(downloadPath),
      join(dirname(inputPath), reported),
    );
    return this.files.resolveInSource(downloadPath, inSource);
  }

  private async deleteInput(id: number, inputPath: string): Promise<void> {
    try {
      if (!(await this.files.deleteFile(inputPath))) {
        this.logger.error(
          `could not delete the downloaded input of music track download ${id}`,
        );
      }
    } catch (err) {
      this.logger.error(
        `could not delete the downloaded input of music track download ${id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private async liveRow(id: number): Promise<Row> {
    const row = await this.prisma.musicTrackDownload.findUnique({
      where: { id },
    });
    if (!row || row.discardedAt !== null) throw gone();
    return row;
  }
}
