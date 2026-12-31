import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { relative } from 'node:path';
import { MediaStatus, Prisma, SourceKind, SourceStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { SettingsService } from '@/settings/settings.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicYoutubeHoldService } from '@/queue/music-youtube-hold.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { deriveMusicTrackStatus } from '@/pipeline-status/music-status';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { oweDeviceRebuilds } from '@/music-devices/owe-rebuild';
import { Download } from '@/downloads/entities/download.entity';
import { heldArtistWhere, ownedAlbumWhere } from '@/music/ownership';
import { TRACK_ARTISTS_INCLUDE, toMusicTrack } from '@/music/rows';
import { loadCreditDirectory } from '@/music/credit-names';
import { effectiveAlbumTitle } from '@/music/album-title';
import {
  effectiveArtistName,
  effectiveTrackTitle,
} from '@/music/readable-names';
import { MusicTrack } from '@/music/entities/music-track.entity';
import { MusicTrackCandidate } from './entities/music-track-candidate.entity';
import {
  PlaylistVideoKind,
  videoFits,
} from '@/music-playlists/playlist-video-fit';
import { parseYoutubeVideoId, youtubeWatchUrl } from './youtube-link';
import { FolderChoice, folderChoicesOf } from './torrent-assign';
import {
  musicTorrentFields,
  SharingSource,
  sharedTorrentFacts,
  toMusicDownload,
} from './music-download.projection';
import {
  MusicFilesService,
  musicSourceFolder,
  segmentNumber,
} from './music-files.service';
import { MusicLibraryPathsService } from './music-library-paths.service';
import { QbittorrentClient } from '@/clients/torrent/client';
import {
  describeTorrentClientFailure,
  torrentClientFailure,
} from '@/downloads/torrent-client-failure';
import { MusicTorrentLive } from './music-download.projection';
import {
  ACTIVE_ROW_WHERE,
  UNFINISHED_ROW_STATUSES,
} from './music-source-activity';
import {
  MUSIC_TORRENT_KINDS,
  MusicTorrentCleanupService,
} from './music-torrent-cleanup.service';

import { hasOpenClean } from './clean-run';
import {
  createTrackReplaceRun,
  enqueueTrackReplaceItems,
} from './music-track-replace';
import { MusicFilingHoldService } from './music-filing-hold.service';
import { lockMusicAlbum } from './album-lock';
import { MusicDiscVideoService } from './music-disc-video.service';
import {
  EnrichmentPriority,
  MUSIC_ENRICHMENT_PRIORITY,
} from './enrichment-priority';

type Tx = Prisma.TransactionClient;

export const MUSIC_SOURCE_KIND = 'YOUTUBE_MUSIC' as const;
// Spec 131, T003
export const YOUTUBE_ROW = {
  mediaSource: { kind: MUSIC_SOURCE_KIND },
} as const;
export const HOLD_KEYS: string[] = [
  ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
  ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES,
];
export const WAITING_STATUSES: SourceStatus[] = ['PENDING', 'QUEUED'];
// Spec 131, REQ-10
export const NOT_MATCHED_ONLY = {
  OR: [{ matchOnly: false }, { videoId: null }],
  // Spec 162, REQ-8
  discVideoDownloadId: null,
};

const ACQUIRABLE: MediaStatus[] = ['MISSING', 'ERROR'];
const STOPPABLE: SourceStatus[] = ['PENDING', 'QUEUED', 'DOWNLOADING'];
const UNFINISHED: SourceStatus[] = UNFINISHED_ROW_STATUSES;
const CONVERT_IN_PLACE: string[] = [
  ERROR_KEYS.MUSIC_CONVERT_FAILED,
  ERROR_KEYS.MUSIC_CONVERT_INTERRUPTED,
];
const FILE_IN_PLACE: string[] = [
  ERROR_KEYS.MUSIC_FILE_FAILED,
  ERROR_KEYS.MUSIC_FILE_INTERRUPTED,
];
// Spec 131, REQ-12
const TORRENT_STOPPABLE: SourceStatus[] = ['PENDING', 'QUEUED', 'DOWNLOADING'];
const TORRENT_RUNNING: SourceStatus[] = ['QUEUED', 'DOWNLOADING'];
const TORRENT_HELD: SourceStatus[] = ['PAUSED', 'PENDING'];
const RESCAN_KEYS: string[] = [
  ERROR_KEYS.MUSIC_SCAN_FAILED,
  ERROR_KEYS.MUSIC_SCAN_INTERRUPTED,
];
const SOURCE_RETRY_KEYS: string[] = [
  ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
  ...RESCAN_KEYS,
];

type TorrentControl = {
  id: number;
  kind: SourceKind;
  status: SourceStatus;
  errorKey: string | null;
  musicTorrentId: number;
  infoHash: string | null;
  downloadUrl: string | null;
  musicAlbumId: number;
  downloadPath: string | null;
};

type TorrentShare = {
  sourceIds: number[];
  last: boolean;
  liveHash: string | null;
  downloadPath: string;
};

type ConversionRow = {
  id: number;
  status: SourceStatus;
  relativePath: string | null;
  convertedAt: Date | null;
  convertStartedAt: Date | null;
  fileStartedAt: Date | null;
  filedAt: Date | null;
  cueTrackNumber: number | null;
  cueStartFrame: number | null;
  // Spec 162, T006
  discVideoDownloadId?: number | null;
  segmentStartMs?: number | null;
};

const CONVERSION_SELECT = {
  id: true,
  status: true,
  relativePath: true,
  convertedAt: true,
  convertStartedAt: true,
  fileStartedAt: true,
  filedAt: true,
  cueTrackNumber: true,
  cueStartFrame: true,
  discVideoDownloadId: true,
  segmentStartMs: true,
} as const;

export type SupersededRows = ConversionRow[];

const pendingConversion = (row: ConversionRow) =>
  row.status === 'READY' &&
  row.convertedAt === null &&
  row.relativePath !== null;

const pendingFiling = (row: ConversionRow) =>
  row.status === 'READY' && row.convertedAt !== null && row.filedAt === null;

export { ACTIVE_ROW_WHERE };

// Spec 131, REQ-5
export type ActiveMusicSource = {
  id: number;
  kind: string;
  musicAlbumId: number;
  downloadPath: string | null;
};

function notAvailable() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
}

function sourceNotFound(id: number) {
  return i18nError.notFound(ERROR_KEYS.SOURCE_NOT_FOUND, { id });
}

export type MusicSource = {
  id: number;
  musicAlbumId: number;
  downloadPath: string | null;
};

// Spec 162, T006
type Acquisition = {
  sourceId: number | null;
  created: number[];
  videos?: number[];
};

// Spec 131, REQ-10
export const TORRENT_FALLBACK_SETTING = 'music_torrent_fallback_enabled';

// Spec 126, REQ-2 REQ-6 REQ-7 REQ-11
@Injectable()
export class MusicAcquisitionService {
  private readonly logger = new Logger(MusicAcquisitionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly settings: SettingsService,
    private readonly queue: MusicQueueService,
    private readonly titleStatus: TitleStatusService,
    private readonly files: MusicFilesService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly libraryPaths: MusicLibraryPathsService,
    private readonly qbittorrent: QbittorrentClient,
    private readonly torrentCleanup: MusicTorrentCleanupService,
    private readonly hold: MusicYoutubeHoldService,
    private readonly filingHold: MusicFilingHoldService,
    private readonly moduleRef: ModuleRef,
    private readonly discVideos: MusicDiscVideoService,
  ) {}

  // Spec 157, REQ-3
  prioritizeEnrichment(albumId: number): void {
    try {
      this.moduleRef
        .get<EnrichmentPriority>(MUSIC_ENRICHMENT_PRIORITY, { strict: false })
        .prioritize(albumId);
    } catch (err) {
      this.logger.warn(
        `Could not prioritize enrichment of album ${albumId}: ${String(err)}`,
      );
    }
  }

