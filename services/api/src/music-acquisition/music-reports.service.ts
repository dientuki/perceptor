import { Injectable, Logger } from '@nestjs/common';
import { SourceStatus, Prisma } from '@prisma/client';
import { parseCreditedArtists } from '@/music/track-artists';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicYoutubeHoldService } from '@/queue/music-youtube-hold.service';
import { EXHAUSTED, HoldState } from '@/queue/music-youtube-hold';
import { TitleStatusService } from '@/title-status/title-status.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { jsonStrings } from '@/music/rows';
import { MusicCandidateInput } from './dto/music-candidate.input';
import { MusicTrackDownloadDetails } from './entities/music-track-download-details.entity';
import { MusicFilesService } from './music-files.service';
import { YoutubeCookiesService } from './youtube-cookies.service';
import { MusicFallbackService } from './music-fallback.service';
import {
  MUSIC_SOURCE_KIND,
  NOT_MATCHED_ONLY,
  WAITING_STATUSES,
  YOUTUBE_ROW,
} from './music-acquisition.service';
import { MusicHoldReleaseService } from './music-hold-release.service';
import { requeueReadingReads } from './youtube-read-requeue';

export const YT_DLP_VERSION_KEY = 'yt_dlp_version';
export const MAX_KEPT_CANDIDATES = 5;
export const ORPHAN_LIMIT = 2;

const IN_FLIGHT: SourceStatus[] = ['PENDING', 'QUEUED', 'DOWNLOADING'];
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

type Row = {
  id: number;
  mediaSourceId: number;
  trackId: number;
  status: SourceStatus;
  errorKey: string | null;
  videoId: string | null;
  orphanCount: number;
  discardedAt: Date | null;
  matchOnly: boolean;
};

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

// Spec 154, REQ-10
function matchingArtist(
  track: {
    creditedArtists: Prisma.JsonValue;
    artistCredit: string | null;
    handArtist?: string | null;
  },
  albumArtist: string,
): string {
  // Spec 173, REQ-9
  if (track.handArtist) return track.handArtist;
  const [first] = parseCreditedArtists(track.creditedArtists);
  return first?.name || track.artistCredit?.trim() || albumArtist;
}

// Spec 139, REQ-16
function trackArtistFor(
  track: {
    creditedArtists: Prisma.JsonValue;
    artistCredit: string | null;
    handArtist?: string | null;
  },
  albumArtist: string,
): string | null {
  const name = matchingArtist(track, albumArtist).trim();
  if (name.toLowerCase() === albumArtist.trim().toLowerCase()) return null;
  if (/^\[.*\]$/.test(name) || name.toLowerCase() === 'various artists')
    return null;
  return name;
}

// Spec 126, REQ-12 REQ-13 NFR-3 NFR-4
@Injectable()
export class MusicReportsService {
  private readonly logger = new Logger(MusicReportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly queue: MusicQueueService,
    private readonly titleStatus: TitleStatusService,
    private readonly files: MusicFilesService,
    private readonly cookies: YoutubeCookiesService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly fallback: MusicFallbackService,
    private readonly hold: MusicYoutubeHoldService,
    private readonly release: MusicHoldReleaseService,
  ) {}

