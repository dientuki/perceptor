import { Injectable, Logger } from '@nestjs/common';
import { SourceStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicYoutubeHoldService } from '@/queue/music-youtube-hold.service';
import { EXHAUSTED, HoldState } from '@/queue/music-youtube-hold';
import { TitleStatusService } from '@/title-status/title-status.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicFilesService } from './music-files.service';
import { YoutubeCookiesService } from './youtube-cookies.service';
import { MusicHoldReleaseService } from './music-hold-release.service';
import { MusicDiscVideoDownloadDetails } from './entities/music-disc-video-download-details.entity';

const WAITING: SourceStatus[] = ['PENDING', 'QUEUED'];
const IN_FLIGHT: SourceStatus[] = ['PENDING', 'QUEUED', 'DOWNLOADING'];
const HOLD_KEYS: string[] = [
  ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
  ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES,
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Spec 162, T002 T007
@Injectable()
export class MusicDiscVideoService {
  private readonly logger = new Logger(MusicDiscVideoService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: MusicFilesService,
    private readonly cookies: YoutubeCookiesService,
    private readonly queue: MusicQueueService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly titleStatus: TitleStatusService,
    private readonly hold: MusicYoutubeHoldService,
    private readonly release: MusicHoldReleaseService,
  ) {}

  // Spec 162, REQ-8 NFR-4
  async details(id: number): Promise<MusicDiscVideoDownloadDetails> {
    const row = await this.liveRow(id);
    if (!['QUEUED', 'DOWNLOADING'].includes(row.status)) throw gone();
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: row.mediaSourceId },
    });
    if (!source?.downloadPath) throw gone();
    return {
      id,
      youtubeVideoId: row.youtubeVideoId,
      outputDir: await this.files.sourceDir(source.downloadPath),
      youtubeCookies: await this.cookies.read(),
    };
  }

  // Spec 162, REQ-8
  async started(id: number): Promise<boolean> {
    const row = await this.liveRow(id);
    if (row.status === 'DOWNLOADING') return true;
    if (!WAITING.includes(row.status)) throw gone();
    const fed = await this.fedRows(id, WAITING);
    if (fed.length === 0) throw gone();
    await this.prisma.$transaction(async (tx) => {
      await tx.musicDiscVideoDownload.updateMany({
        where: { id, status: { in: WAITING } },
        data: { status: 'DOWNLOADING', progress: 0 },
      });
      await tx.musicTrackDownload.updateMany({
        where: { id: { in: fed.map((f) => f.id) }, status: { in: WAITING } },
        data: { status: 'DOWNLOADING', progress: 0 },
      });
    });
    await this.recompute(fed);
    return true;
  }

  // Spec 162, REQ-8
  async progress(id: number, progress: number): Promise<boolean> {
    const value = clamp(progress, 0, 1);
    const { count } = await this.prisma.musicDiscVideoDownload.updateMany({
      where: { id, status: 'DOWNLOADING' },
      data: { progress: value },
    });
    if (count > 0) {
      await this.prisma.musicTrackDownload.updateMany({
        where: {
          discVideoDownloadId: id,
          status: 'DOWNLOADING',
          discardedAt: null,
        },
        data: { progress: value },
      });
      return true;
    }
    const row = await this.liveRow(id);
    if (row.status === 'READY') return true;
    throw gone();
  }

  // Spec 162, REQ-8 REQ-9 NFR-2
  async downloaded(
    id: number,
    relativePath: string,
    container: string,
    codec: string,
    bitrateKbps: number | null,
    durationMs: number | null,
  ): Promise<boolean> {
    const row = await this.liveRow(id);
    if (row.status === 'READY') return true;
    if (row.status !== 'DOWNLOADING') throw gone();
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: row.mediaSourceId },
    });
    if (!source?.downloadPath) throw gone();

    const fed = await this.fedRows(id, ['DOWNLOADING']);
    if (fed.length === 0) throw gone();

    let stored: string;
    try {
      stored = await this.files.resolveInSource(
        source.downloadPath,
        relativePath,
      );
    } catch (err) {
      await this.fail(row.id, ERROR_KEYS.MUSIC_DOWNLOAD_FAILED, true);
      throw err;
    }

    const facts = {
      relativePath: stored,
      container: container.slice(0, 16),
      codec: codec.slice(0, 64),
      bitrateKbps,
      durationMs,
    };
    const written = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicDiscVideoDownload.updateMany({
        where: { id, status: 'DOWNLOADING' },
        data: {
          status: 'READY',
          progress: 1,
          ...facts,
          errorKey: null,
          retryable: false,
        },
      });
      if (count === 0) return false;
      await tx.musicTrackDownload.updateMany({
        where: {
          id: { in: fed.map((f) => f.id) },
          status: 'DOWNLOADING',
          discardedAt: null,
        },
        data: {
          status: 'READY',
          progress: 1,
          relativePath: stored,
          audioContainer: facts.container,
          audioCodec: facts.codec,
          audioBitrateKbps: bitrateKbps,
          ...(durationMs !== null ? { durationMs } : {}),
          downloadedAt: new Date(),
          errorKey: null,
          retryable: false,
        },
      });
      return true;
    });
    if (!written) {
      if ((await this.liveRow(id)).status === 'READY') return true;
      throw gone();
    }

    await this.hold.succeeded();
    for (const track of fed) await this.convertQueue.enqueue(track.id);
    await this.recompute(fed);
    return true;
  }

  // Spec 162, REQ-8; Spec 139, REQ-7; Spec 149, REQ-4
  async failed(
    id: number,
    errorKey: string,
    retryable: boolean,
  ): Promise<boolean> {
    const key =
      errorKey === ERROR_KEYS.MUSIC_AGE_RESTRICTED &&
      (await this.cookies.isConfigured())
        ? ERROR_KEYS.MUSIC_AGE_RESTRICTED_WITH_COOKIES
        : errorKey.slice(0, 100);
    const row = await this.liveRow(id);
    if (HOLD_KEYS.includes(key)) return this.block(row, key);
    if (row.status === 'ERROR' && row.errorKey === key) return true;
    if (!IN_FLIGHT.includes(row.status)) throw gone();
    if ((await this.fedRows(id, IN_FLIGHT)).length === 0) throw gone();
    await this.fail(id, key, retryable);
    return true;
  }

  // Spec 162, REQ-11
  async releaseIfUnneeded(discVideoDownloadId: number): Promise<void> {
    const video = await this.prisma.musicDiscVideoDownload.findUnique({
      where: { id: discVideoDownloadId },
    });
    if (!video?.relativePath) return;
    const fed = await this.prisma.musicTrackDownload.findMany({
      where: { discVideoDownloadId, discardedAt: null },
      select: { convertedAt: true, status: true, retryable: true },
    });
    const needed = fed.some(
      (row) =>
        row.convertedAt === null && !(row.status === 'ERROR' && !row.retryable),
    );
    if (needed) return;
    try {
      if (!(await this.files.deleteFile(video.relativePath))) return;
    } catch (err) {
      this.logger.error(
        `could not delete the video of disc video download ${video.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return;
    }
    await this.prisma.musicDiscVideoDownload.updateMany({
      where: { id: video.id, relativePath: video.relativePath },
      data: { relativePath: null },
    });
  }

  // Spec 162, REQ-8
  private async fail(id: number, key: string, retryable: boolean) {
    const fed = await this.fedRows(id, IN_FLIGHT);
    await this.prisma.$transaction(async (tx) => {
      await tx.musicDiscVideoDownload.updateMany({
        where: { id, status: { in: IN_FLIGHT } },
        data: { status: 'ERROR', errorKey: key, retryable, progress: 0 },
      });
      await tx.musicTrackDownload.updateMany({
        where: { id: { in: fed.map((f) => f.id) }, status: { in: IN_FLIGHT } },
        data: { status: 'ERROR', errorKey: key, retryable, progress: 0 },
      });
    });
    await this.recompute(fed);
  }

  // Spec 162, REQ-8; Spec 149, REQ-3 REQ-4 REQ-5 REQ-6
  private async block(
    video: { id: number; status: SourceStatus; errorKey: string | null },
    key: string,
  ): Promise<boolean> {
    const now = new Date();
    const repeatWaiting =
      video.status === 'QUEUED' && (await this.hold.active(now));
    const repeat =
      repeatWaiting || (video.status === 'PAUSED' && video.errorKey === key);
    const reportingInFlight = IN_FLIGHT.includes(video.status);

    const otherVideos = await this.prisma.musicDiscVideoDownload.findMany({
      where: { status: { in: WAITING }, id: { not: video.id } },
      select: { id: true },
    });
    const heldVideos = [
      ...otherVideos.map((other) => other.id),
      ...(reportingInFlight ? [video.id] : []),
    ];
    const fed = (
      await Promise.all(heldVideos.map((id) => this.fedRows(id, IN_FLIGHT)))
    ).flat();
    const plainQueued = await this.prisma.musicTrackDownload.findMany({
      where: {
        status: { in: WAITING },
        discardedAt: null,
        discVideoDownloadId: null,
        mediaSource: { kind: 'YOUTUBE_MUSIC' },
      },
      select: { id: true, trackId: true, mediaSourceId: true },
    });

    let wait: HoldState | null = null;
    if (!repeat) {
      const next = await this.hold.record(now);
      if (next !== EXHAUSTED) wait = next;
    }
    const heldKey = repeatWaiting || wait !== null ? null : key;
    const status: SourceStatus = heldKey === null ? 'QUEUED' : 'PAUSED';
    const held = [...fed, ...plainQueued];

    if (heldVideos.length > 0 || held.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.musicDiscVideoDownload.updateMany({
          where: { id: { in: heldVideos }, status: { in: IN_FLIGHT } },
          data: { status, errorKey: heldKey, progress: 0 },
        });
        await tx.musicTrackDownload.updateMany({
          where: {
            id: { in: held.map((target) => target.id) },
            status: { in: IN_FLIGHT },
            discardedAt: null,
          },
          data: { status, errorKey: heldKey, progress: 0 },
        });
        await tx.mediaSource.updateMany({
          where: {
            id: {
              in: [...new Set(held.map((target) => target.mediaSourceId))],
            },
          },
          data: { errorKey: heldKey },
        });
      });
      for (const id of otherVideos.map((other) => other.id))
        await this.safely(() => this.queue.withdrawDiscVideo(id), id);
      for (const target of plainQueued)
        await this.safely(() => this.queue.withdraw(target.id), target.id);
      await this.recompute(held);
    }

    if (wait !== null) this.release.arm(wait.until);
    else if (!repeat) await this.hold.reset();

    if (reportingInFlight || repeat) return true;
    throw gone();
  }

  private async safely(action: () => Promise<unknown>, id: number) {
    try {
      await action();
    } catch (err) {
      this.logger.warn(
        `could not withdraw music download ${id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  private fedRows(id: number, statuses: SourceStatus[]) {
    return this.prisma.musicTrackDownload.findMany({
      where: {
        discVideoDownloadId: id,
        discardedAt: null,
        status: { in: statuses },
      },
      select: { id: true, trackId: true, mediaSourceId: true },
    });
  }

  private async recompute(rows: { trackId: number }[]) {
    for (const trackId of new Set(rows.map((row) => row.trackId)))
      await this.titleStatus.recomputeMusicTrack(trackId);
  }

  private async liveRow(id: number) {
    const row = await this.prisma.musicDiscVideoDownload.findUnique({
      where: { id },
    });
    if (!row) throw gone();
    return row;
  }
}

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}