  // Spec 126, REQ-2; Spec 131, REQ-10
  async acquireAlbum(
    albumId: number,
    userId: string,
    matchFirst = false,
  ): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    await this.assertOwnedAlbum(albumId, userId);
    await this.assertNoActiveTorrent(this.prisma, albumId);
    // Spec 144, REQ-12
    await this.assertNotRetagging(this.prisma, albumId);
    await this.assertNotCleaning(this.prisma, albumId);
    // Spec 172, REQ-9
    const busy = await this.busyDiscs(this.prisma, albumId);
    await this.adoptHeld(
      albumId,
      busy.size === 0 ? null : await this.trackIdsOutsideDiscs(albumId, busy),
    );
    const { sourceId } = await this.acquire(
      albumId,
      null,
      true,
      matchFirst && (await this.fallbackEnabled()),
    );
    return this.download(sourceId!, userId);
  }

  async acquireTrack(trackId: number, userId: string): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    const track = await this.ownedTrack(trackId, userId);
    await this.assertNoActiveTorrent(this.prisma, track.albumId);
    // Spec 144, REQ-12
    await this.assertNotRetagging(this.prisma, track.albumId);
    // Spec 172, REQ-10 REQ-16
    await this.assertNotCleaning(this.prisma, track.albumId, track.discNumber);
    await this.assertDiscFree(this.prisma, track.albumId, track.discNumber);
    await this.adoptHeld(track.albumId, [trackId]);
    const { sourceId } = await this.acquire(track.albumId, [trackId], true);
    return this.download(sourceId!, userId);
  }

  // Spec 161, REQ-11 REQ-17
  async acquireTracks(
    albumId: number,
    trackIds: number[],
    userId: string,
  ): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    await this.assertOwnedAlbum(albumId, userId);
    await this.assertNoActiveTorrent(this.prisma, albumId);
    await this.assertNotRetagging(this.prisma, albumId);
    // Spec 172, REQ-16
    if (await this.isCleaningTracks(this.prisma, albumId, trackIds)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
    }
    const { sourceId } = await this.acquire(albumId, trackIds, true);
    return this.download(sourceId!, userId);
  }

  // Spec 161, REQ-11
  async pinPlaylistVideo(
    trackId: number,
    videoId: string,
    videoDurationMs: number | null,
    kind: PlaylistVideoKind,
  ): Promise<boolean> {
    const found = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      select: { albumId: true },
    });
    if (!found) return false;
    return this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, found.albumId);
      const track = await tx.musicTrack.findUnique({
        where: { id: trackId },
        select: {
          durationMs: true,
          youtubeChosenByUser: true,
          filePath: true,
        },
      });
      if (!track || track.youtubeChosenByUser || track.filePath !== null)
        return false;
      if (!videoFits(videoDurationMs, track.durationMs, kind)) return false;
      const live = await tx.musicTrackDownload.count({
        where: { trackId, discardedAt: null, status: { not: 'ERROR' } },
      });
      if (live > 0) return false;
      await tx.musicTrack.update({
        where: { id: trackId },
        data: { youtubeVideoId: videoId, youtubeFromPlaylist: true },
      });
      return true;
    });
  }

  // Spec 126, REQ-2; Spec 131, REQ-10
  async acquireArtist(
    artistId: number,
    userId: string,
    matchFirst = false,
  ): Promise<Download[]> {
    await this.capabilities.assertMusicEnabled();
    const fallback = matchFirst && (await this.fallbackEnabled());
    const artist = await this.prisma.musicArtist.findFirst({
      where: { id: artistId, ...heldArtistWhere(userId) },
      select: { id: true },
    });
    if (!artist) throw notAvailable();

    const albums = await this.prisma.musicAlbum.findMany({
      where: { artistId, ...ownedAlbumWhere(userId) },
      select: { id: true },
      orderBy: [{ firstReleaseDate: 'asc' }, { id: 'asc' }],
    });
    const downloads: Download[] = [];
    for (const album of albums) {
      if (await this.hasActiveTorrent(this.prisma, album.id)) continue;
      // Spec 144, REQ-12
      if (await this.isRetagging(this.prisma, album.id)) continue;
      // Spec 146, REQ-7
      if (await this.isCleaning(this.prisma, album.id)) continue;
      await this.adoptHeld(album.id, null);
      const { sourceId, created } = await this.acquire(
        album.id,
        null,
        false,
        fallback,
      );
      if (sourceId !== null && created.length > 0) {
        downloads.push(await this.download(sourceId, userId));
      }
    }
    return downloads;
  }

  async candidates(
    trackId: number,
    userId: string,
  ): Promise<MusicTrackCandidate[]> {
    await this.capabilities.assertMusicEnabled();
    const track = await this.ownedTrack(trackId, userId);
    const rows = await this.prisma.musicTrackCandidate.findMany({
      where: { trackId },
      orderBy: [{ score: 'desc' }, { id: 'asc' }],
    });
    return rows.map((row) => ({
      videoId: row.videoId,
      title: row.title,
      channel: row.channel,
      durationMs: row.durationMs,
      kind: row.kind,
      score: row.score,
      passed: row.passed,
      thumbnailUrl: row.thumbnailUrl,
      watchUrl: youtubeWatchUrl(row.videoId),
      selected: row.videoId === track.youtubeVideoId,
    }));
  }

  // Spec 161, REQ-17
  async discardLiveRows(tx: Tx, trackIds: number[]): Promise<SupersededRows> {
    const live = await tx.musicTrackDownload.findMany({
      where: { trackId: { in: trackIds }, discardedAt: null },
      select: CONVERSION_SELECT,
    });
    if (live.length > 0) {
      await tx.musicTrackDownload.updateMany({
        where: { id: { in: live.map((row) => row.id) } },
        data: { discardedAt: new Date() },
      });
    }
    return live;
  }

  // Spec 161, REQ-17
  async stopSuperseded(rows: SupersededRows): Promise<void> {
    for (const old of rows) {
      await this.stopRow(old.id, old.status, old.discVideoDownloadId != null);
      await this.stopConversion(old);
      await this.stopFiling(old);
    }
    // Spec 162, REQ-11
    await this.settleDiscVideos(rows);
  }

  // Spec 126, REQ-6
  async setYoutube(
    trackId: number,
    youtube: string,
    userId: string,
    force = false,
  ): Promise<MusicTrack> {
    await this.capabilities.assertMusicEnabled();
    const track = await this.ownedTrack(trackId, userId);
    const videoId = parseYoutubeVideoId(youtube);
    if (videoId === null)
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_INVALID_YOUTUBE_LINK);

    const { superseded, rowId, cleanRun } = await this.prisma.$transaction(
      async (tx) => {
        await this.lockAlbum(tx, track.albumId);
        await this.assertNotRetagging(tx, track.albumId);
        // Spec 172, REQ-10 REQ-16
        await this.assertNotCleaning(tx, track.albumId, track.discNumber);
        await this.assertDiscFree(tx, track.albumId, track.discNumber);
        await this.assertNoActiveTorrent(tx, track.albumId);
        // Spec 170, REQ-9
        const held = await tx.musicTrack.findUnique({
          where: { id: trackId },
          select: { filePath: true },
        });
        const replacing = held?.filePath != null;
        if (replacing && !force) {
          throw i18nError.conflict(ERROR_KEYS.MUSIC_TRACK_REPLACE_REQUIRED);
        }
        const sourceId = await this.findOrCreateSource(tx, track.albumId);
        const live = await this.supersedeTrackRows(tx, trackId);
        await tx.musicTrack.update({
          where: { id: trackId },
          data: {
            youtubeVideoId: videoId,
            youtubeChosenByUser: true,
            youtubeFromPlaylist: false,
            // Spec 162, REQ-9
            youtubeSegmentStartMs: null,
            youtubeSegmentEndMs: null,
          },
        });
        const row = await tx.musicTrackDownload.create({
          data: { mediaSourceId: sourceId, trackId, status: 'QUEUED', videoId },
          select: { id: true },
        });
        // Spec 170, REQ-9
        const cleanRun = replacing
          ? await createTrackReplaceRun(tx, {
              albumId: track.albumId,
              trackId,
              userId,
              replaceSourceId: sourceId,
            })
          : null;
        return { superseded: live, rowId: row.id, cleanRun };
      },
    );

    await this.settleSupersededRows(superseded);
    await this.queue.enqueue(rowId);
    await enqueueTrackReplaceItems(this.convertQueue, cleanRun, this.logger);
    await this.titleStatus.recomputeMusicTrack(trackId);

    return toMusicTrack(
      await this.prisma.musicTrack.findUniqueOrThrow({
        where: { id: trackId },
        include: TRACK_ARTISTS_INCLUDE,
      }),
      await loadCreditDirectory(this.prisma),
    );
  }

  // Spec 126, REQ-13
  async releaseHold(): Promise<number> {
    const held = await this.prisma.musicTrackDownload.findMany({
      where: {
        status: 'PAUSED',
        discardedAt: null,
        errorKey: { in: HOLD_KEYS },
        ...YOUTUBE_ROW,
      },
      select: { id: true, trackId: true, mediaSourceId: true },
    });
    if (held.length === 0) return 0;
    // Spec 149, REQ-5 REQ-6
    await this.hold.reset();

    await this.prisma.$transaction(async (tx) => {
      await tx.musicTrackDownload.updateMany({
        where: {
          id: { in: held.map((row) => row.id) },
          status: 'PAUSED',
          errorKey: { in: HOLD_KEYS },
        },
        data: { status: 'QUEUED', errorKey: null },
      });
      await tx.mediaSource.updateMany({
        where: {
          id: { in: [...new Set(held.map((row) => row.mediaSourceId))] },
        },
        data: { errorKey: null },
      });
    });
    for (const row of held) {
      await this.queue.enqueue(row.id);
    }
    for (const trackId of new Set(held.map((row) => row.trackId))) {
      await this.titleStatus.recomputeMusicTrack(trackId);
    }
    return held.length;
  }

  // Spec 126, REQ-7
  async download(sourceId: number, userId: string): Promise<Download> {
    const [download] = await this.project([sourceId], userId);
    if (!download) throw sourceNotFound(sourceId);
    return download;
  }

  // Spec 126, REQ-7; Spec 131, REQ-11
  async downloadsForMusic(userId: string): Promise<Download[]> {
    const sources = await this.prisma.mediaSource.findMany({
      where: { musicAlbumId: { not: null } },
      select: { id: true },
      orderBy: { id: 'desc' },
    });
    return this.project(
      sources.map((source) => source.id),
      userId,
    );
  }

  // Spec 126, REQ-8; Spec 131, REQ-12
  async isMusicSource(sourceId: number): Promise<boolean> {
    const source = await this.prisma.mediaSource.findFirst({
      where: { id: sourceId, musicAlbumId: { not: null } },
      select: { id: true },
    });
    return source !== null;
  }

  // Spec 126, REQ-8
  async stop(sourceId: number, userId: string): Promise<Download> {
    const source = await this.ownedSource(sourceId, userId);
    const torrent = await this.torrentOf(source.id);
    const albums = torrent
      ? await this.stopTorrent(torrent)
      : await this.stopDownloads(source);
    // Spec 143, REQ-2 REQ-6 REQ-7
    await this.pauseConversions(source.id, source.musicAlbumId);
    await this.recomputeAlbums([...albums, source.musicAlbumId]);
    return this.download(source.id, userId);
  }

  private async stopDownloads(source: MusicSource): Promise<number[]> {
    const stopped = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      const rows = await tx.musicTrackDownload.findMany({
        where: {
          mediaSourceId: source.id,
          discardedAt: null,
          status: { in: STOPPABLE },
        },
        select: { id: true, status: true, discVideoDownloadId: true },
      });
      if (rows.length > 0) {
        await tx.musicTrackDownload.updateMany({
          where: {
            id: { in: rows.map((row) => row.id) },
            status: { in: STOPPABLE },
            discardedAt: null,
          },
          data: { status: 'PAUSED', progress: 0 },
        });
      }
      // Spec 162, REQ-10
      const videoIds = [
        ...new Set(rows.flatMap((row) => row.discVideoDownloadId ?? [])),
      ];
      const videos =
        videoIds.length === 0
          ? []
          : await tx.musicDiscVideoDownload.findMany({
              where: { id: { in: videoIds }, status: { in: STOPPABLE } },
              select: { id: true, status: true },
            });
      if (videos.length > 0) {
        await tx.musicDiscVideoDownload.updateMany({
          where: { id: { in: videos.map((video) => video.id) } },
          data: { status: 'PAUSED', progress: 0 },
        });
      }
      return { rows, videos };
    });
    for (const row of stopped.rows) {
      if (row.discVideoDownloadId == null)
        await this.stopRow(row.id, row.status);
    }
    for (const video of stopped.videos) await this.stopDiscVideo(video);
    return [];
  }

  private async recomputeAlbums(albumIds: number[]): Promise<void> {
    for (const albumId of new Set(albumIds))
      await this.titleStatus.recomputeMusicAlbum(albumId);
  }

  // Spec 126, REQ-8 REQ-11 REQ-13
  async start(sourceId: number, userId: string): Promise<Download> {
    const source = await this.ownedSource(sourceId, userId);
    const torrent = await this.torrentOf(source.id);
    if (torrent && torrent.status === 'ERROR')
      return this.retryTorrentSource(torrent, userId);
    const { musicEnabled } = await this.capabilities.read();
    if (!musicEnabled) return this.download(source.id, userId);
    const albums = torrent
      ? await this.startTorrent(torrent)
      : await this.resumeDownloads(source);
    // Spec 143, REQ-5 REQ-6 REQ-7
    await this.resumeConversions(source.id, source.musicAlbumId);
    await this.recomputeAlbums([...albums, source.musicAlbumId]);
    return this.download(source.id, userId);
  }

  private async resumeDownloads(source: MusicSource): Promise<number[]> {
    await this.releaseHold();
    const resumed = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      const paused = await tx.musicTrackDownload.findMany({
        where: {
          mediaSourceId: source.id,
          discardedAt: null,
          status: 'PAUSED',
          // Spec 143, REQ-5
          relativePath: null,
        },
        select: {
          id: true,
          matchOnly: true,
          videoId: true,
          discVideoDownloadId: true,
        },
        orderBy: { id: 'asc' },
      });
      // Spec 131, REQ-10
      const matchedOnly = paused.filter(
        (row) => row.matchOnly && row.videoId !== null,
      );
      const rows = paused.filter((row) => !matchedOnly.includes(row));
      if (matchedOnly.length > 0) {
        await tx.musicTrackDownload.updateMany({
          where: {
            id: { in: matchedOnly.map((row) => row.id) },
            status: 'PAUSED',
            discardedAt: null,
          },
          data: { status: 'DOWNLOADING', errorKey: null },
        });
      }
      if (rows.length > 0) {
        await tx.musicTrackDownload.updateMany({
          where: {
            id: { in: rows.map((row) => row.id) },
            status: 'PAUSED',
            discardedAt: null,
          },
          data: { status: 'QUEUED', errorKey: null, progress: 0 },
        });
      }
      // Spec 162, REQ-10
      const videoIds = [
        ...new Set(rows.flatMap((row) => row.discVideoDownloadId ?? [])),
      ];
      const videos =
        videoIds.length === 0
          ? []
          : await tx.musicDiscVideoDownload.findMany({
              where: { id: { in: videoIds }, status: 'PAUSED' },
              select: { id: true },
            });
      if (videos.length > 0) {
        await tx.musicDiscVideoDownload.updateMany({
          where: {
            id: { in: videos.map((video) => video.id) },
            status: 'PAUSED',
          },
          data: { status: 'QUEUED', errorKey: null, progress: 0 },
        });
      }
      await tx.mediaSource.updateMany({
        where: { id: source.id },
        data: { errorKey: null },
      });
      return { rows, videos };
    });
    for (const row of resumed.rows) {
      if (row.discVideoDownloadId == null) await this.queue.enqueue(row.id);
    }
    for (const video of resumed.videos)
      await this.queue.enqueueDiscVideo(video.id);
    return [];
  }

  // Spec 126, REQ-8 REQ-11
  async delete(sourceId: number, userId: string): Promise<boolean> {
    const source = await this.ownedSource(sourceId, userId);
    await this.unwind([source]);
    return true;
  }

  // Spec 126, REQ-10; Spec 131, REQ-13
  async unwindForAlbums(albumIds: number[]): Promise<void> {
    if (albumIds.length === 0) return;
    const sources = await this.prisma.mediaSource.findMany({
      where: { musicAlbumId: { in: albumIds } },
      select: { id: true, musicAlbumId: true, downloadPath: true },
    });
    await this.unwind(sources as MusicSource[]);
    await this.withdrawRetags(albumIds);
    await this.withdrawAlbumGains(albumIds);
  }

  // Spec 178, REQ-10
  private async withdrawAlbumGains(albumIds: number[]): Promise<void> {
    const runs = await this.prisma.musicAlbumGain.findMany({
      where: {
        albumId: { in: albumIds },
        status: { in: ['QUEUED', 'RUNNING'] },
      },
      select: { id: true, albumId: true },
    });
    for (const run of runs) {
      try {
        if (!(await this.convertQueue.withdrawAlbumGain(run.id))) continue;
      } catch (err) {
        this.logger.warn(
          `music album gain ${run.id} not withdrawn: ${err instanceof Error ? err.message : String(err)}`,
        );
        continue;
      }
      // Spec 178, REQ-6
      await this.prisma.$transaction([
        this.prisma.musicAlbumGain.deleteMany({ where: { id: run.id } }),
        this.prisma.musicAlbum.updateMany({
          where: { id: run.albumId },
          data: { gainOwedAt: new Date() },
        }),
      ]);
    }
  }

  // Spec 144, REQ-13
  private async withdrawRetags(albumIds: number[]): Promise<void> {
    const runs = await this.prisma.musicAlbumRetag.findMany({
      where: {
        albumId: { in: albumIds },
        status: { in: ['QUEUED', 'RUNNING'] },
      },
      select: { id: true, renameFromFolder: true, renameOutcome: true },
    });
    if (runs.length === 0) return;
    // Spec 144, REQ-19
    for (const run of runs) {
      if (run.renameFromFolder === null || run.renameOutcome !== null) continue;
      try {
        await this.convertQueue.withdrawAlbumRename(run.id);
      } catch (err) {
        this.logger.warn(
          `music album rename ${run.id} not withdrawn: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    const items = await this.prisma.musicAlbumRetagItem.findMany({
      where: { retagId: { in: runs.map((run) => run.id) }, outcome: null },
      select: { id: true },
    });
    for (const item of items) {
      try {
        await this.convertQueue.withdrawRetag(item.id);
      } catch (err) {
        this.logger.warn(
          `music retag item ${item.id} not withdrawn: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  // Spec 126, REQ-4 REQ-8; Spec 127, REQ-10 REQ-13; Spec 128, REQ-13 AC-9
  async retry(id: number, userId: string): Promise<Download> {
    const { source } = await this.ownedRow(id, userId);
    if (await this.retryFiling(id, source))
      return this.download(source.id, userId);
    if (await this.retryConversion(id, source))
      return this.download(source.id, userId);
    // Spec 170, REQ-13
    const owner = await this.prisma.mediaSource.findUnique({
      where: { id: source.id },
      select: { musicTrackId: true },
    });
    if (owner?.musicTrackId != null) return this.download(source.id, userId);
    // Spec 162, REQ-10
    if (await this.retryDiscVideoRow(id, source))
      return this.download(source.id, userId);
    // Spec 131, REQ-12
    const torrent = await this.torrentOf(source.id);
    if (torrent) return this.retryTorrentRow(id, torrent, userId);
    await this.capabilities.assertMusicEnabled();

    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      await this.assertNotRetagging(tx, source.musicAlbumId);
      await this.assertNotCleaning(tx, source.musicAlbumId);
      const row = await tx.musicTrackDownload.findUnique({ where: { id } });
      if (!row || row.discardedAt !== null) throw sourceNotFound(id);
      if (row.status !== 'ERROR' || !row.retryable) return null;

      const track = await tx.musicTrack.findUniqueOrThrow({
        where: { id: row.trackId },
        select: { id: true, youtubeChosenByUser: true, youtubeVideoId: true },
      });
      await tx.musicTrackDownload.updateMany({
        where: { id, discardedAt: null },
        data: { discardedAt: new Date() },
      });
      if (!track.youtubeChosenByUser) {
        // Spec 161, REQ-11
        await tx.musicTrack.update({
          where: { id: track.id },
          data: { youtubeVideoId: null, youtubeFromPlaylist: false },
        });
      }
      const fresh = await tx.musicTrackDownload.create({
        data: {
          mediaSourceId: source.id,
          trackId: track.id,
          status: 'QUEUED',
          videoId: track.youtubeChosenByUser ? track.youtubeVideoId : null,
        },
        select: { id: true, trackId: true },
      });
      return fresh;
    });

    if (created !== null) {
      await this.releaseHold();
      await this.queue.enqueue(created.id);
      await this.titleStatus.recomputeMusicTrack(created.trackId);
    }
    return this.download(source.id, userId);
  }

  // Spec 126, REQ-6 REQ-8 NFR-6
  async discard(id: number, userId: string): Promise<Download> {
    const { source } = await this.ownedRow(id, userId);

    const discarded = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      const row = await tx.musicTrackDownload.findUnique({
        where: { id },
        select: { ...CONVERSION_SELECT, trackId: true, discardedAt: true },
      });
      if (!row || row.discardedAt !== null) throw sourceNotFound(id);
      await tx.musicTrackDownload.updateMany({
        where: { id, discardedAt: null },
        data: { discardedAt: new Date() },
      });
      return row;
    });

    // Spec 131, REQ-12
    if (!(await this.torrentOf(source.id)))
      await this.stopRow(
        discarded.id,
        discarded.status,
        discarded.discVideoDownloadId != null,
      );
    await this.stopConversion(discarded);
    await this.stopFiling(discarded);
    await this.deleteTrackFiles(discarded.trackId);
    // Spec 162, REQ-11
    await this.settleDiscVideos([discarded]);
    await this.titleStatus.recomputeMusicTrack(discarded.trackId);
    // Spec 131, REQ-8 NFR-2
    await this.torrentCleanup.finishIfDone(source.id);
    return this.download(source.id, userId);
  }

  // Spec 144, REQ-12
  async assertNotRetagging(
    client: Tx | PrismaService,
    albumId: number,
  ): Promise<void> {
    if (await this.isRetagging(client, albumId)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_RETAG_RUNNING);
    }
  }

  // Spec 144, REQ-12; Spec 153, REQ-9
  async isRetagging(
    client: Tx | PrismaService,
    albumId: number,
  ): Promise<boolean> {
    const open = await client.musicAlbumRetag.count({
      where: { albumId, status: { in: ['QUEUED', 'RUNNING'] } },
    });
    if (open > 0) return true;
    // Spec 178, REQ-10
    const gains = await client.musicAlbumGain.count({
      where: { albumId, status: { in: ['QUEUED', 'RUNNING'] } },
    });
    return gains > 0;
  }

  // Spec 146, REQ-7
  async assertNotCleaning(
    client: Tx | PrismaService,
    albumId: number,
    // Spec 172, REQ-16
    discNumber?: number,
  ): Promise<void> {
    if (await this.isCleaning(client, albumId, discNumber)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
    }
  }

  // Spec 146, REQ-7; Spec 147, REQ-8
  isCleaning(
    client: Tx | PrismaService,
    albumId: number,
    // Spec 172, REQ-16
    discNumber?: number,
  ): Promise<boolean> {
    return hasOpenClean(client, albumId, discNumber);
  }

  // Spec 126, REQ-9; Spec 131, REQ-13
  async lockEdition(tx: Tx, albumId: number): Promise<void> {
    await this.lockAlbum(tx, albumId);
    await this.assertNotRetagging(tx, albumId);
    await this.assertNotCleaning(tx, albumId);
    if (await this.hasSource(tx, albumId)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_EDITION_LOCKED);
    }
  }

  // Spec 131, REQ-5
  async activeSource(
    client: Tx | PrismaService,
    albumId: number,
    // Spec 170, REQ-10
    albumSourcesOnly = false,
  ): Promise<ActiveMusicSource | null> {
    const row = await client.musicTrackDownload.findFirst({
      where: {
        ...ACTIVE_ROW_WHERE,
        mediaSource: {
          musicAlbumId: albumId,
          // Spec 172, REQ-9
          musicDiscNumber: null,
          ...(albumSourcesOnly ? { musicTrackId: null } : {}),
        },
      },
      select: { mediaSourceId: true },
      orderBy: { id: 'asc' },
    });
    if (!row) return null;
    const source = await client.mediaSource.findUnique({
      where: { id: row.mediaSourceId },
      select: {
        id: true,
        kind: true,
        musicAlbumId: true,
        downloadPath: true,
      },
    });
    if (!source || source.musicAlbumId === null) return null;
    return source as ActiveMusicSource;
  }

  // Spec 131, REQ-5
  private async hasActiveTorrent(
    client: Tx | PrismaService,
    albumId: number,
  ): Promise<boolean> {
    const active = await this.activeSource(client, albumId, true);
    return active !== null && active.kind !== MUSIC_SOURCE_KIND;
  }

  // Spec 131, REQ-5
  async assertNoActiveTorrent(
    client: Tx | PrismaService,
    albumId: number,
  ): Promise<void> {
    if (await this.hasActiveTorrent(client, albumId)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE);
    }
  }

  // Spec 170, REQ-9
  async supersedeTrackRows(tx: Tx, trackId: number): Promise<ConversionRow[]> {
    const live = await tx.musicTrackDownload.findMany({
      where: { trackId, discardedAt: null },
      select: CONVERSION_SELECT,
    });
    if (live.length > 0) {
      await tx.musicTrackDownload.updateMany({
        where: { id: { in: live.map((row) => row.id) } },
        data: { discardedAt: new Date() },
      });
    }
    return live;
  }

  // Spec 170, REQ-9
  async settleSupersededRows(live: ConversionRow[]): Promise<void> {
    for (const old of live) {
      await this.stopRow(old.id, old.status, old.discVideoDownloadId != null);
      await this.stopConversion(old);
      await this.stopFiling(old);
    }
    await this.settleDiscVideos(live);
  }

  // Spec 170, REQ-11
  async assertNoOpenAlbumUpload(
    client: Tx | PrismaService,
    albumId: number,
  ): Promise<void> {
    const open = await client.mediaSource.findFirst({
      where: {
        musicAlbumId: albumId,
        musicTrackId: null,
        // Spec 172, REQ-10
        musicDiscNumber: null,
        kind: 'LOCAL_FOLDER',
        status: 'PENDING',
      },
      select: { id: true },
    });
    if (open) throw i18nError.conflict(ERROR_KEYS.MUSIC_ALBUM_UPLOAD_OPEN);
  }

  // Spec 172, REQ-10 REQ-16
  async isCleaningTracks(
    client: Tx | PrismaService,
    albumId: number,
    trackIds: number[] | null,
  ): Promise<boolean> {
    if (trackIds === null) return this.isCleaning(client, albumId);
    const tracks = await client.musicTrack.findMany({
      where: { albumId, id: { in: trackIds } },
      select: { discNumber: true },
    });
    for (const disc of new Set(tracks.map((track) => track.discNumber))) {
      if (await this.isCleaning(client, albumId, disc)) return true;
    }
    return false;
  }

  // Spec 172, REQ-9 REQ-10
  async busyDiscs(
    client: Tx | PrismaService,
    albumId: number,
  ): Promise<Set<number>> {
    const discSources = await client.mediaSource.findMany({
      where: { musicAlbumId: albumId, musicDiscNumber: { not: null } },
      select: { id: true, musicDiscNumber: true, kind: true, status: true },
    });
    const activeRows = await client.musicTrackDownload.findMany({
      where: {
        ...ACTIVE_ROW_WHERE,
        mediaSourceId: { in: discSources.map((source) => source.id) },
      },
      select: { mediaSourceId: true },
    });
    const working = new Set(activeRows.map((row) => row.mediaSourceId));
    const discs = new Set<number>();
    for (const source of discSources) {
      const open =
        source.kind === 'LOCAL_FOLDER' && source.status === 'PENDING';
      if (open || working.has(source.id)) discs.add(source.musicDiscNumber!);
    }
    return discs;
  }

  // Spec 172, REQ-9
  private async trackIdsOutsideDiscs(
    albumId: number,
    discs: Set<number>,
  ): Promise<number[]> {
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId, discNumber: { notIn: [...discs] } },
      select: { id: true },
    });
    return tracks.map((track) => track.id);
  }

  // Spec 172, REQ-10
  async assertDiscFree(
    client: Tx | PrismaService,
    albumId: number,
    discNumber: number,
  ): Promise<void> {
    const session = await client.mediaSource.findFirst({
      where: {
        musicAlbumId: albumId,
        musicDiscNumber: discNumber,
        kind: 'LOCAL_FOLDER',
        status: 'PENDING',
      },
      select: { id: true },
    });
    const working = session
      ? null
      : await client.musicTrackDownload.findFirst({
          where: {
            ...ACTIVE_ROW_WHERE,
            mediaSource: { musicAlbumId: albumId, musicDiscNumber: discNumber },
          },
          select: { id: true },
        });
    if (session || working) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_DISC_UPLOAD_OPEN, {
        disc: discNumber,
      });
    }
  }

  private async hasSource(
    client: Tx | PrismaService,
    albumId: number,
  ): Promise<boolean> {
    const source = await client.mediaSource.findFirst({
      where: { musicAlbumId: albumId },
      select: { id: true },
    });
    return source !== null;
  }

  // Spec 126, REQ-8 REQ-10 NFR-6; Spec 127, REQ-11 AC-7; Spec 128, REQ-14 AC-14; Spec 131, REQ-5
  async unwind(sources: MusicSource[]): Promise<void> {
    if (sources.length === 0) return;
    // Spec 131, REQ-12 REQ-13
    const torrents = await this.prisma.mediaSource.findMany({
      where: {
        id: { in: sources.map((source) => source.id) },
        kind: { in: MUSIC_TORRENT_KINDS },
      },
      select: {
        id: true,
        musicTorrentId: true,
        musicTorrent: {
          select: { infoHash: true, retiredAt: true, downloadPath: true },
        },
      },
    });
    const torrentIds = new Set(torrents.map((source) => source.id));
    // Spec 132, REQ-3 REQ-9
    const shares = await this.torrentShares(
      torrents,
      new Set(sources.map((source) => source.id)),
    );
    const onSharedFolder = new Set(
      torrents.flatMap((source) =>
        source.musicTorrentId !== null ? [source.id] : [],
      ),
    );
    const keptTorrentSources = new Set(
      [...shares.values()].flatMap((share) =>
        share.last ? [] : share.sourceIds,
      ),
    );
    const hashes = [
      ...new Set(
        [...shares.values()].flatMap((share) =>
          share.last && share.liveHash !== null ? [share.liveHash] : [],
        ),
      ),
    ];
    if (hashes.length > 0) {
      try {
        await this.qbittorrent.remove(
          hashes.length === 1 ? hashes[0] : hashes,
          true,
        );
      } catch (err) {
        throw torrentClientFailure(err);
      }
    }
    for (const id of torrentIds) {
      await this.convertQueue.withdrawScan(id);
    }

    const rows = await this.prisma.musicTrackDownload.findMany({
      where: {
        mediaSourceId: { in: sources.map((source) => source.id) },
        OR: [
          { status: { in: UNFINISHED } },
          { status: 'READY', convertedAt: null },
          { status: 'READY', convertedAt: { not: null }, filedAt: null },
        ],
      },
      select: { ...CONVERSION_SELECT, mediaSourceId: true },
    });
    const scratch: ConversionRow[] = [];
    // Spec 162, REQ-10
    const discVideoIds = new Set<number>();
    for (const row of rows) {
      if (pendingFiling(row)) await this.cancelFiling(row);
      else if (row.status === 'READY') {
        await this.cancelConversion(row);
        // Spec 132, REQ-9
        if (keptTorrentSources.has(row.mediaSourceId) && pendingConversion(row))
          scratch.push(row);
      } else if (torrentIds.has(row.mediaSourceId)) continue;
      else if (row.discVideoDownloadId != null)
        discVideoIds.add(row.discVideoDownloadId);
      else if (row.status === 'DOWNLOADING')
        await this.queue.publishCancel(row.id);
      else await this.queue.withdraw(row.id);
    }

    if (discVideoIds.size > 0) {
      const videos = await this.prisma.musicDiscVideoDownload.findMany({
        where: { id: { in: [...discVideoIds] }, status: { in: STOPPABLE } },
        select: { id: true, status: true },
      });
      for (const video of videos) await this.stopDiscVideo(video);
    }

    for (const row of scratch)
      await this.files.deleteConvertScratch(
        row.relativePath!,
        segmentNumber(row),
      );
    // Spec 132, REQ-9 REQ-10
    for (const share of shares.values()) {
      if (share.last) await this.deleteSourceFolder(share.downloadPath);
    }
    for (const source of sources) {
      if (!onSharedFolder.has(source.id) && source.downloadPath)
        await this.deleteSourceFolder(source.downloadPath);
      await this.prisma.mediaSource.delete({ where: { id: source.id } });
      await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId);
    }
    for (const [torrentId, share] of shares) {
      await this.settleShare(torrentId, share);
    }
  }

  // Spec 132, REQ-9
  private async torrentShares(
    torrents: {
      id: number;
      musicTorrentId: number | null;
      musicTorrent: {
        infoHash: string | null;
        retiredAt: Date | null;
        downloadPath: string;
      } | null;
    }[],
    unwinding: Set<number>,
  ): Promise<Map<number, TorrentShare>> {
    const shares = new Map<number, TorrentShare>();
    for (const source of torrents) {
      const torrent = source.musicTorrent;
      if (source.musicTorrentId === null || torrent === null) continue;
      const share = shares.get(source.musicTorrentId);
      if (share) {
        share.sourceIds.push(source.id);
        continue;
      }
      const sharing = await this.prisma.mediaSource.findMany({
        where: { musicTorrentId: source.musicTorrentId },
        select: { id: true },
      });
      shares.set(source.musicTorrentId, {
        sourceIds: [source.id],
        last: sharing.every((other) => unwinding.has(other.id)),
        liveHash: torrent.retiredAt === null ? torrent.infoHash : null,
        downloadPath: torrent.downloadPath,
      });
    }
    return shares;
  }

  // Spec 132, REQ-9 REQ-10
  private async settleShare(
    torrentId: number,
    share: TorrentShare,
  ): Promise<void> {
    const remaining = await this.prisma.mediaSource.findFirst({
      where: { musicTorrentId: torrentId },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    if (remaining) {
      if (!share.last) await this.torrentCleanup.finishIfDone(remaining.id);
      return;
    }
    const { count } = await this.prisma.musicTorrent.deleteMany({
      where: { id: torrentId },
    });
    if (count === 0 || share.last) return;
    if (share.liveHash !== null) {
      try {
        await this.qbittorrent.remove(share.liveHash, true);
      } catch (err) {
        this.logger.error(
          `music torrent ${torrentId}: left in the client after its last album was deleted: ${describeTorrentClientFailure(err)}`,
        );
      }
    }
    await this.deleteSourceFolder(share.downloadPath);
  }

  private async deleteSourceFolder(downloadPath: string): Promise<void> {
    if (!(await this.files.deleteFolder(downloadPath)))
      this.logger.error(`music folder ${downloadPath} left on disk`);
  }

  // Spec 131, REQ-12
  private async torrentOf(sourceId: number): Promise<TorrentControl | null> {
    const source = await this.prisma.mediaSource.findFirst({
      where: {
        id: sourceId,
        musicAlbumId: { not: null },
        kind: { in: MUSIC_TORRENT_KINDS },
        musicTorrentId: { not: null },
      },
      select: {
        id: true,
        kind: true,
        status: true,
        errorKey: true,
        musicAlbumId: true,
        downloadPath: true,
        musicTorrentId: true,
        musicTorrent: {
          select: {
            infoHash: true,
            downloadUrl: true,
            downloadPath: true,
            retiredAt: true,
          },
        },
      },
    });
    // Spec 132, REQ-3
    const torrent = source?.musicTorrent;
    if (!source || !torrent) return null;
    return {
      id: source.id,
      kind: source.kind,
      status: source.status,
      errorKey: source.errorKey,
      musicTorrentId: source.musicTorrentId!,
      infoHash: torrent.retiredAt === null ? torrent.infoHash : null,
      downloadUrl: torrent.downloadUrl,
      musicAlbumId: source.musicAlbumId!,
      downloadPath: torrent.downloadPath,
    };
  }

  // Spec 131, REQ-12; Spec 132, REQ-9
  private async stopTorrent(torrent: TorrentControl): Promise<number[]> {
    const sharing = await this.sharingSources(this.prisma, torrent);
    const stoppable = sharing.filter((source) =>
      TORRENT_STOPPABLE.includes(source.status),
    );
    if (stoppable.length === 0) return [];
    const infoHash = torrent.infoHash;
    const running = stoppable.some((source) =>
      TORRENT_RUNNING.includes(source.status),
    );
    if (infoHash !== null && running) {
      try {
        await this.qbittorrent.stop(infoHash);
      } catch (err) {
        throw torrentClientFailure(err);
      }
    }
    const albums = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbums(tx, sharing);
      const current = (await this.sharingSources(tx, torrent)).filter(
        (source) => TORRENT_STOPPABLE.includes(source.status),
      );
      await tx.mediaSource.updateMany({
        where: {
          id: { in: current.map((source) => source.id) },
          status: { in: TORRENT_RUNNING },
        },
        data: { status: 'PAUSED' },
      });
      await tx.musicTrackDownload.updateMany({
        where: {
          mediaSourceId: { in: current.map((source) => source.id) },
          discardedAt: null,
          status: { in: STOPPABLE },
        },
        data: { status: 'PAUSED' },
      });
      return current.map((source) => source.musicAlbumId);
    });
    return albums;
  }

  // Spec 131, REQ-12; Spec 132, REQ-9
  private async startTorrent(torrent: TorrentControl): Promise<number[]> {
    const sharing = await this.sharingSources(this.prisma, torrent);
    const held = sharing.filter((source) =>
      TORRENT_HELD.includes(source.status),
    );
    if (held.length === 0) return [];
    const infoHash = torrent.infoHash;
    if (
      infoHash !== null &&
      held.some((source) => source.status === 'PAUSED')
    ) {
      try {
        await this.qbittorrent.start(infoHash);
      } catch (err) {
        throw torrentClientFailure(err);
      }
    }
    const albums = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbums(tx, sharing);
      const current = (await this.sharingSources(tx, torrent)).filter(
        (source) => TORRENT_HELD.includes(source.status),
      );
      await tx.mediaSource.updateMany({
        where: {
          id: { in: current.map((source) => source.id) },
          status: 'PAUSED',
        },
        data: { status: 'QUEUED' },
      });
      await tx.musicTrackDownload.updateMany({
        where: {
          mediaSourceId: { in: current.map((source) => source.id) },
          discardedAt: null,
          status: 'PAUSED',
          // Spec 143, REQ-5 REQ-7
          relativePath: null,
        },
        data: { status: 'QUEUED' },
      });
      return current.map((source) => source.musicAlbumId);
    });
    return albums;
  }

  // Spec 132, REQ-3 REQ-9
  private async sharingSources(
    client: Tx | PrismaService,
    torrent: TorrentControl,
  ): Promise<{ id: number; status: SourceStatus; musicAlbumId: number }[]> {
    const rows = await client.mediaSource.findMany({
      where: {
        musicTorrentId: torrent.musicTorrentId,
        musicAlbumId: { not: null },
      },
      select: { id: true, status: true, musicAlbumId: true },
      orderBy: { id: 'asc' },
    });
    return rows as { id: number; status: SourceStatus; musicAlbumId: number }[];
  }

  // Spec 132, REQ-9
  private async lockAlbums(
    tx: Tx,
    sources: { musicAlbumId: number }[],
  ): Promise<void> {
    const ids = [...new Set(sources.map((source) => source.musicAlbumId))];
    for (const albumId of ids.sort((a, b) => a - b))
      await this.lockAlbum(tx, albumId);
  }

  // Spec 131, REQ-12
  private async retryTorrentRow(
    id: number,
    torrent: TorrentControl,
    userId: string,
  ): Promise<Download> {
    const row = await this.prisma.musicTrackDownload.findUnique({
      where: { id },
      select: { status: true, retryable: true, errorKey: true },
    });
    const sourceFailure =
      row !== null &&
      row.status === 'ERROR' &&
      row.retryable &&
      row.errorKey !== null &&
      SOURCE_RETRY_KEYS.includes(row.errorKey);
    if (sourceFailure && torrent.status === 'ERROR')
      return this.retryTorrentSource(torrent, userId);
    return this.download(torrent.id, userId);
  }

  // Spec 131, REQ-12 REQ-14; Spec 065, REQ-1
  private async retryTorrentSource(
    torrent: TorrentControl,
    userId: string,
  ): Promise<Download> {
    if (torrent.errorKey === ERROR_KEYS.MUSIC_TORRENT_NO_METADATA) {
      await this.capabilities.assertMusicEnabled();
      await this.readdTorrent(torrent);
    } else if (
      torrent.errorKey !== null &&
      RESCAN_KEYS.includes(torrent.errorKey)
    ) {
      await this.rescanTorrent(torrent);
    }
    return this.download(torrent.id, userId);
  }

  // Spec 131, REQ-6 REQ-12 AC-11
  private async readdTorrent(torrent: TorrentControl): Promise<void> {
    if (torrent.downloadUrl === null || torrent.downloadPath === null) {
      this.logger.warn(
        `music torrent source ${torrent.id}: nothing stored to re-add`,
      );
      return;
    }
    const config = await this.settings.getMap();
    const folder = relative(config.path_downloads ?? '.', torrent.downloadPath);
    const url = torrent.downloadUrl;
    // Spec 144, REQ-12
    await this.assertNotRetagging(this.prisma, torrent.musicAlbumId);
    await this.assertNotCleaning(this.prisma, torrent.musicAlbumId);
    try {
      await this.qbittorrent.add(
        [url],
        [`music-album-${torrent.musicAlbumId}`],
        'music',
        {
          folder,
          stopCondition: 'MetadataReceived',
        },
      );
    } catch (err) {
      throw torrentClientFailure(err);
    }

    await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, torrent.musicAlbumId);
      const { count } = await tx.mediaSource.updateMany({
        where: {
          id: torrent.id,
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
        },
        data: { status: 'PENDING', errorKey: null },
      });
      if (count === 0) return;
      // Spec 132, REQ-5
      await tx.musicTorrent.updateMany({
        where: { id: torrent.musicTorrentId },
        data: { awaitingFileSelection: false, createdAt: new Date() },
      });
      await tx.musicTrackDownload.updateMany({
        where: {
          mediaSourceId: torrent.id,
          discardedAt: null,
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
        },
        data: {
          status: 'QUEUED',
          errorKey: null,
          retryable: false,
          progress: 0,
        },
      });
    });
    await this.titleStatus.recomputeMusicAlbum(torrent.musicAlbumId);
  }

  // Spec 131, REQ-12 NFR-3 AC-10
  private async rescanTorrent(torrent: TorrentControl): Promise<void> {
    const key = torrent.errorKey!;
    const claimed = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, torrent.musicAlbumId);
      await this.assertNotRetagging(tx, torrent.musicAlbumId);
      await this.assertNotCleaning(tx, torrent.musicAlbumId);
      const { count } = await tx.mediaSource.updateMany({
        where: { id: torrent.id, status: 'ERROR', errorKey: key },
        data: {
          status: 'READY',
          errorKey: null,
          scanStartedAt: null,
          scanOrphanCount: 0,
        },
      });
      if (count === 0) return false;
      await tx.musicTrackDownload.updateMany({
        where: {
          mediaSourceId: torrent.id,
          discardedAt: null,
          status: 'ERROR',
          errorKey: key,
        },
        data: {
          status: 'DOWNLOADING',
          errorKey: null,
          retryable: false,
          progress: 1,
        },
      });
      return true;
    });
    if (!claimed) return;

    try {
      await this.convertQueue.withdrawScan(torrent.id);
    } catch (err) {
      this.logger.warn(
        `music torrent source ${torrent.id}: previous scan not withdrawn: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!(await this.convertQueue.enqueueScan(torrent.id))) {
      this.logger.warn(
        `music torrent source ${torrent.id}: scan not enqueued, the next api boot retries it`,
      );
    }
    await this.titleStatus.recomputeMusicAlbum(torrent.musicAlbumId);
  }

  // Spec 126, REQ-6 REQ-8 NFR-6
  private async deleteTrackFiles(trackId: number): Promise<void> {
    const rows = await this.prisma.musicTrackDownload.findMany({
      where: {
        trackId,
        discardedAt: { not: null },
        relativePath: { not: null },
      },
      select: {
        id: true,
        relativePath: true,
        cueStartFrame: true,
        discVideoDownloadId: true,
      },
    });
    const cleared: number[] = [];
    for (const row of rows) {
      try {
        // Spec 141, NFR-2; Spec 162, NFR-2
        if (
          row.cueStartFrame != null ||
          row.discVideoDownloadId != null ||
          (await this.files.deleteFile(row.relativePath!))
        )
          cleared.push(row.id);
      } catch (err) {
        this.logger.error(
          `could not delete music file of download ${row.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (cleared.length > 0) {
      await this.prisma.musicTrackDownload.updateMany({
        where: { id: { in: cleared } },
        data: {
          relativePath: null,
          audioContainer: null,
          audioCodec: null,
          audioBitrateKbps: null,
          durationMs: null,
          cueTrackNumber: null,
          cueStartFrame: null,
          cueEndFrame: null,
          segmentStartMs: null,
          segmentEndMs: null,
        },
      });
    }
  }

  private async project(
    sourceIds: number[],
    userId: string,
  ): Promise<Download[]> {
    if (sourceIds.length === 0) return [];
    const sources = await this.prisma.mediaSource.findMany({
      where: { id: { in: sourceIds }, musicAlbumId: { not: null } },
      select: {
        id: true,
        kind: true,
        errorKey: true,
        musicAlbumId: true,
        status: true,
        releaseTitle: true,
        unmatchedFiles: true,
        unmatchedFileFacts: true,
        retiredAt: true,
        musicTorrentId: true,
        musicDiscNumber: true,
        musicTorrent: {
          select: {
            infoHash: true,
            awaitingFileSelection: true,
            retiredAt: true,
          },
        },
      },
    });
    // Spec 132, REQ-3
    const torrentFields = new Map(
      sources.map((source) => [
        source.id,
        musicTorrentFields(source.musicTorrent),
      ]),
    );
    const albumIds = [
      ...new Set(sources.map((source) => source.musicAlbumId!)),
    ];
    const [albums, tracks, rows, owners, settings] = await Promise.all([
      this.prisma.musicAlbum.findMany({
        where: { id: { in: albumIds } },
        select: {
          id: true,
          title: true,
          titleOverride: true,
          status: true,
          artistId: true,
          source: true,
          editionSource: true,
          enrichmentCheckedAt: true,
          filingHoldSince: true,
        },
      }),
      this.prisma.musicTrack.findMany({
        where: { albumId: { in: albumIds } },
        select: {
          id: true,
          albumId: true,
          discNumber: true,
          position: true,
          title: true,
          titleOverride: true,
          durationMs: true,
        },
      }),
      this.prisma.musicTrackDownload.findMany({
        where: { mediaSourceId: { in: sources.map((source) => source.id) } },
        select: {
          id: true,
          mediaSourceId: true,
          trackId: true,
          status: true,
          progress: true,
          errorKey: true,
          retryable: true,
          discardedAt: true,
          convertedAt: true,
          filedAt: true,
          filingHeldAt: true,
          matchedByHand: true,
        },
      }),
      this.prisma.userMusicAlbum.findMany({
        where: { userId, albumId: { in: albumIds } },
        select: { albumId: true },
      }),
      this.settings.getMap(),
    ]);
    const live = await this.liveTorrents(
      [...torrentFields.values()].some((fields) => fields.infoHash !== null),
    );
    const sharing = await this.sharingByTorrent(sources);
    const artists = await this.prisma.musicArtist.findMany({
      where: {
        id: { in: [...new Set(albums.map((album) => album.artistId))] },
      },
      select: { id: true, name: true, nameOverride: true },
    });

    // Spec 144, REQ-17
    const albumById = new Map(
      albums.map((album) => [
        album.id,
        { ...album, title: effectiveAlbumTitle(album) },
      ]),
    );
    const artistName = new Map(
      // Spec 169, REQ-6
      artists.map((artist) => [artist.id, effectiveArtistName(artist)]),
    );
    const owned = new Set(owners.map((owner) => owner.albumId));
    const order = new Map(sourceIds.map((id, index) => [id, index]));

    return sources
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      .flatMap((source) => {
        const album = albumById.get(source.musicAlbumId!);
        if (!album) return [];
        const fields = torrentFields.get(source.id)!;
        return [
          toMusicDownload({
            source: { ...source, ...fields },
            sharing:
              source.musicTorrentId === null
                ? undefined
                : sharing.get(source.musicTorrentId)?.sources,
            live: fields.infoHash
              ? live.get(fields.infoHash.toLowerCase())
              : undefined,
            album,
            artistName: artistName.get(album.artistId) ?? '',
            tracks: tracks
              .filter((track) => track.albumId === album.id)
              // Spec 169, REQ-6
              .map((track) => ({
                ...track,
                title: effectiveTrackTitle(track),
              })),
            rows: rows.filter((row) => row.mediaSourceId === source.id),
            owned: owned.has(album.id),
            compressionEnabled: settings['compression_enabled'] !== 'false',
            shared:
              source.musicTorrentId === null
                ? undefined
                : sharedTorrentFacts(
                    source.id,
                    sharing.get(source.musicTorrentId)?.sources ?? [],
                    sharing.get(source.musicTorrentId)?.choices ?? [],
                  ),
          }),
        ];
      });
  }

  // Spec 132, REQ-8
  private async sharingByTorrent(
    sources: readonly { musicTorrentId: number | null }[],
  ): Promise<
    Map<number, { sources: SharingSource[]; choices: FolderChoice[] }>
  > {
    const torrentIds = [
      ...new Set(
        sources.flatMap((source) =>
          source.musicTorrentId === null ? [] : [source.musicTorrentId],
        ),
      ),
    ];
    const byTorrent = new Map<
      number,
      { sources: SharingSource[]; choices: FolderChoice[] }
    >();
    if (torrentIds.length === 0) return byTorrent;
    const rows = await this.prisma.mediaSource.findMany({
      where: {
        musicTorrentId: { in: torrentIds },
        musicAlbumId: { not: null },
      },
      select: {
        id: true,
        musicTorrentId: true,
        status: true,
        errorKey: true,
        unmatchedFiles: true,
        unmatchedFileFacts: true,
        musicAlbum: {
          select: { id: true, title: true, titleOverride: true },
        },
      },
    });
    const torrents = await this.prisma.musicTorrent.findMany({
      where: { id: { in: torrentIds } },
      select: { id: true, folderAlbums: true },
    });
    for (const torrent of torrents)
      byTorrent.set(torrent.id, {
        sources: [],
        choices: folderChoicesOf(torrent.folderAlbums),
      });
    for (const row of rows) {
      if (row.musicAlbum === null || row.musicTorrentId === null) continue;
      const entry = byTorrent.get(row.musicTorrentId) ?? {
        sources: [],
        choices: [],
      };
      entry.sources.push({
        id: row.id,
        albumId: row.musicAlbum.id,
        albumTitle: effectiveAlbumTitle(row.musicAlbum),
        status: row.status,
        errorKey: row.errorKey,
        unmatchedFiles: row.unmatchedFiles,
        unmatchedFileFacts: row.unmatchedFileFacts,
      });
      byTorrent.set(row.musicTorrentId, entry);
    }
    return byTorrent;
  }

  // Spec 131, REQ-11
  private async liveTorrents(
    wanted: boolean,
  ): Promise<Map<string, MusicTorrentLive>> {
    if (!wanted) return new Map();
    try {
      const rows = await this.qbittorrent.info(undefined, 'music');
      return new Map(
        rows.map((row) => [
          row.hash.toLowerCase(),
          {
            rawState: row.rawState,
            progress: row.progress,
            dlspeed: row.dlspeed,
          },
        ]),
      );
    } catch (err) {
      this.logger.warn(
        `music torrents: live state unavailable: ${describeTorrentClientFailure(err)}`,
      );
      return new Map();
    }
  }

  // Spec 126, REQ-2; Spec 131, REQ-10
  private async acquire(
    albumId: number,
    trackIds: number[] | null,
    always: boolean,
    matchFirst = false,
  ): Promise<Acquisition> {
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<Acquisition> => {
        await this.lockAlbum(tx, albumId);
        // Spec 144, REQ-12
        if (await this.isRetagging(tx, albumId)) {
          if (always) throw i18nError.conflict(ERROR_KEYS.MUSIC_RETAG_RUNNING);
          return { sourceId: null, created: [] };
        }
        // Spec 146, REQ-7
        if (await this.isCleaningTracks(tx, albumId, trackIds)) {
          if (always) throw i18nError.conflict(ERROR_KEYS.MUSIC_CLEAN_RUNNING);
          return { sourceId: null, created: [] };
        }
        const active = await this.activeSource(tx, albumId);
        // Spec 172, REQ-9 REQ-10
        const busy =
          trackIds === null
            ? await this.busyDiscs(tx, albumId)
            : new Set<number>();
        if (active !== null && active.kind !== MUSIC_SOURCE_KIND) {
          if (always)
            throw i18nError.conflict(ERROR_KEYS.MUSIC_ALBUM_TORRENT_ACTIVE);
          return { sourceId: null, created: [] };
        }
        const tracks = await tx.musicTrack.findMany({
          where:
            trackIds === null
              ? {
                  albumId,
                  ...(busy.size === 0
                    ? {}
                    : { discNumber: { notIn: [...busy] } }),
                }
              : { albumId, id: { in: trackIds } },
          select: {
            id: true,
            youtubeChosenByUser: true,
            youtubeFromPlaylist: true,
            youtubeVideoId: true,
            filePath: true,
            discNumber: true,
            position: true,
            youtubeSegmentStartMs: true,
            youtubeSegmentEndMs: true,
          },
          orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
        });
        const rows = await tx.musicTrackDownload.findMany({
          where: { trackId: { in: tracks.map((track) => track.id) } },
          select: {
            id: true,
            trackId: true,
            status: true,
            discardedAt: true,
            relativePath: true,
            convertedAt: true,
            filedAt: true,
          },
        });
        const wanted = tracks.filter((track) =>
          ACQUIRABLE.includes(
            deriveMusicTrackStatus({
              filePath: track.filePath,
              downloads: rows.filter((row) => row.trackId === track.id),
            }),
          ),
        );

        const existing = await tx.mediaSource.findFirst({
          where: { musicAlbumId: albumId, kind: MUSIC_SOURCE_KIND },
          select: { id: true },
        });
        if (wanted.length === 0) {
          if (existing || !always)
            return { sourceId: existing?.id ?? null, created: [] };
          return {
            sourceId: await this.createSource(tx, albumId),
            created: [],
          };
        }
        const sourceId = existing?.id ?? (await this.createSource(tx, albumId));

        const wantedIds = new Set(wanted.map((track) => track.id));
        const failed = rows.filter(
          (row) => row.discardedAt === null && wantedIds.has(row.trackId),
        );
        if (failed.length > 0) {
          await tx.musicTrackDownload.updateMany({
            where: { id: { in: failed.map((row) => row.id) } },
            data: { discardedAt: new Date() },
          });
        }
        // Spec 161, REQ-11
        const keepsVideo = (track: {
          youtubeChosenByUser: boolean;
          youtubeFromPlaylist: boolean;
        }) => track.youtubeChosenByUser || track.youtubeFromPlaylist;
        const autoMatched = wanted
          .filter((track) => !keepsVideo(track))
          .map((track) => track.id);
        const matchOnly =
          matchFirst &&
          active === null &&
          autoMatched.length > 0 &&
          (await tx.musicAlbum.count({
            where: { id: albumId, torrentFallbackAt: null },
          })) > 0;
        if (autoMatched.length > 0) {
          await tx.musicTrack.updateMany({
            where: { id: { in: autoMatched } },
            data: { youtubeVideoId: null },
          });
        }

        const created: number[] = [];
        // Spec 162, REQ-8
        const videos: number[] = [];
        const videoByKey = new Map<string, number>();
        for (const track of wanted) {
          const videoId = keepsVideo(track) ? track.youtubeVideoId : null;
          if (
            videoId !== null &&
            track.youtubeSegmentStartMs !== null &&
            track.youtubeSegmentEndMs !== null
          ) {
            const key = `${track.discNumber}:${videoId}`;
            let videoDownloadId = videoByKey.get(key);
            if (videoDownloadId === undefined) {
              const video = await tx.musicDiscVideoDownload.create({
                data: {
                  albumId,
                  discNumber: track.discNumber,
                  mediaSourceId: sourceId,
                  youtubeVideoId: videoId,
                  status: 'QUEUED',
                },
                select: { id: true },
              });
              videoDownloadId = video.id;
              videoByKey.set(key, videoDownloadId);
              videos.push(videoDownloadId);
            }
            await tx.musicTrackDownload.create({
              data: {
                mediaSourceId: sourceId,
                trackId: track.id,
                status: 'QUEUED',
                videoId,
                discVideoDownloadId: videoDownloadId,
                segmentStartMs: track.youtubeSegmentStartMs,
                segmentEndMs: track.youtubeSegmentEndMs,
                cueTrackNumber: track.position,
              },
              select: { id: true },
            });
            continue;
          }
          const alreadyMatched = matchOnly && videoId !== null;
          const row = await tx.musicTrackDownload.create({
            data: {
              mediaSourceId: sourceId,
              trackId: track.id,
              status: alreadyMatched ? 'DOWNLOADING' : 'QUEUED',
              videoId,
              matchOnly,
            },
            select: { id: true },
          });
          if (!alreadyMatched) created.push(row.id);
        }
        return { sourceId, created, videos };
      },
    );

    await this.releaseHold();
    for (const id of outcome.created) {
      await this.queue.enqueue(id);
    }
    for (const id of outcome.videos ?? []) {
      await this.queue.enqueueDiscVideo(id);
    }
    // Spec 157, REQ-3
    if (outcome.created.length > 0 || (outcome.videos ?? []).length > 0)
      this.prioritizeEnrichment(albumId);
    if (outcome.sourceId !== null) {
      await this.titleStatus.recomputeMusicAlbum(albumId);
    }
    return outcome;
  }

  // Spec 131, REQ-10
  async fallbackEnabled(): Promise<boolean> {
    return (await this.settings.getMap())[TORRENT_FALLBACK_SETTING] === 'true';
  }

  // Spec 131, REQ-10
  async acquireFromStoredMatches(albumId: number): Promise<Acquisition> {
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<Acquisition> => {
        await this.lockAlbum(tx, albumId);
        await this.assertNotRetagging(tx, albumId);
        await this.assertNotCleaning(tx, albumId);
        if ((await this.activeSource(tx, albumId)) !== null)
          return { sourceId: null, created: [] };
        const tracks = await tx.musicTrack.findMany({
          where: { albumId },
          select: {
            id: true,
            youtubeVideoId: true,
            filePath: true,
            youtubeSegmentStartMs: true,
          },
          orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
        });
        const rows = await tx.musicTrackDownload.findMany({
          where: { trackId: { in: tracks.map((track) => track.id) } },
          select: {
            id: true,
            trackId: true,
            status: true,
            discardedAt: true,
            relativePath: true,
            convertedAt: true,
            filedAt: true,
          },
        });
        // Spec 162, REQ-8 REQ-10
        const wanted = tracks.filter(
          (track) =>
            track.youtubeSegmentStartMs === null &&
            ACQUIRABLE.includes(
              deriveMusicTrackStatus({
                filePath: track.filePath,
                downloads: rows.filter((row) => row.trackId === track.id),
              }),
            ),
        );
        if (wanted.length === 0) return { sourceId: null, created: [] };

        const sourceId = await this.findOrCreateSource(tx, albumId);
        const wantedIds = new Set(wanted.map((track) => track.id));
        const superseded = rows.filter(
          (row) => row.discardedAt === null && wantedIds.has(row.trackId),
        );
        if (superseded.length > 0) {
          await tx.musicTrackDownload.updateMany({
            where: { id: { in: superseded.map((row) => row.id) } },
            data: { discardedAt: new Date() },
          });
        }
        const created: number[] = [];
        for (const track of wanted) {
          const row = await tx.musicTrackDownload.create({
            data:
              track.youtubeVideoId !== null
                ? {
                    mediaSourceId: sourceId,
                    trackId: track.id,
                    status: 'QUEUED',
                    videoId: track.youtubeVideoId,
                  }
                : {
                    mediaSourceId: sourceId,
                    trackId: track.id,
                    status: 'ERROR',
                    errorKey: ERROR_KEYS.MUSIC_NO_MATCH,
                    retryable: false,
                  },
            select: { id: true },
          });
          if (track.youtubeVideoId !== null) created.push(row.id);
        }
        return { sourceId, created };
      },
    );

    await this.releaseHold();
    for (const id of outcome.created) {
      await this.queue.enqueue(id);
    }
    // Spec 157, REQ-3
    if (outcome.created.length > 0) this.prioritizeEnrichment(albumId);
    if (outcome.sourceId !== null)
      await this.titleStatus.recomputeMusicAlbum(albumId);
    return outcome;
  }

  private async findOrCreateSource(tx: Tx, albumId: number): Promise<number> {
    const existing = await tx.mediaSource.findFirst({
      where: { musicAlbumId: albumId, kind: MUSIC_SOURCE_KIND },
      select: { id: true },
    });
    return existing?.id ?? this.createSource(tx, albumId);
  }

  private async createSource(tx: Tx, albumId: number): Promise<number> {
    const source = await tx.mediaSource.create({
      data: {
        kind: MUSIC_SOURCE_KIND,
        status: 'QUEUED',
        musicAlbumId: albumId,
        downloadPath: musicSourceFolder(albumId),
      },
      select: { id: true },
    });
    return source.id;
  }

  // Spec 126, REQ-2 REQ-9; Spec 131, REQ-5
  async lockAlbum(tx: Tx, albumId: number): Promise<void> {
    await lockMusicAlbum(tx, albumId);
  }

  // Spec 162, REQ-10
  private async stopRow(
    id: number,
    status: SourceStatus,
    fedByDiscVideo = false,
  ): Promise<void> {
    if (fedByDiscVideo) return;
    try {
      if (status === 'DOWNLOADING') await this.queue.publishCancel(id);
      else if (WAITING_STATUSES.includes(status)) await this.queue.withdraw(id);
    } catch (err) {
      this.logger.warn(
        `could not stop music track download ${id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Spec 162, REQ-10
  private async stopDiscVideo(video: {
    id: number;
    status: SourceStatus;
  }): Promise<void> {
    try {
      if (video.status === 'DOWNLOADING')
        await this.queue.publishCancel({ discVideoDownloadId: video.id });
      else if (WAITING_STATUSES.includes(video.status))
        await this.queue.withdrawDiscVideo(video.id);
    } catch (err) {
      this.logger.warn(
        `could not stop disc video download ${video.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Spec 162, REQ-11
  private async settleDiscVideos(
    rows: { discVideoDownloadId?: number | null }[],
  ): Promise<void> {
    const ids = new Set(rows.flatMap((row) => row.discVideoDownloadId ?? []));
    for (const id of ids) {
      const waiting = await this.prisma.musicTrackDownload.count({
        where: {
          discVideoDownloadId: id,
          discardedAt: null,
          status: { in: STOPPABLE },
        },
      });
      if (waiting === 0) {
        const video = await this.prisma.musicDiscVideoDownload.findUnique({
          where: { id },
          select: { id: true, status: true },
        });
        if (video && STOPPABLE.includes(video.status)) {
          await this.prisma.musicDiscVideoDownload.updateMany({
            where: { id, status: video.status },
            data: { status: 'PAUSED', progress: 0 },
          });
          await this.stopDiscVideo(video);
        }
      }
      await this.discVideos.releaseIfUnneeded(id);
    }
  }

  // Spec 162, REQ-10
  private async retryDiscVideoRow(
    id: number,
    source: MusicSource,
  ): Promise<boolean> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      await this.assertNotRetagging(tx, source.musicAlbumId);
      await this.assertNotCleaning(tx, source.musicAlbumId);
      const row = await tx.musicTrackDownload.findUnique({ where: { id } });
      if (!row || row.discardedAt !== null) throw sourceNotFound(id);
      if (
        row.discVideoDownloadId === null ||
        row.status !== 'ERROR' ||
        !row.retryable
      )
        return null;
      const video = await tx.musicDiscVideoDownload.findUnique({
        where: { id: row.discVideoDownloadId },
      });
      if (!video) return null;

      await tx.musicTrackDownload.updateMany({
        where: { id, discardedAt: null },
        data: { discardedAt: new Date() },
      });
      const segment = {
        mediaSourceId: source.id,
        trackId: row.trackId,
        videoId: video.youtubeVideoId,
        segmentStartMs: row.segmentStartMs,
        segmentEndMs: row.segmentEndMs,
        cueTrackNumber: row.cueTrackNumber,
      };
      if (video.relativePath !== null) {
        const fresh = await tx.musicTrackDownload.create({
          data: {
            ...segment,
            discVideoDownloadId: video.id,
            status: 'READY',
            relativePath: video.relativePath,
            audioContainer: video.container,
            audioCodec: video.codec,
            audioBitrateKbps: video.bitrateKbps,
            durationMs: video.durationMs,
            downloadedAt: new Date(),
          },
          select: { id: true },
        });
        return {
          trackId: row.trackId,
          rowId: fresh.id,
          convert: true,
          video: null,
        };
      }
      const shared = await tx.musicDiscVideoDownload.findFirst({
        where: {
          mediaSourceId: source.id,
          discNumber: video.discNumber,
          youtubeVideoId: video.youtubeVideoId,
          relativePath: null,
          status: { in: ['QUEUED', 'DOWNLOADING'] },
          id: { not: video.id },
        },
        select: { id: true },
      });
      const target =
        shared ??
        (await tx.musicDiscVideoDownload.create({
          data: {
            albumId: video.albumId,
            discNumber: video.discNumber,
            mediaSourceId: source.id,
            youtubeVideoId: video.youtubeVideoId,
            status: 'QUEUED',
          },
          select: { id: true },
        }));
      const fresh = await tx.musicTrackDownload.create({
        data: { ...segment, discVideoDownloadId: target.id, status: 'QUEUED' },
        select: { id: true },
      });
      return {
        trackId: row.trackId,
        rowId: fresh.id,
        convert: false,
        video: shared ? null : target.id,
      };
    });
    if (outcome === null) return false;

    if (outcome.convert) await this.enqueueConversion(outcome.rowId);
    else if (outcome.video !== null) {
      await this.releaseHold();
      await this.queue.enqueueDiscVideo(outcome.video);
    }
    await this.titleStatus.recomputeMusicTrack(outcome.trackId);
    return true;
  }

  // Spec 127, REQ-11
  private async cancelConversion(row: ConversionRow): Promise<void> {
    if (row.convertStartedAt !== null)
      await this.convertQueue.publishCancel(row.id);
    else await this.convertQueue.withdraw(row.id);
  }

  // Spec 127, REQ-11 REQ-12
  private async stopConversion(row: ConversionRow): Promise<void> {
    if (!pendingConversion(row)) return;
    try {
      await this.cancelConversion(row);
    } catch (err) {
      this.logger.warn(
        `could not stop the conversion of music track download ${row.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
    await this.files.deleteConvertScratch(
      row.relativePath!,
      segmentNumber(row),
    );
  }

  // Spec 128, REQ-14
  private async cancelFiling(row: ConversionRow): Promise<void> {
    if (row.fileStartedAt !== null)
      await this.convertQueue.publishCancel(row.id);
    else await this.convertQueue.withdrawFiling(row.id);
  }

  // Spec 128, REQ-14
  private async stopFiling(row: ConversionRow): Promise<void> {
    if (!pendingFiling(row)) return;
    try {
      await this.cancelFiling(row);
    } catch (err) {
      this.logger.warn(
        `could not stop the filing of music track download ${row.id}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // Spec 128, REQ-13 AC-9
  private async retryFiling(id: number, source: MusicSource): Promise<boolean> {
    const trackId = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      await this.assertNotRetagging(tx, source.musicAlbumId);
      await this.assertNotCleaning(tx, source.musicAlbumId);
      const row = await tx.musicTrackDownload.findUnique({ where: { id } });
      if (!row || row.discardedAt !== null) throw sourceNotFound(id);
      const inPlace =
        row.status === 'ERROR' &&
        row.retryable &&
        row.relativePath !== null &&
        row.convertedAt !== null &&
        row.filedAt === null &&
        row.errorKey !== null &&
        FILE_IN_PLACE.includes(row.errorKey);
      if (!inPlace) return null;

      await tx.musicTrackDownload.updateMany({
        where: { id, status: 'ERROR', discardedAt: null, filedAt: null },
        data: {
          status: 'READY',
          errorKey: null,
          retryable: false,
          fileStartedAt: null,
          fileOrphanCount: 0,
        },
      });
      return row.trackId;
    });
    if (trackId === null) return false;

    // Spec 157, REQ-2
    if (!(await this.filingHold.enqueueOrHold(id, source.musicAlbumId))) {
      this.logger.warn(
        `music track download ${id}: filing not enqueued now (held for enrichment or queue unavailable), the hold sweep or the next api boot retries it`,
      );
    }
    await this.titleStatus.recomputeMusicTrack(trackId);
    return true;
  }

  // Spec 128, REQ-10 AC-8; Spec 131, REQ-4
  async adoptHeld(albumId: number, trackIds: number[] | null): Promise<void> {
    const candidates = await this.prisma.musicTrack.findMany({
      where: {
        albumId,
        filePath: null,
        status: { in: ACQUIRABLE },
        ...(trackIds === null ? {} : { id: { in: trackIds } }),
      },
      select: {
        id: true,
        albumId: true,
        discNumber: true,
        position: true,
        title: true,
        titleOverride: true,
      },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
    });
    if (candidates.length === 0) return;

    const held = new Map<number, string>();
    let folder: string;
    try {
      folder = await this.libraryPaths.folderFor(albumId);
      for (const track of candidates) {
        const file = await this.libraryPaths.heldFile(track, folder);
        if (file !== null) held.set(track.id, file);
      }
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      this.logger.warn(
        `album ${albumId}: library not readable, nothing adopted: ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    if (held.size === 0) return;

    await this.libraryPaths.fixFolder(albumId, folder);
    const adopted = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, albumId);
      const written: number[] = [];
      for (const [trackId, filePath] of held) {
        const { count } = await tx.musicTrack.updateMany({
          where: { id: trackId, filePath: null },
          // Spec 144, REQ-8; Spec 178, REQ-7 REQ-12; Spec 182, REQ-3
          data: {
            filePath,
            fileAdopted: true,
            loudness: null,
            coverSha256: null,
            coverReadAt: null,
          },
        });
        if (count === 0) continue;
        written.push(trackId);
        await tx.musicTrackDownload.updateMany({
          where: { trackId, discardedAt: null, status: 'ERROR' },
          data: { discardedAt: new Date() },
        });
      }
      return written;
    });
    for (const trackId of adopted) {
      await this.deleteTrackFiles(trackId);
      await this.titleStatus.recomputeMusicTrack(trackId);
    }
    if (adopted.length > 0) {
      // Spec 156, REQ-7
      await oweDeviceRebuilds(this.prisma, { albumIds: [albumId] });
      this.logger.log(
        `album ${albumId}: adopted ${adopted.length} track(s) already in the library`,
      );
    }
  }

  // Spec 127, REQ-10 REQ-13
  private async retryConversion(
    id: number,
    source: MusicSource,
  ): Promise<boolean> {
    const trackId = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      await this.assertNotRetagging(tx, source.musicAlbumId);
      await this.assertNotCleaning(tx, source.musicAlbumId);
      const row = await tx.musicTrackDownload.findUnique({ where: { id } });
      if (!row || row.discardedAt !== null) throw sourceNotFound(id);
      const inPlace =
        row.status === 'ERROR' &&
        row.retryable &&
        row.relativePath !== null &&
        row.errorKey !== null &&
        CONVERT_IN_PLACE.includes(row.errorKey);
      if (!inPlace) return null;

      await this.resetForConversion(tx, id, 'ERROR');
      return row.trackId;
    });
    if (trackId === null) return false;

    await this.enqueueConversion(id);
    await this.titleStatus.recomputeMusicTrack(trackId);
    return true;
  }

  // Spec 127, REQ-10
  private async resetForConversion(
    tx: Tx,
    id: number,
    from: SourceStatus,
  ): Promise<boolean> {
    const { count } = await tx.musicTrackDownload.updateMany({
      where: { id, status: from, discardedAt: null },
      data: {
        status: 'READY',
        errorKey: null,
        retryable: false,
        convertedAt: null,
        convertStartedAt: null,
        convertOrphanCount: 0,
      },
    });
    return count > 0;
  }

  private async enqueueConversion(id: number): Promise<void> {
    if (!(await this.convertQueue.enqueue(id))) {
      this.logger.warn(
        `music track download ${id}: conversion not enqueued, the next api boot retries it`,
      );
    }
  }

  // Spec 143, REQ-2 REQ-4 NFR-3
  private async pauseConversions(
    sourceId: number,
    albumId: number,
  ): Promise<void> {
    const paused = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, albumId);
      const where = {
        mediaSourceId: sourceId,
        discardedAt: null,
        status: 'READY' as const,
        convertedAt: null,
        relativePath: { not: null },
      };
      const rows = await tx.musicTrackDownload.findMany({
        where,
        select: CONVERSION_SELECT,
      });
      const written: ConversionRow[] = [];
      for (const row of rows) {
        const { count } = await tx.musicTrackDownload.updateMany({
          where: { ...where, id: row.id },
          data: {
            status: 'PAUSED',
            progress: 0,
            errorKey: null,
            convertStartedAt: null,
          },
        });
        if (count > 0) written.push(row);
      }
      return written;
    });
    for (const row of paused) await this.stopConversion(row);
  }

  // Spec 143, REQ-5
  private async resumeConversions(
    sourceId: number,
    albumId: number,
  ): Promise<void> {
    const resumed = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, albumId);
      const rows = await tx.musicTrackDownload.findMany({
        where: {
          mediaSourceId: sourceId,
          discardedAt: null,
          status: 'PAUSED',
          convertedAt: null,
          relativePath: { not: null },
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      const written: number[] = [];
      for (const row of rows) {
        if (await this.resetForConversion(tx, row.id, 'PAUSED'))
          written.push(row.id);
      }
      return written;
    });
    for (const id of resumed) await this.enqueueConversion(id);
  }

  // Spec 126, REQ-8; Spec 131, REQ-12
  private async ownedSource(
    sourceId: number,
    userId: string,
    errorId = sourceId,
  ): Promise<MusicSource> {
    const source = await this.prisma.mediaSource.findFirst({
      where: { id: sourceId, musicAlbumId: { not: null } },
      select: { id: true, musicAlbumId: true, downloadPath: true },
    });
    if (!source || source.musicAlbumId === null) throw sourceNotFound(errorId);
    const owner = await this.prisma.userMusicAlbum.findUnique({
      where: { userId_albumId: { userId, albumId: source.musicAlbumId } },
      select: { userId: true },
    });
    if (!owner) throw sourceNotFound(errorId);
    return source as MusicSource;
  }

  // Spec 126, REQ-8
  private async ownedRow(
    id: number,
    userId: string,
  ): Promise<{ source: MusicSource }> {
    const row = await this.prisma.musicTrackDownload.findUnique({
      where: { id },
      select: { mediaSourceId: true, discardedAt: true },
    });
    if (!row || row.discardedAt !== null) throw sourceNotFound(id);
    return { source: await this.ownedSource(row.mediaSourceId, userId, id) };
  }

  async assertOwnedAlbum(albumId: number, userId: string): Promise<void> {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!album) throw notAvailable();
  }

  private async ownedTrack(trackId: number, userId: string) {
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
    });
    if (!track) throw notAvailable();
    await this.assertOwnedAlbum(track.albumId, userId);
    return track;
  }
}
