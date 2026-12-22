import { Injectable, NotFoundException } from '@nestjs/common';
import { dirname } from 'node:path';
import { rm, rmdir } from 'node:fs/promises';
import { SourceStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { ProcessQueueService } from '@/queue/process-queue.service';
import { EncodeQueueService } from '@/queue/encode-queue.service';
import { QbittorrentClient } from '@/clients/torrent/client';
import {
  describeTorrentClientFailure,
  torrentClientFailure,
} from '@/downloads/torrent-client-failure';
import { sanitizeTag } from '@/clients/torrent/tags';
import { TorrentClientInfo } from '@/clients/torrent/types';
import { SettingsService } from '@/settings/settings.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { MusicTorrentService } from '@/music-acquisition/music-torrent.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MESSAGES_EN } from '@/i18n/messages.en';
import { i18nError } from '@/i18n/i18n-error';
import {
  deriveSourceStatus,
  deriveResume,
  isRaceWinner,
  isDeliveredSource,
  hasRaceWinner,
  jobLastError,
  jobRetryable,
  projectJobStatus,
  cleanupDecision,
  SourceAltitudeJob,
  ACTIVE_ENCODE_STATUSES,
  IN_FLIGHT_ENCODE_STATUSES,
  ResumeJob,
  ResumeSibling,
} from '@/pipeline-status/pipeline-status';
import { Download } from './entities/download.entity';
import { DownloadJob as DownloadJobView } from './entities/download-job.entity';

function episodeLabel(
  show: { title: string },
  season: { seasonNumber: number },
  episode: { episodeNumber: number },
): string {
  const s = String(season.seasonNumber).padStart(2, '0');
  const e = String(episode.episodeNumber).padStart(2, '0');
  return `${show.title} S${s}E${e}`;
}

function seasonLabel(
  show: { title: string },
  season: { seasonNumber: number },
): string {
  return `${show.title} S${String(season.seasonNumber).padStart(2, '0')}`;
}

// Spec 095, REQ-4 REQ-10
type JobLabelFields = {
  episodeId: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  movieTitle: string | null;
};

type DownloadJob = SourceAltitudeJob &
  ResumeJob & { id: number } & Partial<JobLabelFields>;

// Spec 095, REQ-4 REQ-5
function jobLabel(job: DownloadJob): string {
  if (job.episodeNumber != null && job.seasonNumber != null) {
    const s = String(job.seasonNumber).padStart(2, '0');
    const e = String(job.episodeNumber).padStart(2, '0');
    return `S${s}E${e} · ${job.episodeTitle ?? ''}`;
  }
  return job.movieTitle ?? '';
}

// Spec 095, REQ-5
function compareJobs(a: DownloadJob, b: DownloadJob): number {
  const aEp = a.episodeNumber != null && a.seasonNumber != null;
  const bEp = b.episodeNumber != null && b.seasonNumber != null;
  if (aEp && bEp) {
    return (
      a.seasonNumber! - b.seasonNumber! ||
      a.episodeNumber! - b.episodeNumber! ||
      a.id - b.id
    );
  }
  if (aEp !== bEp) return aEp ? -1 : 1;
  return a.id - b.id;
}

type JobsForSource = { jobs: DownloadJob[]; latestUpdatedAt: Date | null };

// Spec 087, REQ-2
type DeliveryTarget =
  { movieId: number } | { episodeId: number } | { seasonId: number };

// Spec 087, REQ-5
type RaceOutcome = {
  outcome: 'WON' | 'SUPERSEDED' | 'IGNORED';
  message: string;
};

type SiblingSource = {
  id: number;
  status: SourceStatus;
  movieId: number | null;
  seasonId: number | null;
  episodeId: number | null;
  retiredAt?: Date | null;
};

function targetKey(source: SiblingSource): string {
  if (source.movieId) return `movie:${source.movieId}`;
  if (source.episodeId) return `episode:${source.episodeId}`;
  if (source.seasonId) return `season:${source.seasonId}`;
  return `source:${source.id}`;
}

function siblingsIn(
  source: SiblingSource,
  all: SiblingSource[],
  jobsBySourceId: Map<number, JobsForSource>,
): ResumeSibling[] {
  const key = targetKey(source);
  return all
    .filter((other) => other.id !== source.id && targetKey(other) === key)
    .map((other) => ({
      status: other.status,
      jobs: jobsBySourceId.get(other.id)?.jobs ?? [],
      retiredAt: other.retiredAt ?? null,
    }));
}

function byLastActivity<T extends { id: number; updatedAt: Date }>(
  sources: T[],
  jobsBySourceId: Map<number, JobsForSource>,
): T[] {
  const activity = (source: T): number =>
    Math.max(
      source.updatedAt.getTime(),
      jobsBySourceId.get(source.id)?.latestUpdatedAt?.getTime() ?? 0,
    );
  return [...sources].sort((a, b) => activity(b) - activity(a) || b.id - a.id);
}

type OwnedTitle = {
  id: number;
  title: string;
  users: unknown[];
  skipEncode: boolean;
};

type TargetSource = {
  movie?: OwnedTitle | null;
  season?: { seasonNumber: number; show: OwnedTitle } | null;
  episode?: {
    episodeNumber: number;
    season: { seasonNumber: number; show: OwnedTitle };
  } | null;
};

type Target = {
  label: string;
  seasonNumber?: number;
  showId?: number;
  showTitle?: string;
  owned: boolean;
  skipEncode: boolean;
};

function projectTarget(source: TargetSource): Target {
  if (source.movie) {
    return {
      label: source.movie.title,
      owned: source.movie.users.length > 0,
      skipEncode: source.movie.skipEncode,
    };
  }
  if (source.episode) {
    const { season } = source.episode;
    return {
      label: episodeLabel(season.show, season, source.episode),
      showId: season.show.id,
      showTitle: season.show.title,
      owned: season.show.users.length > 0,
      skipEncode: season.show.skipEncode,
    };
  }
  if (source.season) {
    const { show } = source.season;
    return {
      label: seasonLabel(show, source.season),
      seasonNumber: source.season.seasonNumber,
      showId: show.id,
      showTitle: show.title,
      owned: show.users.length > 0,
      skipEncode: show.skipEncode,
    };
  }
  return { label: '', owned: false, skipEncode: false };
}

function targetInclude(userId: string) {
  const users = { where: { userId } };
  return {
    movie: { include: { users } },
    episode: {
      include: { season: { include: { show: { include: { users } } } } },
    },
    season: { include: { show: { include: { users } } } },
  };
}

const ACTIVE_STATUSES: ReadonlySet<string> = new Set([
  'QUEUED',
  'DOWNLOADING',
  'DOWNLOADED',
  'ENCODING',
]);

type MediaSourceRow = {
  id: number;
  kind: string;
  status: SourceStatus;
  infoHash: string | null;
  releaseTitle: string | null;
  downloadPath: string | null;
  errorKey: string | null;
  errorParams: string | null;
  errorMessage: string | null;
  updatedAt: Date;
  movieId: number | null;
  seasonId: number | null;
  episodeId: number | null;
  retiredAt: Date | null;
  hasUnmatchedFiles?: boolean;
};