  // Spec 126, REQ-11 REQ-12 REQ-14; Spec 131, T003
  async details(id: number): Promise<MusicTrackDownloadDetails> {
    const row = await this.liveRow(id);
    if (!IN_FLIGHT.includes(row.status)) throw gone();
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: row.mediaSourceId },
    });
    if (source?.kind !== MUSIC_SOURCE_KIND) throw gone();

    const { musicEnabled } = await this.capabilities.read();
    if (!musicEnabled) {
      await this.prisma.musicTrackDownload.updateMany({
        where: { id, status: { in: WAITING_STATUSES }, discardedAt: null },
        data: { status: 'PAUSED' },
      });
      await this.titleStatus.recomputeMusicTrack(row.trackId);
      throw gone();
    }

    const track = await this.prisma.musicTrack.findUnique({
      where: { id: row.trackId },
    });
    if (!track || !source.downloadPath) throw gone();
    const album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: track.albumId },
    });
    const artist = await this.prisma.musicArtist.findUniqueOrThrow({
      where: { id: album.artistId },
    });

    // Spec 173, REQ-9
    const handRows = await this.prisma.musicTrackArtistOverride.findMany({
      where: { trackId: track.id },
      select: { position: true, name: true, artistId: true },
    });
    const firstHand = [...handRows].sort((a, b) => a.position - b.position)[0];
    const handArtistRow =
      firstHand?.artistId == null
        ? null
        : await this.prisma.musicArtist.findUnique({
            where: { id: firstHand.artistId },
            select: { name: true },
          });
    const handArtist = firstHand
      ? (handArtistRow?.name ?? firstHand.name)
      : null;
    const matched = { ...track, handArtist };

    return {
      id,
      // Spec 154, REQ-3 REQ-10
      artistName: album.compilation
        ? matchingArtist(matched, artist.name)
        : artist.name,
      // Spec 139, REQ-16
      trackArtistName: album.compilation
        ? null
        : trackArtistFor(matched, artist.name),
      albumTitle: album.title,
      compilation: album.compilation,
      trackTitle: track.title,
      durationMs: track.durationMs,
      youtubeVideoId: row.matchOnly
        ? null
        : (row.videoId ?? track.youtubeVideoId),
      outputDir: await this.files.sourceDir(source.downloadPath),
      youtubeCookies: await this.cookies.read(),
      matchOnly: row.matchOnly,
      // Spec 139, REQ-5
      recordingDisambiguation: track.recordingDisambiguation,
    };
  }

  async started(id: number): Promise<boolean> {
    const row = await this.liveRow(id);
    if (row.status === 'DOWNLOADING') return true;
    if (!WAITING_STATUSES.includes(row.status)) throw gone();
    await this.write(
      id,
      WAITING_STATUSES,
      { status: 'DOWNLOADING', progress: 0 },
      ['DOWNLOADING'],
    );
    await this.titleStatus.recomputeMusicTrack(row.trackId);
    return true;
  }

  // Spec 126, REQ-3 REQ-4; Spec 131, REQ-10
  async matched(
    id: number,
    candidates: MusicCandidateInput[],
    chosenVideoId: string | null,
  ): Promise<boolean> {
    if (chosenVideoId !== null && !VIDEO_ID.test(chosenVideoId)) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_INVALID_YOUTUBE_LINK);
    }
    const row = await this.liveRow(id);
    if (
      chosenVideoId === null &&
      row.status === 'ERROR' &&
      row.errorKey === ERROR_KEYS.MUSIC_NO_MATCH
    ) {
      return true;
    }
    if (!IN_FLIGHT.includes(row.status)) throw gone();

    const kept = candidates
      .filter((candidate) => VIDEO_ID.test(candidate.videoId))
      .sort(
        (a, b) =>
          Number(b.videoId === chosenVideoId) -
            Number(a.videoId === chosenVideoId) || b.score - a.score,
      )
      .slice(0, MAX_KEPT_CANDIDATES);

    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.musicTrackDownload.updateMany({
        where: { id, status: { in: IN_FLIGHT }, discardedAt: null },
        data:
          chosenVideoId === null
            ? {
                status: 'ERROR',
                errorKey: ERROR_KEYS.MUSIC_NO_MATCH,
                retryable: false,
                videoId: null,
              }
            : row.matchOnly
              ? { videoId: chosenVideoId, status: 'DOWNLOADING' }
              : { videoId: chosenVideoId },
      });
      if (count === 0) throw gone();
      await tx.musicTrackCandidate.deleteMany({
        where: { trackId: row.trackId },
      });
      if (kept.length > 0) {
        await tx.musicTrackCandidate.createMany({
          data: kept.map((candidate) => ({
            trackId: row.trackId,
            videoId: candidate.videoId,
            title: candidate.title.slice(0, 1024),
            channel: candidate.channel?.slice(0, 512) ?? null,
            durationMs: candidate.durationMs ?? null,
            kind: candidate.kind,
            score: clamp(candidate.score, 0, 1),
            passed: candidate.passed,
            thumbnailUrl:
              candidate.thumbnailUrl && candidate.thumbnailUrl.length <= 1000
                ? candidate.thumbnailUrl
                : null,
          })),
        });
      }
      if (chosenVideoId !== null) {
        await tx.musicTrack.updateMany({
          where: { id: row.trackId, youtubeChosenByUser: false },
          data: {
            youtubeVideoId: chosenVideoId,
            youtubeFromPlaylist: false,
            // Spec 162, REQ-10
            youtubeSegmentStartMs: null,
            youtubeSegmentEndMs: null,
          },
        });
      }
    });

    // Spec 149, REQ-4
    await this.hold.succeeded();
    if (chosenVideoId === null)
      await this.titleStatus.recomputeMusicTrack(row.trackId);
    if (row.matchOnly) await this.resolveMatchPhase(row.mediaSourceId);
    return true;
  }

  async progress(id: number, progress: number): Promise<boolean> {
    const { count } = await this.prisma.musicTrackDownload.updateMany({
      where: { id, status: 'DOWNLOADING', discardedAt: null },
      data: { progress: clamp(progress, 0, 1) },
    });
    if (count > 0) return true;
    const row = await this.liveRow(id);
    if (row.status === 'READY') return true;
    throw gone();
  }

  // Spec 126, REQ-5 REQ-6 NFR-6; Spec 127, REQ-7 REQ-12
  async downloaded(
    id: number,
    relativePath: string,
    container: string,
    codec: string,
    bitrateKbps: number | null,
    durationMs: number,
  ): Promise<boolean> {
    const row = await this.liveRow(id);
    if (row.status === 'READY') return true;
    if (row.status !== 'DOWNLOADING') throw gone();

    const source = await this.prisma.mediaSource.findUnique({
      where: { id: row.mediaSourceId },
    });
    if (!source?.downloadPath) throw gone();

    let stored: string;
    try {
      stored = await this.files.resolveInSource(
        source.downloadPath,
        relativePath,
      );
    } catch (err) {
      await this.prisma.musicTrackDownload.updateMany({
        where: { id, status: 'DOWNLOADING', discardedAt: null },
        data: {
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_DOWNLOAD_FAILED,
          retryable: true,
        },
      });
      await this.titleStatus.recomputeMusicTrack(row.trackId);
      throw err;
    }

    const { count } = await this.prisma.musicTrackDownload.updateMany({
      where: { id, status: 'DOWNLOADING', discardedAt: null },
      data: {
        status: 'READY',
        progress: 1,
        relativePath: stored,
        audioContainer: container.slice(0, 16),
        audioCodec: codec.slice(0, 64),
        audioBitrateKbps: bitrateKbps,
        durationMs,
        // Spec 136, REQ-1a REQ-2
        downloadedAt: new Date(),
        videoId: row.videoId ?? (await this.trackVideoId(row.trackId)),
        errorKey: null,
        retryable: false,
      },
    });
    if (count === 0) {
      if ((await this.liveRow(id)).status === 'READY') return true;
      throw gone();
    }

    // Spec 149, REQ-4
    await this.hold.succeeded();
    await this.convertQueue.enqueue(id);
    await this.titleStatus.recomputeMusicTrack(row.trackId);
    return true;
  }

  async failed(
    id: number,
    errorKey: string,
    retryable: boolean,
  ): Promise<boolean> {
    // Spec 139, REQ-7
    const key =
      errorKey === ERROR_KEYS.MUSIC_AGE_RESTRICTED &&
      (await this.cookies.isConfigured())
        ? ERROR_KEYS.MUSIC_AGE_RESTRICTED_WITH_COOKIES
        : errorKey.slice(0, 100);
    const row = await this.liveRow(id);
    if (row.status === 'ERROR' && row.errorKey === key) return true;
    if (!IN_FLIGHT.includes(row.status)) throw gone();
    await this.write(
      id,
      IN_FLIGHT,
      {
        status: 'ERROR',
        errorKey: key,
        retryable,
        progress: 0,
      },
      [],
    );
    await this.titleStatus.recomputeMusicTrack(row.trackId);
    if (row.matchOnly) await this.resolveMatchPhase(row.mediaSourceId);
    return true;
  }

  // Spec 126, REQ-13 REQ-14; Spec 131, T003; Spec 149, REQ-3 REQ-4 REQ-5 REQ-6
  async blocked(id: number, errorKey: string): Promise<boolean> {
    const reported = await this.applyBlock(id, errorKey);
    if (reported) return true;
    throw gone();
  }

  // Spec 161, REQ-14
  async blockedRead(errorKey: string): Promise<void> {
    await this.applyBlock(null, errorKey);
  }

  private async applyBlock(
    id: number | null,
    errorKey: string,
  ): Promise<boolean> {
    const key = errorKey.slice(0, 100);
    const now = new Date();

    const row =
      id === null
        ? null
        : await this.prisma.musicTrackDownload.findUnique({ where: { id } });
    const reporting = row !== null && row.discardedAt === null ? row : null;
    const repeatWaiting =
      reporting?.status === 'QUEUED' && (await this.hold.active(now));
    const repeat =
      repeatWaiting ||
      (reporting?.status === 'PAUSED' && reporting.errorKey === key);
    const reportingInFlight =
      reporting !== null && IN_FLIGHT.includes(reporting.status);

    const queued = await this.prisma.musicTrackDownload.findMany({
      where: {
        status: { in: WAITING_STATUSES },
        discardedAt: null,
        // Spec 162, REQ-8
        discVideoDownloadId: null,
        ...YOUTUBE_ROW,
      },
      select: { id: true, trackId: true, mediaSourceId: true },
    });
    const held = [
      ...queued.filter((candidate) => candidate.id !== id),
      ...(reportingInFlight ? [reporting] : []),
    ];

    let wait: HoldState | null = null;
    if (!repeat) {
      const next = await this.hold.record(now);
      if (next !== EXHAUSTED) wait = next;
    }
    const heldKey = repeatWaiting || wait !== null ? null : key;

    if (held.length > 0) {
      await this.prisma.$transaction(async (tx) => {
        await tx.musicTrackDownload.updateMany({
          where: {
            id: { in: held.map((target) => target.id) },
            status: { in: IN_FLIGHT },
            discardedAt: null,
          },
          data: {
            status: heldKey === null ? 'QUEUED' : 'PAUSED',
            errorKey: heldKey,
            progress: 0,
          },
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
      for (const target of held) {
        if (target.id !== id) await this.withdraw(target.id);
      }
      for (const trackId of new Set(held.map((target) => target.trackId))) {
        await this.titleStatus.recomputeMusicTrack(trackId);
      }
    }

    if (wait !== null) this.release.arm(wait.until);
    else if (!repeat) await this.hold.reset();

    return reportingInFlight || repeat;
  }

  // Spec 126, REQ-11 NFR-3 NFR-5; Spec 131, T003 REQ-10
  async serviceStarted(ytDlpVersion: string): Promise<number> {
    const version = ytDlpVersion.trim().slice(0, 100);
    await this.prisma.setting.upsert({
      where: { key: YT_DLP_VERSION_KEY },
      update: { value: version },
      create: { key: YT_DLP_VERSION_KEY, value: version },
    });
    const { musicEnabled } = await this.capabilities.read();

    const downloading = await this.prisma.musicTrackDownload.findMany({
      where: { status: 'DOWNLOADING', ...YOUTUBE_ROW, ...NOT_MATCHED_ONLY },
      select: {
        id: true,
        trackId: true,
        mediaSourceId: true,
        orphanCount: true,
        discardedAt: true,
        matchOnly: true,
      },
    });
    const touched = new Set<number>();
    const matchPhases = new Set<number>();
    const folders = new Set<number>(
      downloading.map((row) => row.mediaSourceId),
    );
    let requeued = 0;

    for (const orphan of downloading.filter(
      (row) => row.discardedAt === null,
    )) {
      const orphanCount = orphan.orphanCount + 1;
      const interrupted = orphanCount >= ORPHAN_LIMIT;
      const { count } = await this.prisma.musicTrackDownload.updateMany({
        where: {
          id: orphan.id,
          status: 'DOWNLOADING',
          orphanCount: orphan.orphanCount,
          discardedAt: null,
        },
        data: interrupted
          ? {
              status: 'ERROR',
              errorKey: ERROR_KEYS.MUSIC_INTERRUPTED,
              retryable: true,
              orphanCount,
              progress: 0,
            }
          : {
              status: musicEnabled ? 'QUEUED' : 'PAUSED',
              orphanCount,
              progress: 0,
            },
      });
      if (count === 0) continue;
      touched.add(orphan.trackId);
      if (interrupted && orphan.matchOnly)
        matchPhases.add(orphan.mediaSourceId);
      if (!interrupted && musicEnabled) requeued += 1;
    }

    const sources = await this.prisma.mediaSource.findMany({
      where: { id: { in: [...folders] } },
      select: { downloadPath: true },
    });
    for (const source of sources) {
      if (source.downloadPath)
        await this.files.clearScratch(source.downloadPath);
    }

    const waiting = await this.prisma.musicTrackDownload.findMany({
      where: {
        status: { in: WAITING_STATUSES },
        discardedAt: null,
        ...YOUTUBE_ROW,
        ...NOT_MATCHED_ONLY,
      },
      select: { id: true, trackId: true },
      orderBy: { id: 'asc' },
    });
    if (musicEnabled) {
      for (const row of waiting) await this.queue.enqueue(row.id);
      await requeueReadingReads(this.prisma, this.queue);
    } else if (waiting.length > 0) {
      await this.prisma.musicTrackDownload.updateMany({
        where: {
          id: { in: waiting.map((row) => row.id) },
          status: { in: WAITING_STATUSES },
        },
        data: { status: 'PAUSED' },
      });
      waiting.forEach((row) => touched.add(row.trackId));
    }

    // Spec 162, REQ-8 NFR-3
    requeued += await this.requeueDiscVideos(musicEnabled, touched);

    for (const trackId of touched) {
      await this.titleStatus.recomputeMusicTrack(trackId);
    }
    for (const sourceId of matchPhases) await this.resolveMatchPhase(sourceId);
    return requeued;
  }

  // Spec 162, REQ-8 NFR-3
  private async requeueDiscVideos(
    musicEnabled: boolean,
    touched: Set<number>,
  ): Promise<number> {
    const videos = await this.prisma.musicDiscVideoDownload.findMany({
      where: { status: { in: ['PENDING', 'QUEUED', 'DOWNLOADING'] } },
      select: { id: true, status: true, mediaSourceId: true },
      orderBy: { id: 'asc' },
    });
    const sources = await this.prisma.mediaSource.findMany({
      where: { id: { in: [...new Set(videos.map((v) => v.mediaSourceId))] } },
      select: { downloadPath: true },
    });
    for (const source of sources) {
      if (source.downloadPath)
        await this.files.clearScratch(source.downloadPath);
    }
    let requeued = 0;
    for (const video of videos) {
      const fed = await this.prisma.musicTrackDownload.findMany({
        where: {
          discVideoDownloadId: video.id,
          discardedAt: null,
          status: { in: ['PENDING', 'QUEUED', 'DOWNLOADING'] },
        },
        select: { id: true, trackId: true },
      });
      const status = musicEnabled ? 'QUEUED' : 'PAUSED';
      await this.prisma.musicDiscVideoDownload.updateMany({
        where: { id: video.id, status: video.status },
        data: { status, progress: 0 },
      });
      if (fed.length > 0) {
        await this.prisma.musicTrackDownload.updateMany({
          where: { id: { in: fed.map((row) => row.id) } },
          data: { status, progress: 0 },
        });
      }
      fed.forEach((row) => touched.add(row.trackId));
      if (musicEnabled) {
        await this.queue.enqueueDiscVideo(video.id);
        requeued += 1;
      }
    }
    return requeued;
  }

  // Spec 131, REQ-10
  private async resolveMatchPhase(sourceId: number): Promise<void> {
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: sourceId },
      select: { musicAlbumId: true },
    });
    if (source?.musicAlbumId == null) return;
    try {
      await this.fallback.onMatchResolved(source.musicAlbumId);
    } catch (err) {
      this.logger.error(
        `album ${source.musicAlbumId}: torrent fallback decision failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async trackVideoId(trackId: number): Promise<string | null> {
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      select: { youtubeVideoId: true },
    });
    return track?.youtubeVideoId ?? null;
  }

  private async liveRow(id: number): Promise<Row> {
    const row = await this.prisma.musicTrackDownload.findUnique({
      where: { id },
    });
    if (!row || row.discardedAt !== null) throw gone();
    return row;
  }

  private async write(
    id: number,
    from: SourceStatus[],
    data: Record<string, unknown>,
    alreadyDone: SourceStatus[],
  ): Promise<void> {
    const { count } = await this.prisma.musicTrackDownload.updateMany({
      where: { id, status: { in: from }, discardedAt: null },
      data,
    });
    if (count > 0) return;
    if (alreadyDone.includes((await this.liveRow(id)).status)) return;
    throw gone();
  }

  private async withdraw(id: number): Promise<void> {
    try {
      await this.queue.withdraw(id);
    } catch (err) {
      this.logger.warn(
        `could not withdraw music track download ${id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