@Injectable()
export class DownloadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: ProcessQueueService,
    private readonly encodeQueue: EncodeQueueService,
    private readonly qbittorrent: QbittorrentClient,
    private readonly settings: SettingsService,
    private readonly mediaRoots: MediaRootsService,
    private readonly titleStatus: TitleStatusService,
    private readonly music: MusicAcquisitionService,
    // Spec 131, REQ-7
    private readonly musicTorrents: MusicTorrentService,
  ) {}

  // Spec 022, REQ-9 REQ-10; Spec 089, REQ-7
  private async liveInfoByHash(
    tag?: string,
  ): Promise<Map<string, TorrentClientInfo>> {
    try {
      const rows = await this.qbittorrent.info(tag);
      await this.writeBackLiveStates(rows);
      return new Map(rows.map((row) => [row.hash.toLowerCase(), row]));
    } catch (err) {
      console.error(
        `[DownloadsService] could not read torrent client state (tag "${tag ?? ''}"): ${describeTorrentClientFailure(err)}`,
      );
      return new Map();
    }
  }

  // Spec 089, REQ-7 REQ-8 REQ-10 NFR-1 NFR-4
  private async writeBackLiveStates(rows: TorrentClientInfo[]): Promise<void> {
    if (rows.length === 0) return;

    const liveByHash = new Map(
      rows.map((row) => [row.hash.toLowerCase(), row]),
    );
    // Spec 131, T003
    const sources = await this.prisma.mediaSource.findMany({
      where: { infoHash: { in: [...liveByHash.keys()] }, musicAlbumId: null },
      select: {
        id: true,
        infoHash: true,
        status: true,
        errorKey: true,
        movieId: true,
        episodeId: true,
        seasonId: true,
      },
    });

    for (const source of sources) {
      if (!source.infoHash) continue;
      const live = liveByHash.get(source.infoHash.toLowerCase());
      if (!live) continue;

      let changed: boolean;
      if (source.status === 'ERROR') {
        if (
          source.errorKey !== ERROR_KEYS.DOWNLOAD_TORRENT_CLIENT_ERROR ||
          live.state === 'ERROR'
        )
          continue;
        if (live.state === 'READY') {
          if (await this.clearTorrentClientError(source.id, 'DOWNLOADING')) {
            await this.handleTorrentCompleted(source.infoHash);
            await this.recomputeStatus(source);
          }
          continue;
        }
        changed = await this.clearTorrentClientError(source.id, live.state);
      } else if (live.state === source.status) {
        continue;
      } else if (live.state === 'ERROR') {
        changed = await this.writeTorrentClientError(source.id, live.rawState);
      } else {
        changed = await this.writeStatusIfNonTerminal(source.id, live.state);
      }

      if (changed) {
        await this.recomputeStatus(source);
      }
    }
  }

  private async writeTorrentClientError(
    mediaSourceId: number,
    rawState: string,
  ): Promise<boolean> {
    const key = ERROR_KEYS.DOWNLOAD_TORRENT_CLIENT_ERROR;
    const result = await this.prisma.mediaSource.updateMany({
      where: {
        id: mediaSourceId,
        status: { in: DownloadsService.NON_TERMINAL_STATUSES },
      },
      data: {
        status: 'ERROR',
        errorKey: key,
        errorParams: JSON.stringify({ state: rawState }),
        errorMessage: MESSAGES_EN[key].replace('{state}', rawState),
      },
    });
    return result.count > 0;
  }

  private async clearTorrentClientError(
    mediaSourceId: number,
    status: SourceStatus,
  ): Promise<boolean> {
    const result = await this.prisma.mediaSource.updateMany({
      where: {
        id: mediaSourceId,
        status: 'ERROR',
        errorKey: ERROR_KEYS.DOWNLOAD_TORRENT_CLIENT_ERROR,
      },
      data: { status, errorKey: null, errorParams: null, errorMessage: null },
    });
    return result.count > 0;
  }

  // Spec 053, REQ-2
  private liveFor(
    source: { infoHash: string | null },
    live: Map<string, TorrentClientInfo>,
  ): TorrentClientInfo | undefined {
    return source.infoHash
      ? live.get(source.infoHash.toLowerCase())
      : undefined;
  }

  // Spec 043, REQ-3
  private async jobsBySourceId(
    mediaSourceIds: number[],
  ): Promise<Map<number, JobsForSource>> {
    const rows = await this.prisma.processJob.findMany({
      where: { sourceFile: { mediaSourceId: { in: mediaSourceIds } } },
      select: {
        id: true,
        status: true,
        progress: true,
        encodeSpeed: true,
        errorKey: true,
        errorParams: true,
        errorMessage: true,
        updatedAt: true,
        sourceFile: {
          select: {
            mediaSourceId: true,
            episode: {
              select: {
                id: true,
                episodeNumber: true,
                title: true,
                season: { select: { seasonNumber: true } },
              },
            },
            movie: { select: { title: true } },
          },
        },
      },
    });

    const grouped = new Map<number, JobsForSource>();
    for (const row of rows) {
      const mediaSourceId = row.sourceFile.mediaSourceId;
      const entry = grouped.get(mediaSourceId) ?? {
        jobs: [],
        latestUpdatedAt: null,
      };
      entry.jobs.push({
        id: row.id,
        status: row.status,
        progress: row.progress,
        encodeSpeed: row.encodeSpeed,
        errorKey: row.errorKey,
        errorParams: row.errorParams,
        errorMessage: row.errorMessage,
        updatedAt: row.updatedAt,
        episodeId: row.sourceFile.episode?.id ?? null,
        seasonNumber: row.sourceFile.episode?.season?.seasonNumber ?? null,
        episodeNumber: row.sourceFile.episode?.episodeNumber ?? null,
        episodeTitle: row.sourceFile.episode?.title ?? null,
        movieTitle: row.sourceFile.movie?.title ?? null,
      });
      if (!entry.latestUpdatedAt || row.updatedAt > entry.latestUpdatedAt)
        entry.latestUpdatedAt = row.updatedAt;
      grouped.set(mediaSourceId, entry);
    }
    for (const entry of grouped.values()) entry.jobs.sort(compareJobs);
    return grouped;
  }

  private async siblingsOf(source: SiblingSource): Promise<ResumeSibling[]> {
    const targetWhere = source.movieId
      ? { movieId: source.movieId }
      : source.episodeId
        ? { episodeId: source.episodeId }
        : source.seasonId
          ? { seasonId: source.seasonId }
          : null;
    if (!targetWhere) return [];
    const rows = await this.prisma.mediaSource.findMany({
      where: { ...targetWhere, id: { not: source.id } },
      select: {
        id: true,
        status: true,
        movieId: true,
        seasonId: true,
        episodeId: true,
        retiredAt: true,
      },
    });
    const jobs = await this.jobsBySourceId(rows.map((row) => row.id));
    return siblingsIn(source, [source, ...rows], jobs);
  }

  // Spec 087, REQ-2
  async hasDeliveredSource(target: DeliveryTarget): Promise<boolean> {
    const sources = await this.prisma.mediaSource.findMany({
      where: { ...target, status: 'SCANNED', retiredAt: null },
      select: { id: true },
    });
    if (sources.length === 0) return false;
    const jobsBySourceId = await this.jobsBySourceId(
      sources.map((source) => source.id),
    );
    return sources.some((source) =>
      isDeliveredSource('SCANNED', jobsBySourceId.get(source.id)?.jobs ?? []),
    );
  }

  // Spec 087, REQ-3 REQ-9; Spec 090, REQ-1
  async demoteDeliveredSources(
    target: DeliveryTarget,
    reason: string,
  ): Promise<number> {
    const sources = await this.prisma.mediaSource.findMany({
      where: { ...target, status: 'SCANNED', retiredAt: null },
      select: { id: true },
    });
    if (sources.length === 0) return 0;
    const jobsBySourceId = await this.jobsBySourceId(
      sources.map((source) => source.id),
    );
    const deliveredIds = sources
      .filter((source) =>
        isDeliveredSource('SCANNED', jobsBySourceId.get(source.id)?.jobs ?? []),
      )
      .map((source) => source.id);
    if (deliveredIds.length === 0) return 0;

    await this.prisma.$transaction(async (tx) => {
      await tx.mediaSource.updateMany({
        where: { id: { in: deliveredIds } },
        data: {
          retiredAt: new Date(),
        },
      });

      const { count: jobsClosed } = await tx.processJob.updateMany({
        where: {
          sourceFile: { mediaSourceId: { in: deliveredIds } },
          status: { in: IN_FLIGHT_ENCODE_STATUSES },
        },
        data: {
          status: 'ERROR',
          errorKey: ERROR_KEYS.SOURCE_REPLACED,
          errorParams: null,
          errorMessage: MESSAGES_EN[ERROR_KEYS.SOURCE_REPLACED],
        },
      });

      console.log(
        `[DownloadsService] ${reason}: ${deliveredIds.length} delivered source(s) replaced, ${jobsClosed} processJob(s) closed`,
      );
    });

    return deliveredIds.length;
  }

  private async compressionEnabled(): Promise<boolean> {
    const settingsMap = await this.settings.getMap();
    return settingsMap['compression_enabled'] !== 'false';
  }

  private toDownload(
    source: MediaSourceRow,
    target: Target,
    live: TorrentClientInfo | undefined,
    jobs: DownloadJob[],
    compressionEnabled: boolean,
    siblings: ResumeSibling[],
  ): Download {
    const derived = deriveSourceStatus({
      sourceStatus: source.status,
      jobs,
      live: live ? { state: live.state, progress: live.progress } : null,
    });

    const resume = deriveResume({
      status: derived.status,
      source,
      jobs,
      liveState: live?.rawState ?? null,
      siblings,
    });

    return {
      mediaSourceId: source.id,
      infoHash: source.infoHash ?? undefined,
      kind: source.kind,
      label: target.label,
      releaseTitle: source.releaseTitle ?? undefined,
      movieId: source.movieId ?? undefined,
      seasonId: source.seasonId ?? undefined,
      seasonNumber: target.seasonNumber,
      showId: target.showId,
      showTitle: target.showTitle,
      owned: target.owned,
      episodeId: source.episodeId ?? undefined,
      status: derived.status,
      torrentState: live?.rawState,
      downloadProgress: derived.downloadProgress ?? undefined,
      encodeProgress: derived.encodeProgress ?? undefined,
      // Spec 177, REQ-15
      compressionEnabled: compressionEnabled && !target.skipEncode,
      downloadSpeed: live?.dlspeed,
      encodeSpeed: derived.encodeSpeed ?? undefined,
      lastError: resume.lastError ?? undefined,
      retryable: resume.retryable,
      lostRace: hasRaceWinner(siblings),
      readAt: new Date(),
      retiredAt: source.retiredAt,
      jobs: jobs.map((job) => this.toDownloadJob(job, source, siblings)),
      musicTracks: [],
      awaitingFileSelection: false,
      unmatchedFiles: [],
      assignableFiles: [],
      sharedWithAlbums: [],
    };
  }

  // Spec 095, REQ-4 REQ-10
  private toDownloadJob(
    job: DownloadJob,
    source: MediaSourceRow,
    siblings: ResumeSibling[],
  ): DownloadJobView {
    const status = projectJobStatus(job.status);
    return {
      processJobId: job.id,
      label: jobLabel(job),
      episodeId: job.episodeId ?? undefined,
      seasonNumber: job.seasonNumber ?? undefined,
      episodeNumber: job.episodeNumber ?? undefined,
      status,
      progress: job.progress,
      encodeSpeed:
        status === 'ENCODING' ? (job.encodeSpeed ?? undefined) : undefined,
      lastError: jobLastError(job) ?? undefined,
      retryable: jobRetryable(job, source, siblings),
    };
  }

  // Spec 022, REQ-17
  async movieDownloads(movieId: number, userId: string): Promise<Download[]> {
    const movie = await this.prisma.movie.findFirst({
      where: { id: movieId, users: { some: { userId } } },
      select: { id: true, title: true },
    });
    if (!movie)
      throw i18nError.notFound(ERROR_KEYS.MOVIE_NOT_FOUND, { id: movieId });

    const sources = await this.prisma.mediaSource.findMany({
      where: { movieId },
      include: targetInclude(userId),
    });

    // Spec 022, REQ-4
    const [live, jobsBySourceId, compressionEnabled] = await Promise.all([
      this.liveInfoByHash(sanitizeTag(movie.title, movie.id)),
      this.jobsBySourceId(sources.map((source) => source.id)),
      this.compressionEnabled(),
    ]);

    return byLastActivity(sources, jobsBySourceId).map((source) =>
      this.toDownload(
        source,
        projectTarget(source),
        this.liveFor(source, live),
        jobsBySourceId.get(source.id)?.jobs ?? [],
        compressionEnabled,
        siblingsIn(source, sources, jobsBySourceId),
      ),
    );
  }

  async downloads(userId: string): Promise<Download[]> {
    // Spec 126, REQ-7; Spec 131, REQ-11
    const sources = await this.prisma.mediaSource.findMany({
      where: { musicAlbumId: null },
      include: targetInclude(userId),
    });

    const [live, jobsBySourceId, compressionEnabled, music] = await Promise.all(
      [
        this.liveInfoByHash(),
        this.jobsBySourceId(sources.map((source) => source.id)),
        this.compressionEnabled(),
        this.music.downloadsForMusic(userId),
      ],
    );

    const video = byLastActivity(sources, jobsBySourceId).map((source) =>
      this.toDownload(
        source,
        projectTarget(source),
        this.liveFor(source, live),
        jobsBySourceId.get(source.id)?.jobs ?? [],
        compressionEnabled,
        siblingsIn(source, sources, jobsBySourceId),
      ),
    );
    return [...video, ...music];
  }

  async activeDownloadCount(userId: string): Promise<number> {
    const rows = await this.downloads(userId);
    const titles = new Set<string>();
    for (const row of rows) {
      if (!ACTIVE_STATUSES.has(row.status)) continue;
      // Spec 126, REQ-7
      if (row.musicAlbumId != null) titles.add(`music:${row.musicAlbumId}`);
      else
        titles.add(
          row.showId != null ? `show:${row.showId}` : `movie:${row.movieId}`,
        );
    }
    return titles.size;
  }

  // Same ownership clause ShowsResolver already uses for `show(id)`
  // (009-show-detail) — written locally, not imported (see movieDownloads).
  async showDownloads(showId: number, userId: string): Promise<Download[]> {
    const show = await this.prisma.show.findFirst({
      where: { id: showId, users: { some: { userId } } },
      select: { id: true, title: true },
    });
    if (!show) throw i18nError.notFound(ERROR_KEYS.SHOW_NOT_AVAILABLE);

    // Spec 022, REQ-8
    const sources = await this.prisma.mediaSource.findMany({
      where: {
        OR: [{ season: { showId } }, { episode: { season: { showId } } }],
      },
      include: targetInclude(userId),
    });

    const [live, jobsBySourceId, compressionEnabled] = await Promise.all([
      this.liveInfoByHash(sanitizeTag(show.title, show.id)),
      this.jobsBySourceId(sources.map((source) => source.id)),
      this.compressionEnabled(),
    ]);

    return byLastActivity(sources, jobsBySourceId).map((source) =>
      this.toDownload(
        source,
        projectTarget(source),
        this.liveFor(source, live),
        jobsBySourceId.get(source.id)?.jobs ?? [],
        compressionEnabled,
        siblingsIn(source, sources, jobsBySourceId),
      ),
    );
  }

  // Spec 022, REQ-17
  private async findOwnedSource(
    mediaSourceId: number,
    userId: string,
  ): Promise<MediaSourceRow & TargetSource> {
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: mediaSourceId },
      include: targetInclude(userId),
    });

    const owned =
      !!source &&
      ((source.movie && source.movie.users.length > 0) ||
        (source.episode && source.episode.season.show.users.length > 0) ||
        (source.season && source.season.show.users.length > 0));

    if (!source || !owned) {
      throw i18nError.notFound(ERROR_KEYS.SOURCE_NOT_FOUND, {
        id: mediaSourceId,
      });
    }

    return source;
  }

  // Spec 022, REQ-18
  private requireTorrent(source: MediaSourceRow): string {
    if (!source.infoHash) {
      throw i18nError.badRequest(ERROR_KEYS.DOWNLOAD_NOT_A_TORRENT);
    }
    return source.infoHash;
  }

  // Spec 022, NFR-6
  private async callTorrentClient<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (err) {
      throw torrentClientFailure(err);
    }
  }

  // Spec 043, REQ-7; Spec 043, NFR-3
  private static readonly NON_TERMINAL_STATUSES: SourceStatus[] = [
    'PENDING',
    'QUEUED',
    'DOWNLOADING',
    'PAUSED',
  ];

  // Returns whether the guard matched, so the caller can keep the in-memory
  // row it already has consistent with what was actually written — a
  // matched write means `status` is now the real column value; a skipped
  // one (row already terminal) means the row the caller read is still
  // accurate as-is.
  private async writeStatusIfNonTerminal(
    mediaSourceId: number,
    status: SourceStatus,
  ): Promise<boolean> {
    const result = await this.prisma.mediaSource.updateMany({
      where: {
        id: mediaSourceId,
        status: { in: DownloadsService.NON_TERMINAL_STATUSES },
      },
      data: { status },
    });
    return result.count > 0;
  }

  async downloadStart(
    mediaSourceId: number,
    userId: string,
  ): Promise<Download> {
    // Spec 126, REQ-8
    if (await this.music.isMusicSource(mediaSourceId))
      return this.music.start(mediaSourceId, userId);
    const source = await this.findOwnedSource(mediaSourceId, userId);

    // Spec 090, REQ-5
    if (source.retiredAt) {
      throw i18nError.conflict(ERROR_KEYS.DOWNLOAD_RETRY_REPLACED);
    }

    const [live, jobsBySourceId, siblings] = await Promise.all([
      source.infoHash
        ? this.liveInfoForHash(source.infoHash)
        : Promise.resolve(undefined),
      this.jobsBySourceId([source.id]),
      this.siblingsOf(source),
    ]);
    const jobs = jobsBySourceId.get(source.id)?.jobs ?? [];
    const derived = deriveSourceStatus({
      sourceStatus: source.status,
      jobs,
      live: live ? { state: live.state, progress: live.progress } : null,
    });

    if (derived.status === 'ERROR') {
      return this.resumeErroredSource(source, userId, jobs, live, siblings);
    }

    // After the ERROR branch above, which answers the more specific
    // error.download.retry_replaced through deriveResume for a source
    // replaced on purpose, and before any write or torrent-client call — a
    // loser cannot be resumed into a race its target already decided.
    if (hasRaceWinner(siblings)) {
      throw i18nError.conflict(ERROR_KEYS.DOWNLOAD_RETRY_SUPERSEDED);
    }

    // Spec 097, REQ-5 REQ-9 REQ-16
    if (jobs.some((job) => job.status === 'STOPPED')) {
      await this.resumeEncodeStage(jobs);
      await this.recomputeStatus(source);
      return this.reloadDownload(source.id, userId);
    }

    const infoHash = this.requireTorrent(source);

    await this.callTorrentClient(() => this.qbittorrent.start(infoHash));
    if (await this.writeStatusIfNonTerminal(mediaSourceId, 'QUEUED')) {
      source.status = 'QUEUED';
    }

    const [liveAfter, jobsAfter, compressionEnabled, siblingsAfter] =
      await Promise.all([
        this.liveInfoForHash(infoHash),
        this.jobsBySourceId([source.id]),
        this.compressionEnabled(),
        this.siblingsOf(source),
      ]);
    return this.toDownload(
      source,
      projectTarget(source),
      liveAfter,
      jobsAfter.get(source.id)?.jobs ?? [],
      compressionEnabled,
      siblingsAfter,
    );
  }

  private async resumeErroredSource(
    source: MediaSourceRow & TargetSource,
    userId: string,
    jobs: DownloadJob[],
    live: TorrentClientInfo | undefined,
    siblings: ResumeSibling[],
  ): Promise<Download> {
    const verdict = deriveResume({
      status: 'ERROR',
      source,
      jobs,
      liveState: live?.rawState ?? null,
      siblings,
    });

    if (verdict.refusalKey === ERROR_KEYS.DOWNLOAD_RETRY_REPLACED) {
      throw i18nError.conflict(ERROR_KEYS.DOWNLOAD_RETRY_REPLACED);
    }
    if (verdict.refusalKey === ERROR_KEYS.DOWNLOAD_RETRY_SUPERSEDED) {
      throw i18nError.conflict(ERROR_KEYS.DOWNLOAD_RETRY_SUPERSEDED);
    }
    if (verdict.refusalKey) {
      throw i18nError.badRequest(ERROR_KEYS.DOWNLOAD_RETRY_UNAVAILABLE);
    }

    const stage = verdict.lastError?.stage;
    let recomputed = false;
    if (stage === 'ENCODE') {
      await this.resumeEncodeStage(jobs);
    } else if (stage === 'SCAN') {
      recomputed = await this.resumeScanStage(source);
    } else if (stage === 'DOWNLOAD' && source.infoHash) {
      const infoHash = source.infoHash;
      await this.callTorrentClient(() => this.qbittorrent.start(infoHash));
      await this.clearTorrentClientError(source.id, 'QUEUED');
    }

    // Spec 116, REQ-1
    if (!recomputed) await this.recomputeStatus(source);

    const fresh = await this.findOwnedSource(source.id, userId);
    const [liveAfter, jobsAfter, compressionEnabled, siblingsAfter] =
      await Promise.all([
        fresh.infoHash
          ? this.liveInfoForHash(fresh.infoHash)
          : Promise.resolve(undefined),
        this.jobsBySourceId([fresh.id]),
        this.compressionEnabled(),
        this.siblingsOf(fresh),
      ]);
    return this.toDownload(
      fresh,
      projectTarget(fresh),
      liveAfter,
      jobsAfter.get(fresh.id)?.jobs ?? [],
      compressionEnabled,
      siblingsAfter,
    );
  }

  // Spec 097, REQ-5 REQ-12 NFR-5
  private async resumeEncodeStage(jobs: DownloadJob[]): Promise<void> {
    const resumable = jobs.filter(
      (job) => job.status === 'ERROR' || job.status === 'STOPPED',
    );
    const matched: DownloadJob[] = [];
    for (const job of resumable) {
      const result = await this.prisma.processJob.updateMany({
        where: { id: job.id, status: job.status },
        data: {
          status: 'WAITING',
          progress: 0,
          encodeSpeed: null,
          recoveryCount: 0,
          errorKey: null,
          errorParams: null,
          errorMessage: null,
        },
      });
      if (result.count > 0) matched.push(job);
    }
    if (matched.length === 0) return;

    try {
      for (const job of matched) {
        // Spec 097, REQ-5
        if (!(await this.encodeQueue.removeEncode(job.id))) {
          throw new Error(
            `job-${job.id} is still present in the encode queue after removeEncode`,
          );
        }
        await this.encodeQueue.addEncode({ processJobId: job.id });
        // Spec 095, REQ-11
        if (!(await this.encodeQueue.isEncodePending(job.id))) {
          throw new Error(
            `job-${job.id} is not waiting in the encode queue after addEncode`,
          );
        }
      }
    } catch (err) {
      console.error(
        '[DownloadsService] failed to re-enqueue encode jobs on resume:',
        err,
      );
      for (const job of matched) {
        await this.prisma.processJob.updateMany({
          where: { id: job.id, status: 'WAITING' },
          data:
            job.status === 'STOPPED'
              ? {
                  status: 'STOPPED',
                  errorKey: null,
                  errorParams: null,
                  errorMessage: null,
                }
              : {
                  status: 'ERROR',
                  errorKey: job.errorKey,
                  errorParams: job.errorParams,
                  errorMessage: job.errorMessage,
                },
        });
      }
      throw i18nError.serviceUnavailable(
        ERROR_KEYS.DOWNLOAD_RETRY_ENQUEUE_FAILED,
      );
    }

    await this.prisma.processJob.updateMany({
      where: { id: { in: matched.map((job) => job.id) }, status: 'WAITING' },
      data: { status: 'QUEUED' },
    });
  }

  private async resumeScanStage(
    source: Pick<MediaSourceRow, 'id' | 'movieId' | 'episodeId' | 'seasonId'>,
  ): Promise<boolean> {
    const mediaSourceId = source.id;
    const result = await this.prisma.mediaSource.updateMany({
      where: { id: mediaSourceId, status: 'ERROR' },
      data: { status: 'READY' },
    });
    if (result.count === 0) return false;

    // Spec 087, REQ-5 REQ-6
    let raceResult: RaceOutcome;
    try {
      raceResult = await this.resolveRace(mediaSourceId);
      if (raceResult.outcome !== 'WON') return false;
      await this.queue.removeSourceReady(mediaSourceId);
      // Spec 116, REQ-1
      await this.recomputeStatus(source);
      await this.queue.addSourceReady({ mediaSourceId });
      return true;
    } catch (err) {
      console.error(
        `[DownloadsService] failed to re-enqueue scan for mediaSource ${mediaSourceId}:`,
        err,
      );
      await this.prisma.mediaSource.updateMany({
        where: { id: mediaSourceId, status: 'READY' },
        data: { status: 'ERROR' },
      });
      throw i18nError.serviceUnavailable(
        ERROR_KEYS.DOWNLOAD_RETRY_ENQUEUE_FAILED,
      );
    }
  }

  // Spec 095, REQ-11 REQ-12
  private async loadOwnedJob(processJobId: number, userId: string) {
    const row = await this.prisma.processJob.findUnique({
      where: { id: processJobId },
      select: {
        sourceFile: { select: { mediaSourceId: true, filePath: true } },
      },
    });
    if (!row)
      throw i18nError.notFound(ERROR_KEYS.PROCESS_JOB_NOT_FOUND, {
        id: processJobId,
      });

    let source: MediaSourceRow & TargetSource;
    try {
      source = await this.findOwnedSource(row.sourceFile.mediaSourceId, userId);
    } catch (err) {
      if (err instanceof NotFoundException) {
        throw i18nError.notFound(ERROR_KEYS.PROCESS_JOB_NOT_FOUND, {
          id: processJobId,
        });
      }
      throw err;
    }

    if (source.retiredAt)
      throw i18nError.conflict(ERROR_KEYS.DOWNLOAD_RETRY_REPLACED);

    const [jobsBySourceId, siblings] = await Promise.all([
      this.jobsBySourceId([source.id]),
      this.siblingsOf(source),
    ]);
    const jobs = jobsBySourceId.get(source.id)?.jobs ?? [];
    const job = jobs.find((candidate) => candidate.id === processJobId);
    if (!job)
      throw i18nError.notFound(ERROR_KEYS.PROCESS_JOB_NOT_FOUND, {
        id: processJobId,
      });

    if (hasRaceWinner(siblings))
      throw i18nError.conflict(ERROR_KEYS.DOWNLOAD_RETRY_SUPERSEDED);

    return { source, jobs, job, siblings, filePath: row.sourceFile.filePath };
  }

  private async reloadDownload(
    mediaSourceId: number,
    userId: string,
  ): Promise<Download> {
    const fresh = await this.findOwnedSource(mediaSourceId, userId);
    const [live, jobsAfter, compressionEnabled, siblings] = await Promise.all([
      fresh.infoHash
        ? this.liveInfoForHash(fresh.infoHash)
        : Promise.resolve(undefined),
      this.jobsBySourceId([fresh.id]),
      this.compressionEnabled(),
      this.siblingsOf(fresh),
    ]);
    return this.toDownload(
      fresh,
      projectTarget(fresh),
      live,
      jobsAfter.get(fresh.id)?.jobs ?? [],
      compressionEnabled,
      siblings,
    );
  }

  // Spec 095, REQ-11 NFR-6
  async encodeJobStart(
    processJobId: number,
    userId: string,
  ): Promise<Download> {
    const { source, job, siblings } = await this.loadOwnedJob(
      processJobId,
      userId,
    );

    // Spec 097, REQ-12
    const resumable =
      job.status === 'STOPPED' ||
      (job.status === 'ERROR' && jobRetryable(job, source, siblings));
    if (!resumable) {
      throw i18nError.conflict(ERROR_KEYS.PROCESS_JOB_NOT_RESUMABLE);
    }

    await this.resumeEncodeStage([job]);
    await this.recomputeStatus(source);

    return this.reloadDownload(source.id, userId);
  }

  // Spec 097, REQ-2 REQ-6 REQ-7 REQ-9
  private async stopJobs(jobIds: number[], runningId?: number): Promise<void> {
    await this.prisma.processJob.updateMany({
      where: { id: { in: jobIds }, status: { in: ACTIVE_ENCODE_STATUSES } },
      data: { status: 'STOPPED', progress: 0, encodeSpeed: null },
    });
    await this.withdrawAndCancel(jobIds, runningId);
  }

  // Spec 097, REQ-2 REQ-6
  private async withdrawAndCancel(
    jobIds: number[],
    runningId?: number,
  ): Promise<void> {
    for (const id of jobIds.filter((candidate) => candidate !== runningId)) {
      try {
        await this.encodeQueue.removeEncode(id);
      } catch (err) {
        console.error(
          `[DownloadsService] could not withdraw job ${id} from the encode queue:`,
          err,
        );
      }
    }
    if (runningId !== undefined) {
      try {
        await this.encodeQueue.publishCancel(runningId);
        await this.encodeQueue.removeEncode(runningId);
      } catch (err) {
        console.error(
          `[DownloadsService] could not cancel or withdraw job ${runningId}:`,
          err,
        );
      }
    }
  }

  // Spec 097, REQ-11
  async encodeJobStop(processJobId: number, userId: string): Promise<Download> {
    const { source, job } = await this.loadOwnedJob(processJobId, userId);

    if (
      job.status !== 'WAITING' &&
      job.status !== 'QUEUED' &&
      job.status !== 'ENCODING'
    ) {
      throw i18nError.conflict(ERROR_KEYS.PROCESS_JOB_NOT_RUNNING);
    }

    await this.stopJobs(
      [job.id],
      job.status === 'ENCODING' ? job.id : undefined,
    );
    await this.recomputeStatus(source);

    return this.reloadDownload(source.id, userId);
  }

  // Spec 095, REQ-12 REQ-16 REQ-18 NFR-5
  async encodeJobDiscard(
    processJobId: number,
    userId: string,
  ): Promise<Download> {
    const { source, jobs, job, filePath } = await this.loadOwnedJob(
      processJobId,
      userId,
    );

    if (job.status === 'COMPLETED' || job.status === 'DISCARDED') {
      throw i18nError.conflict(ERROR_KEYS.PROCESS_JOB_NOT_DISCARDABLE);
    }

    const written = await this.prisma.processJob.updateMany({
      where: {
        id: processJobId,
        status: { in: [...ACTIVE_ENCODE_STATUSES, 'ERROR', 'STOPPED'] },
      },
      data: { status: 'DISCARDED', encodeSpeed: null },
    });
    if (written.count === 0) {
      throw i18nError.conflict(ERROR_KEYS.PROCESS_JOB_NOT_DISCARDABLE);
    }

    await this.withdrawAndCancel([processJobId], processJobId);

    try {
      if (await this.mediaRoots.isInsideRoot('downloads', filePath)) {
        await rm(filePath, { force: true });
      } else {
        console.error(
          `[DownloadsService] encodeJobDiscard: ${filePath} is outside the downloads root — deleting nothing`,
        );
      }
    } catch (err) {
      console.error(
        `[DownloadsService] encodeJobDiscard: could not delete ${filePath}:`,
        err,
      );
    }

    const hasUnmatchedFiles = source.hasUnmatchedFiles ?? true;
    const before = cleanupDecision(jobs, hasUnmatchedFiles);
    const jobsAfter = jobs.map((candidate) =>
      candidate.id === processJobId
        ? { ...candidate, status: 'DISCARDED' as const }
        : candidate,
    );
    const after = cleanupDecision(jobsAfter, hasUnmatchedFiles);

    if (after.removeTorrent && !before.removeTorrent) {
      try {
        if (source.infoHash) {
          const infoHash = source.infoHash;
          await this.callTorrentClient(() =>
            this.qbittorrent.remove(infoHash, false),
          );
        }
        if (isDeliveredSource(source.status, jobsAfter, source.retiredAt)) {
          await this.unwindLosingSiblings(source);
        }
      } catch (err) {
        console.error(
          `[DownloadsService] encodeJobDiscard: could not finish the torrent cleanup for source ${source.id}:`,
          err,
        );
      }
    }
    if (after.deleteDownloadPath && !before.deleteDownloadPath) {
      await this.deleteResidue(source);
    }

    await this.recomputeStatus(source);

    return this.reloadDownload(source.id, userId);
  }

  async downloadStop(mediaSourceId: number, userId: string): Promise<Download> {
    // Spec 126, REQ-8
    if (await this.music.isMusicSource(mediaSourceId))
      return this.music.stop(mediaSourceId, userId);
    const source = await this.findOwnedSource(mediaSourceId, userId);

    // Spec 097, REQ-1 REQ-2 REQ-3 REQ-9
    const jobs =
      (await this.jobsBySourceId([source.id])).get(source.id)?.jobs ?? [];
    const active = jobs.filter((job) =>
      ACTIVE_ENCODE_STATUSES.includes(job.status),
    );
    if (active.length > 0) {
      const running = active.find((job) => job.status === 'ENCODING');
      await this.stopJobs(
        active.map((job) => job.id),
        running?.id,
      );
      await this.recomputeStatus(source);
      return this.reloadDownload(source.id, userId);
    }

    const infoHash = this.requireTorrent(source);

    await this.callTorrentClient(() => this.qbittorrent.stop(infoHash));
    if (await this.writeStatusIfNonTerminal(mediaSourceId, 'PAUSED')) {
      source.status = 'PAUSED';
    }

    const [live, jobsBySourceId, compressionEnabled, siblings] =
      await Promise.all([
        this.liveInfoForHash(infoHash),
        this.jobsBySourceId([source.id]),
        this.compressionEnabled(),
        this.siblingsOf(source),
      ]);
    return this.toDownload(
      source,
      projectTarget(source),
      live,
      jobsBySourceId.get(source.id)?.jobs ?? [],
      compressionEnabled,
      siblings,
    );
  }

  // Spec 047, NFR-2; Spec 047, REQ-1
  async downloadDelete(
    mediaSourceId: number,
    userId: string,
  ): Promise<boolean> {
    // Spec 126, REQ-8
    if (await this.music.isMusicSource(mediaSourceId))
      return this.music.delete(mediaSourceId, userId);
    const source = await this.findOwnedSource(mediaSourceId, userId);

    await this.unwindSource(source, { removeTorrent: true });

    await this.recomputeStatus(source);

    return true;
  }

  // Per-source steps of the unwind, shared by downloadDelete and
  // unwindSourcesForTitle (067). Order is the contract: torrent client first
  // (skipped when the caller already batched it), then queued/running work
  // withdrawn, then disk, then the row.
  private async unwindSource(
    source: MediaSourceRow,
    opts: { removeTorrent: boolean },
  ): Promise<void> {
    const mediaSourceId = source.id;
    const jobs = await this.prisma.processJob.findMany({
      where: { sourceFile: { mediaSourceId } },
      select: { id: true },
    });

    if (opts.removeTorrent && source.infoHash) {
      const infoHash = source.infoHash;
      // Spec 047, REQ-2; Spec 047, REQ-11
      await this.callTorrentClient(() =>
        this.qbittorrent.remove(infoHash, true),
      );
    }

    // Spec 047, REQ-3; Spec 047, REQ-4
    for (const job of jobs) {
      await this.encodeQueue.publishCancel(job.id);
      await this.encodeQueue.removeEncode(job.id);
    }
    await this.queue.removeSourceReady(mediaSourceId);

    await this.deleteResidue(source);

    // Cascades remove SourceFile/ProcessJob — never deleted by hand.
    await this.prisma.mediaSource.delete({ where: { id: mediaSourceId } });
  }

  // Spec 067, NFR-2; Spec 067, NFR-3
  async unwindSourcesForTitle(
    scope: { movieId: number } | { showId: number },
  ): Promise<void> {
    const where =
      'movieId' in scope
        ? { movieId: scope.movieId }
        : {
            OR: [
              { season: { showId: scope.showId } },
              { episode: { season: { showId: scope.showId } } },
            ],
          };
    const sources = await this.prisma.mediaSource.findMany({ where });

    const hashes = sources
      .map((s) => s.infoHash)
      .filter((h): h is string => !!h);
    if (hashes.length > 0) {
      await this.callTorrentClient(() => this.qbittorrent.remove(hashes, true));
    }

    for (const source of sources) {
      await this.unwindSource(source, { removeTorrent: false });
    }
  }

  // The post-delivery sweep, moved here from process-jobs/ so it reuses the
  // same per-source unwind (unwindSource) and recompute every other
  // deletion path already uses, rather than a second deletion sequence that
  // removes the torrent and the row alone and never touches queued work,
  // disk residue or the target's status.
  async unwindLosingSiblings(winner: {
    id: number;
    movieId: number | null;
    episodeId: number | null;
    seasonId: number | null;
  }): Promise<void> {
    const targetWhere = winner.movieId
      ? { movieId: winner.movieId }
      : winner.episodeId
        ? { episodeId: winner.episodeId }
        : winner.seasonId
          ? { seasonId: winner.seasonId }
          : null;

    if (!targetWhere) return;

    const siblings = await this.prisma.mediaSource.findMany({
      where: { ...targetWhere, id: { not: winner.id } },
    });
    if (siblings.length === 0) return;

    const jobsBySourceId = await this.jobsBySourceId(
      siblings.map((sibling) => sibling.id),
    );
    // Both terms are required: isDeliveredSource already answers false for a
    // retired source, but the explicit retiredAt check is kept so a future
    // change to that predicate cannot silently start sweeping a retired row.
    const losers = siblings.filter(
      (sibling) =>
        !isDeliveredSource(
          sibling.status,
          jobsBySourceId.get(sibling.id)?.jobs ?? [],
          sibling.retiredAt,
        ) && sibling.retiredAt === null,
    );

    // Unlike unwindSourcesForTitle's batched remove, which intentionally
    // aborts the whole unwind on failure since a user-visible delete must
    // not half-apply, this sweep runs off the pipeline with no caller to
    // retry it — a torrent-client outage must log and let every loser row
    // and its residue still be purged, not orphan them.
    const hashes = losers
      .map((loser) => loser.infoHash)
      .filter((h): h is string => !!h);
    if (hashes.length > 0) {
      try {
        await this.callTorrentClient(() =>
          this.qbittorrent.remove(hashes, true),
        );
      } catch (err) {
        console.error(
          `[DownloadsService] unwindLosingSiblings: could not remove ${hashes.length} losing sibling(s) from the torrent client:`,
          err,
        );
      }
    }

    for (const loser of losers) {
      await this.unwindSource(loser, { removeTorrent: false });
    }

    await this.recomputeStatus(winner);
  }

  // Spec 047, T006; Spec 047, REQ-8; Spec 047, REQ-9; Spec 047, REQ-10
  private async deleteResidue(source: MediaSourceRow): Promise<void> {
    const downloadPath = source.downloadPath;
    if (!downloadPath) {
      console.log(
        `[DownloadsService] mediaSource ${source.id}: no downloadPath, nothing to delete`,
      );
      return;
    }

    let downloadsRoot: string;
    try {
      const config = await this.settings.getMap();
      downloadsRoot = await this.mediaRoots.resolveFromRoot(
        'downloads',
        config.path_downloads ?? '.',
      );
    } catch (err) {
      console.error(
        `[DownloadsService] mediaSource ${source.id}: could not resolve the downloads root:`,
        err,
      );
      return;
    }

    if (!(await this.mediaRoots.isInsideRoot('downloads', downloadPath))) {
      console.error(
        `[DownloadsService] mediaSource ${source.id}: downloadPath ${downloadPath} is outside the downloads root (${downloadsRoot}) — deleting nothing`,
      );
      return;
    }

    try {
      if (source.kind === 'LOCAL_FILE') {
        // A tus upload: one file staged in its own directory
        // (<downloads>/imports/<uploadId>/<file>). Non-recursive rmdir on
        // purpose — an ENOTEMPTY must leave whatever else is in there alone.
        await rm(downloadPath, { force: true });
        await rmdir(dirname(downloadPath)).catch((err) => {
          console.log(
            `[DownloadsService] mediaSource ${source.id}: could not rmdir ${dirname(downloadPath)} (probably not empty):`,
            err instanceof Error ? err.message : err,
          );
        });
      } else {
        // TORRENT_SEARCH, TORRENT_FILE, LOCAL_FOLDER: the whole download
        // directory (or the file itself, for a single-file torrent) is
        // owned by this source alone.
        await rm(downloadPath, { recursive: true, force: true });
      }
    } catch (err) {
      console.error(
        `[DownloadsService] mediaSource ${source.id}: could not delete ${downloadPath}:`,
        err,
      );
    }
  }

  // Spec 047, T007; Spec 047, REQ-12; Spec 089, REQ-13
  private async recomputeStatus(
    source: Pick<MediaSourceRow, 'movieId' | 'episodeId' | 'seasonId'>,
  ): Promise<void> {
    if (source.movieId) {
      await this.titleStatus.recomputeMovie(source.movieId);
      return;
    }
    if (source.episodeId) {
      await this.titleStatus.recomputeEpisode(source.episodeId);
      return;
    }
    if (source.seasonId) {
      await this.titleStatus.recomputeSeason(source.seasonId);
    }
  }

  // Single-torrent lookup for the three control mutations above — cheaper
  // and simpler than recomputing a title tag here, and each of these three
  // acts on exactly one hash.
  private async liveInfoForHash(
    infoHash: string,
  ): Promise<TorrentClientInfo | undefined> {
    try {
      const rows = await this.qbittorrent.info();
      await this.writeBackLiveStates(rows);
      const wanted = infoHash.toLowerCase();
      return rows.find((row) => row.hash.toLowerCase() === wanted);
    } catch (err) {
      console.error(
        `[DownloadsService] could not reread mediaSource state after the mutation: ${describeTorrentClientFailure(err)}`,
      );
      return undefined;
    }
  }

  // Spec 022, REQ-12; Spec 022, REQ-13; Spec 022, REQ-14; Spec 022, REQ-19; Spec 087, REQ-5
  async resolveRace(mediaSourceId: number): Promise<RaceOutcome> {
    const winner = await this.prisma.mediaSource.findUnique({
      where: { id: mediaSourceId },
    });
    if (!winner) {
      console.log(
        `[torrentCompleted] resolveRace: mediaSource ${mediaSourceId} does not exist`,
      );
      return {
        outcome: 'IGNORED',
        message: `ignorado: mediaSource ${mediaSourceId} no existe`,
      };
    }

    // A source already ERROR (027-replace-completed-media's force demotion)
    // is not a legitimate race winner — a defensive guard for any future
    // caller of this method; handleTorrentCompleted below never reaches
    // this with an ERROR source, since its own ERROR rung runs first.
    if (winner.status === 'ERROR') {
      console.log(
        `[torrentCompleted] resolveRace: mediaSource ${mediaSourceId} is in ERROR, not a valid winner`,
      );
      return {
        outcome: 'IGNORED',
        message: `ignorado: mediaSource ${mediaSourceId} está en ERROR`,
      };
    }

    const targetWhere = winner.movieId
      ? { movieId: winner.movieId }
      : winner.episodeId
        ? { episodeId: winner.episodeId }
        : winner.seasonId
          ? { seasonId: winner.seasonId }
          : null;

    if (!targetWhere) {
      console.log(
        `[torrentCompleted] resolveRace: mediaSource ${mediaSourceId} has no target`,
      );
      return {
        outcome: 'IGNORED',
        message: `ignorado: mediaSource ${mediaSourceId} sin target`,
      };
    }

    const siblings = await this.prisma.mediaSource.findMany({
      where: { ...targetWhere, id: { not: mediaSourceId } },
    });

    // Spec 022, REQ-13; Spec 022, REQ-15
    const siblingJobs = await this.jobsBySourceId(
      siblings.map((sibling) => sibling.id),
    );
    const alreadyWon = siblings.some((sibling) =>
      isRaceWinner(
        sibling.status,
        siblingJobs.get(sibling.id)?.jobs ?? [],
        sibling.retiredAt ?? null,
      ),
    );
    if (alreadyWon) {
      console.log(
        `[torrentCompleted] resolveRace: mediaSource ${mediaSourceId} superseded, the target already has a winner`,
      );
      // Spec 087, REQ-5
      if (winner.infoHash) {
        try {
          await this.qbittorrent.stop(winner.infoHash);
        } catch (err) {
          // Spec 022, NFR-6
          console.error(
            `[torrentCompleted] resolveRace: could not stop superseded mediaSource ${mediaSourceId} in the torrent client:`,
            err,
          );
        }
      }
      await this.prisma.mediaSource.update({
        where: { id: mediaSourceId },
        data: {
          status: 'ERROR',
          errorKey: ERROR_KEYS.SOURCE_SUPERSEDED,
          errorMessage: MESSAGES_EN[ERROR_KEYS.SOURCE_SUPERSEDED],
          errorParams: null,
        },
      });
      return {
        outcome: 'SUPERSEDED',
        message: `ignorado: mediaSource ${mediaSourceId} superado por otro source de este target`,
      };
    }

    const losers = siblings.filter(
      (sibling) =>
        sibling.status !== 'ERROR' &&
        sibling.status !== 'READY' &&
        sibling.status !== 'SCANNED',
    );

    let pausedCount = 0;
    for (const loser of losers) {
      if (loser.infoHash) {
        try {
          await this.qbittorrent.stop(loser.infoHash);
        } catch (err) {
          // Spec 022, NFR-6
          console.error(
            `[torrentCompleted] resolveRace: could not pause mediaSource ${loser.id} in the torrent client:`,
            err,
          );
          continue;
        }
      }
      await this.prisma.mediaSource.update({
        where: { id: loser.id },
        data: { status: 'PAUSED' },
      });
      pausedCount++;
    }

    console.log(
      `[torrentCompleted] resolveRace: mediaSource ${mediaSourceId} won, ${pausedCount} sibling(s) paused`,
    );
    return {
      outcome: 'WON',
      message: `ganador: mediaSource ${mediaSourceId}, ${pausedCount} pausado(s)`,
    };
  }

  // Spec 135, REQ-2 REQ-3 REQ-4
  async handleHookCompletion(infoHash: string): Promise<string> {
    let live: TorrentClientInfo | null;
    try {
      live = await this.qbittorrent.infoByHash(infoHash);
    } catch (err) {
      console.error(
        `[torrentCompleted] accepted unverified: could not read ${infoHash} from the torrent client: ${describeTorrentClientFailure(err)}`,
      );
      return this.handleTorrentCompleted(infoHash);
    }

    if (!live || live.state !== 'READY') {
      const reason = live
        ? `torrent client reports state ${live.state} (${live.rawState})`
        : 'torrent client does not hold it';
      console.log(`[torrentCompleted] ignored: ${infoHash} ${reason}`);
      return `ignorado: ${infoHash} no figura terminado en el cliente de torrents`;
    }

    return this.handleTorrentCompleted(infoHash);
  }

  async handleTorrentCompleted(infoHash: string): Promise<string> {
    // Spec 132, REQ-7
    const musicTorrent = await this.prisma.musicTorrent.findUnique({
      where: { infoHash: infoHash.toLowerCase() },
      select: { id: true },
    });
    if (musicTorrent) {
      return this.musicTorrents.completedTorrent(musicTorrent.id);
    }

    const mediaSource = await this.prisma.mediaSource.findUnique({
      where: { infoHash },
      include: { movie: true, episode: true },
    });

    if (!mediaSource) {
      console.log(
        `[torrentCompleted] ignored: ${infoHash} does not match any MediaSource`,
      );
      return `ignorado: ${infoHash} no corresponde a ningún MediaSource`;
    }

    // Spec 131, REQ-7
    if (typeof mediaSource.musicAlbumId === 'number') {
      return `ignored: ${infoHash} belongs to a music source with no torrent row`;
    }

    if (mediaSource.status === 'READY' || mediaSource.status === 'SCANNED') {
      console.log(
        `[torrentCompleted] already processed: mediaSource ${mediaSource.id} in state ${mediaSource.status}`,
      );
      return `ya procesado: mediaSource ${mediaSource.id} en estado ${mediaSource.status}`;
    }

    // Deliberately still runs before resolveRace below: resolveRace pauses
    // this source's *siblings*, and an ERROR source's late completion must
    // never pause whatever superseded it.
    if (
      mediaSource.status === 'ERROR' &&
      (mediaSource.errorKey !== ERROR_KEYS.DOWNLOAD_TORRENT_CLIENT_ERROR ||
        !(await this.clearTorrentClientError(mediaSource.id, 'DOWNLOADING')))
    ) {
      console.log(
        `[torrentCompleted] ignored: mediaSource ${mediaSource.id} is in ERROR (replaced)`,
      );
      return `ignorado: mediaSource ${mediaSource.id} está en ERROR (reemplazado)`;
    }

    if (!mediaSource.downloadPath) {
      const errorMessage = MESSAGES_EN[ERROR_KEYS.SOURCE_NO_DOWNLOAD_PATH];
      await this.prisma.mediaSource.update({
        where: { id: mediaSource.id },
        data: {
          status: 'ERROR',
          errorMessage,
          errorKey: ERROR_KEYS.SOURCE_NO_DOWNLOAD_PATH,
          errorParams: null,
        },
      });
      console.error(
        `[torrentCompleted] mediaSource ${mediaSource.id}: ${errorMessage}`,
      );
      return `error: mediaSource ${mediaSource.id} sin downloadPath, marcado ERROR`;
    }

    // Spec 022, REQ-12; Spec 022, REQ-13; Spec 087, REQ-5
    const raceResult = await this.resolveRace(mediaSource.id);
    if (raceResult.outcome !== 'WON') {
      return raceResult.message;
    }

    await this.prisma.mediaSource.update({
      where: { id: mediaSource.id },
      data: { status: 'READY' }, // READY = "Archivos disponibles en disco"
    });

    // Spec 089, REQ-1 REQ-8
    if (mediaSource.movie) {
      await this.titleStatus.recomputeMovie(mediaSource.movie.id);
    }
    if (mediaSource.episode) {
      await this.titleStatus.recomputeEpisode(mediaSource.episode.id);
    }

    await this.queue.addSourceReady({ mediaSourceId: mediaSource.id });

    // Spec 095, REQ-1 REQ-3
    try {
      await this.qbittorrent.stop(infoHash);
    } catch (err) {
      console.error(
        `[torrentCompleted] could not stop mediaSource ${mediaSource.id} after enqueueing its scan:`,
        err,
      );
    }

    console.log(`[torrentCompleted] encolado: mediaSource ${mediaSource.id}`);
    return `encolado: mediaSource ${mediaSource.id}`;
  }
}
