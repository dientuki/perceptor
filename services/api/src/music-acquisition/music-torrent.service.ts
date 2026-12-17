import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { Cron, CronExpression, Interval } from '@nestjs/schedule';
import { randomBytes } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Prisma, SourceKind, SourceStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { SettingsService } from '@/settings/settings.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { IndexerService, MUSIC_CATEGORIES } from '@/indexer/indexer.service';
import { rankMusicResults } from '@/indexer/music-ranking';
import { MusicTorrentResult } from '@/indexer/entities/music-torrent-result.entity';
import { QbittorrentClient } from '@/clients/torrent/client';
import { TorrentClientFile } from '@/clients/torrent/types';
import { parseMagnet } from '@/clients/torrent/magnet';
import { resolveInfoHash } from '@/clients/indexer/resolve-info-hash';
import {
  describeTorrentClientFailure,
  torrentClientFailure,
} from '@/downloads/torrent-client-failure';
import { episodeDisplayTitle } from '@/episodes/episode-title';
import { Download } from '@/downloads/entities/download.entity';
import { deriveMusicTrackStatus } from '@/pipeline-status/music-status';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { ownedAlbumWhere } from '@/music/ownership';
import { isUniqueViolation } from '@/music/rows';
import {
  MusicAcquisitionService,
  MusicSource,
} from './music-acquisition.service';
import { MusicFallbackService } from './music-fallback.service';
import { MusicReplaceService } from './music-replace.service';
import { MusicTorrentFile } from './entities/music-torrent-file.entity';
import { MusicTorrentAlbum } from './entities/music-torrent-album.entity';
import {
  isAudioPath,
  isCuePath,
  autoSelectShared,
  preselect,
  preselectShared,
} from './torrent-files';
import { assignFiles, FolderChoice, folderChoicesOf } from './torrent-assign';
import {
  expandImages,
  imageRefusal,
  matchFiles,
  ScannedFile,
  CueTrack,
} from './torrent-match';
import {
  buildUnmatchedFacts,
  readUnmatchedFacts,
  withoutPaths,
} from './unmatched-facts';
import {
  offerableFiles,
  scannedSharing,
  sharedTorrentFacts,
  SharingSource,
  unmatchedFilesOf,
} from './music-download.projection';
import { MusicTorrentFileAssignmentInput } from './dto/music-torrent-file-assignment.input';
import { effectiveAlbumTitle } from '@/music/album-title';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { MusicFilesService } from './music-files.service';
import { readyRowData } from './ready-row';
import {
  MusicTorrentCleanupService,
  SCAN_VERDICT_KEYS,
} from './music-torrent-cleanup.service';
import { MusicTorrentScanDetails } from './entities/music-torrent-scan-details.entity';
import { MusicScannedFileInput } from './dto/music-scanned-file.input';

// Spec 131, REQ-6
export const METADATA_TIMEOUT_MS = 10 * 60 * 1000;

const TORRENT_KINDS: SourceKind[] = ['TORRENT_SEARCH', 'TORRENT_FILE'];
// Spec 147, REQ-5
const MUSIC_SCAN_KINDS: SourceKind[] = [...TORRENT_KINDS, 'LOCAL_FOLDER'];
const STARTED: SourceStatus[] = ['QUEUED', 'DOWNLOADING'];
// Spec 131, REQ-7
const COMPLETABLE: SourceStatus[] = ['QUEUED', 'DOWNLOADING', 'PAUSED'];
// Spec 131, REQ-8
const PRE_SCAN: SourceStatus[] = ['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED'];
// Spec 131, NFR-3
const SCAN_ORPHAN_ALLOWANCE = 1;

type ScanSource = {
  id: number;
  kind: SourceKind;
  status: SourceStatus;
  errorKey: string | null;
  infoHash: string | null;
  musicAlbumId: number;
  musicTorrentId: number | null;
  // Spec 172, REQ-6
  musicDiscNumber: number | null;
  downloadPath: string | null;
  scanStartedAt: Date | null;
};

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

// Spec 132, REQ-11
function autoAddedJoin(infoHash: string) {
  return new Error(
    `automatic torrent ${infoHash} already backs another album's download`,
  );
}

function toScannedFile(file: MusicScannedFileInput): ScannedFile {
  return {
    relativePath: file.relativePath,
    readable: file.readable,
    durationMs: file.durationMs ?? null,
    discTag: file.discTag ?? null,
    trackTag: file.trackTag ?? null,
    titleTag: file.titleTag ?? null,
    cueTrackCount: file.cueTrackCount ?? null,
    codec: file.codec ?? null,
    cueTracks: file.cueTracks ?? null,
  };
}

async function walk(dir: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory())
      found.push(...(await walk(join(dir, entry.name), relative)));
    else if (entry.isFile()) found.push(relative);
  }
  return found;
}

export type MusicTorrentAddInput = {
  kind: SourceKind;
  infoHash: string | null;
  urls: string[];
  releaseTitle: string | null;
  force: boolean;
  autoAdded?: boolean;
};

// Spec 132, REQ-3 REQ-5
type LiveTorrent = {
  id: number;
  infoHash: string;
  awaitingFileSelection: boolean;
  createdAt: Date;
};

type TorrentSource = MusicSource & {
  kind: SourceKind;
  status: SourceStatus;
  autoAdded: boolean;
  musicTorrentId: number;
};

const TORRENT_ROW_SELECT = {
  id: true,
  infoHash: true,
  awaitingFileSelection: true,
  createdAt: true,
} as const;

const TORRENT_SOURCE_SELECT = {
  id: true,
  kind: true,
  status: true,
  musicAlbumId: true,
  downloadPath: true,
  autoAdded: true,
  musicTorrentId: true,
  musicTorrent: { select: TORRENT_ROW_SELECT },
} as const;

type SelectedTorrentSource = Omit<
  TorrentSource,
  'musicAlbumId' | 'musicTorrentId'
> & {
  musicAlbumId: number | null;
  musicTorrentId: number | null;
  musicTorrent: {
    id: number;
    infoHash: string | null;
    awaitingFileSelection: boolean;
    createdAt: Date;
  } | null;
};

function liveTorrent(source: SelectedTorrentSource): LiveTorrent | null {
  const torrent = source.musicTorrent;
  if (!torrent || torrent.infoHash === null) return null;
  return { ...torrent, infoHash: torrent.infoHash };
}

function toTorrentSource(source: SelectedTorrentSource): TorrentSource {
  return {
    id: source.id,
    kind: source.kind,
    status: source.status,
    musicAlbumId: source.musicAlbumId!,
    downloadPath: source.downloadPath,
    autoAdded: source.autoAdded,
    musicTorrentId: source.musicTorrentId!,
  };
}

// Spec 132, REQ-2
type BusyKey =
  | typeof ERROR_KEYS.MUSIC_ALBUM_SOURCE_BUSY
  | typeof ERROR_KEYS.MUSIC_ALBUMS_SOURCE_BUSY;

// Spec 132, REQ-4 AC-9
const HOLDER_SELECT = {
  id: true,
  musicAlbumId: true,
  movieId: true,
  episodeId: true,
  seasonId: true,
} as const;

// Spec 132, REQ-2 REQ-4
type Written = {
  sourceIds: number[];
  createdIds: number[];
  torrentId: number;
  joined: boolean;
  superseded: number[];
  replaced: MusicSource[];
};

// Spec 132, T025 REQ-5 REQ-6 AC-17
function mergeFolderChoices(
  view: {
    albums: number[];
    choices: FolderChoice[];
    assignment: Map<string, number | null>;
    unscanned: Set<number>;
  },
  list: readonly { name: string }[],
  incoming: readonly FolderChoice[],
): FolderChoice[] {
  if (incoming.length === 0) return view.choices;
  const invalid = () =>
    i18nError.badRequest(ERROR_KEYS.MUSIC_TORRENT_FOLDER_ASSIGNMENT_INVALID);
  if (view.albums.length <= 1) throw invalid();
  const merged = new Map(view.choices.map((choice) => [choice.folder, choice]));
  for (const entry of incoming) {
    const folder = entry.folder.replace(/\/+$/, '');
    const under = list.filter((file) => file.name.startsWith(`${folder}/`));
    if (folder === '' || under.length === 0) throw invalid();
    if (
      entry.albumId !== null &&
      (!view.albums.includes(entry.albumId) ||
        !view.unscanned.has(entry.albumId))
    )
      throw invalid();
    const heldByScanned = under.some((file) => {
      if (!isAudioPath(file.name)) return false;
      const albumId = view.assignment.get(file.name) ?? null;
      return albumId !== null && !view.unscanned.has(albumId);
    });
    if (heldByScanned) throw invalid();
    merged.set(folder, { folder, albumId: entry.albumId });
  }
  return [...merged.values()];
}

function notAvailable() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
}

// Spec 165, REQ-1
function manualMatchUnavailable() {
  return i18nError.conflict(ERROR_KEYS.MUSIC_MANUAL_MATCH_UNAVAILABLE);
}

function selectionClosed() {
  return i18nError.badRequest(ERROR_KEYS.MUSIC_TORRENT_SELECTION_CLOSED);
}

async function viaTorrentClient<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    throw torrentClientFailure(err);
  }
}

// Spec 131, REQ-2 REQ-4 REQ-5 REQ-6 REQ-7 REQ-8 REQ-9 REQ-11 REQ-14 NFR-3 NFR-4
@Injectable()
export class MusicTorrentService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MusicTorrentService.name);
  private ticking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly settings: SettingsService,
    private readonly titleStatus: TitleStatusService,
    private readonly indexer: IndexerService,
    private readonly qbittorrent: QbittorrentClient,
    private readonly acquisition: MusicAcquisitionService,
    private readonly fallback: MusicFallbackService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly musicFiles: MusicFilesService,
    private readonly cleanup: MusicTorrentCleanupService,
    private readonly replacer: MusicReplaceService,
  ) {}

  // Spec 131, REQ-7
  onApplicationBootstrap() {
    void this.backfillScans().catch((err) =>
      this.logger.warn(
        `music torrent scan backfill failed: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }

  // Spec 131, REQ-7
  async backfillScans(): Promise<number> {
    const waiting = await this.prisma.mediaSource.findMany({
      where: {
        musicAlbumId: { not: null },
        // Spec 170, REQ-5
        musicTrackId: null,
        kind: { in: MUSIC_SCAN_KINDS },
        status: 'READY',
        scanStartedAt: null,
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    let enqueued = 0;
    for (const source of waiting) {
      if (await this.convertQueue.enqueueScan(source.id)) enqueued += 1;
    }
    if (waiting.length > 0)
      this.logger.log(
        `music torrent scan backfill: ${enqueued}/${waiting.length} enqueued`,
      );
    return enqueued;
  }

  // Spec 131, REQ-7; Spec 132, REQ-7; Spec 095, REQ-1
  async completedTorrent(torrentId: number): Promise<string> {
    const torrent = await this.prisma.musicTorrent.findUnique({
      where: { id: torrentId },
      select: { id: true, infoHash: true },
    });
    if (!torrent) return `ignored: music torrent ${torrentId} does not exist`;
    const sources = await this.prisma.mediaSource.findMany({
      where: { musicTorrentId: torrentId, musicAlbumId: { not: null } },
      select: { id: true, status: true, musicAlbumId: true },
      orderBy: { id: 'asc' },
    });

    const ready: { id: number; musicAlbumId: number }[] = [];
    // Spec 132, REQ-7 T010
    const unscanned = sources.filter((source) =>
      COMPLETABLE.includes(source.status),
    );
    for (const source of unscanned) {
      const { count } = await this.prisma.mediaSource.updateMany({
        where: { id: source.id, status: { in: COMPLETABLE } },
        data: { status: 'READY', scanStartedAt: null, scanOrphanCount: 0 },
      });
      if (count === 0) continue;
      await this.prisma.musicTrackDownload.updateMany({
        where: {
          mediaSourceId: source.id,
          discardedAt: null,
          status: { in: ['QUEUED', 'DOWNLOADING'] },
        },
        data: { status: 'DOWNLOADING', progress: 1 },
      });
      ready.push({ id: source.id, musicAlbumId: source.musicAlbumId! });
    }
    if (ready.length === 0)
      return `already processed: music torrent ${torrentId}`;

    if (torrent.infoHash) {
      try {
        await this.qbittorrent.stop(torrent.infoHash);
      } catch (err) {
        this.logger.warn(
          `music torrent ${torrentId}: not stopped after completion: ${describeTorrentClientFailure(err)}`,
        );
      }
    }
    for (const source of ready) {
      if (!(await this.convertQueue.enqueueScan(source.id))) {
        this.logger.warn(
          `music torrent source ${source.id}: scan not enqueued, the next api boot retries it`,
        );
      }
    }
    for (const albumId of new Set(ready.map((source) => source.musicAlbumId)))
      await this.titleStatus.recomputeMusicAlbum(albumId);
    return `music torrent ${torrentId}: ${ready.length} scan(s) queued`;
  }

  // Spec 131, REQ-7 REQ-14 NFR-4
  async scanDetails(sourceId: number): Promise<MusicTorrentScanDetails> {
    const source = await this.scanSource(sourceId);
    if (source.status !== 'READY' || source.downloadPath === null) throw gone();
    const inputDir = await this.musicFiles.sourceDir(source.downloadPath);
    return {
      mediaSourceId: source.id,
      inputDir,
      files: await this.selectedFiles(source, inputDir),
    };
  }

  // Spec 131, NFR-3 NFR-4
  async scanStarted(sourceId: number): Promise<boolean> {
    const source = await this.scanSource(sourceId);
    if (source.status !== 'READY') throw gone();
    if (source.scanStartedAt !== null) return true;
    const { count } = await this.prisma.mediaSource.updateMany({
      where: { id: sourceId, status: 'READY' },
      data: { scanStartedAt: new Date() },
    });
    if (count === 0) throw gone();
    return true;
  }

  // Spec 131, REQ-8 REQ-9 NFR-4
  async scanned(
    sourceId: number,
    reported: MusicScannedFileInput[],
  ): Promise<boolean> {
    const source = await this.scanSource(sourceId);
    if (this.alreadyScanned(source)) return true;
    if (source.status !== 'READY' || source.downloadPath === null) throw gone();
    const downloadPath = source.downloadPath;

    const scanned = reported
      .filter((file) => !isCuePath(file.relativePath))
      .map(toScannedFile);
    const stored = new Map<string, string>();
    try {
      for (const file of scanned) {
        stored.set(
          file.relativePath,
          await this.musicFiles.resolveInSource(
            downloadPath,
            file.relativePath,
          ),
        );
      }
    } catch (err) {
      await this.failScan(source, ERROR_KEYS.MUSIC_SCAN_FAILED);
      throw err;
    }
    const facts = new Map(reported.map((file) => [file.relativePath, file]));
    const refusal = imageRefusal(scanned);
    const shared = await this.scanAssignment(source);

    const matched = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, source.musicAlbumId);
      const current = await tx.mediaSource.findUnique({
        where: { id: sourceId },
        select: { status: true },
      });
      if (!current || current.status !== 'READY') return null;
      const rows = await tx.musicTrackDownload.findMany({
        where: {
          mediaSourceId: sourceId,
          discardedAt: null,
          status: { in: PRE_SCAN },
        },
        select: { id: true, trackId: true },
      });
      const live = {
        mediaSourceId: sourceId,
        discardedAt: null,
        status: { in: PRE_SCAN },
      };

      if (refusal !== null) {
        const errorKey =
          refusal === 'unsupported'
            ? ERROR_KEYS.MUSIC_CUE_IMAGE_UNSUPPORTED
            : ERROR_KEYS.MUSIC_CUE_INVALID;
        await tx.mediaSource.updateMany({
          where: { id: sourceId, status: 'READY' },
          data: {
            status: 'ERROR',
            errorKey,
            scanStartedAt: null,
          },
        });
        await tx.musicTrackDownload.updateMany({
          where: live,
          data: {
            status: 'ERROR',
            errorKey,
            retryable: false,
            progress: 0,
          },
        });
        return [];
      }

      const tracks = await tx.musicTrack.findMany({
        where: { albumId: source.musicAlbumId },
        select: {
          id: true,
          discNumber: true,
          position: true,
          title: true,
          durationMs: true,
        },
      });
      const rowByTrack = new Map(rows.map((row) => [row.trackId, row.id]));
      const entries = expandImages(scanned);
      const contested = await this.contestedFiles(tx, source, shared, entries);
      const matched = matchFiles(
        entries.filter((entry) => !contested.has(entry)),
        tracks.filter((track) => rowByTrack.has(track.id)),
        {
          // Spec 172, REQ-6
          discCount:
            source.musicDiscNumber === null
              ? new Set(tracks.map((track) => track.discNumber)).size
              : 1,
        },
      );
      const unmatched = new Set([
        ...matched.unmatchedFiles,
        ...[...contested].map((entry) => entry.relativePath),
      ]);
      const result = {
        ...matched,
        unmatchedFiles: scanned
          .map((file) => file.relativePath)
          .filter((path) => unmatched.has(path)),
      };

      // Spec 165, NFR-1
      const unmatchedFileFacts = buildUnmatchedFacts(
        result.unmatchedFiles,
        scanned,
      );
      const matchedRows: number[] = [];
      for (const { trackId, file } of result.matches) {
        const rowId = rowByTrack.get(trackId)!;
        const fact = facts.get(file.relativePath);
        const { count } = await tx.musicTrackDownload.updateMany({
          where: { ...live, id: rowId },
          data: readyRowData({
            downloadPath,
            storedPath: stored.get(file.relativePath)!,
            relativePath: file.relativePath,
            codec: fact?.codec ?? null,
            durationMs: file.durationMs,
            cue: file.cue,
          }),
        });
        if (count > 0) matchedRows.push(rowId);
      }
      const missing = result.missingTrackIds.map((trackId) =>
        rowByTrack.get(trackId)!,
      );
      if (missing.length > 0) {
        await tx.musicTrackDownload.updateMany({
          where: { ...live, id: { in: missing } },
          data: {
            status: 'ERROR',
            errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
            retryable: false,
            progress: 0,
          },
        });
      }
      await tx.mediaSource.updateMany({
        where: { id: sourceId, status: 'READY' },
        data:
          matchedRows.length > 0
            ? {
                status: 'SCANNED',
                errorKey: null,
                unmatchedFiles: result.unmatchedFiles,
                unmatchedFileFacts,
                scanStartedAt: null,
              }
            : {
                status: 'ERROR',
                errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_MATCH,
                unmatchedFiles: result.unmatchedFiles,
                unmatchedFileFacts,
                scanStartedAt: null,
              },
      });
      return matchedRows;
    });

    if (matched === null) {
      if (this.alreadyScanned(await this.scanSource(sourceId))) return true;
      throw gone();
    }
    for (const rowId of matched) {
      if (!(await this.convertQueue.enqueue(rowId))) {
        this.logger.warn(
          `music track download ${rowId}: conversion not enqueued, the next api boot retries it`,
        );
      }
    }
    await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId);
    await this.cleanup.finishIfDone(sourceId);
    return true;
  }

  // Spec 131, REQ-12 NFR-4
  async scanFailed(sourceId: number, errorKey: string): Promise<boolean> {
    const key = errorKey.slice(0, 100);
    const source = await this.scanSource(sourceId);
    if (source.status === 'ERROR' && source.errorKey === key) return true;
    if (source.status !== 'READY') throw gone();
    if (!(await this.failScan(source, key))) {
      const again = await this.scanSource(sourceId);
      if (again.status === 'ERROR' && again.errorKey === key) return true;
      throw gone();
    }
    return true;
  }

  // Spec 131, NFR-3
  async reconcileOrphans(): Promise<number> {
    const orphaned = await this.prisma.mediaSource.findMany({
      where: {
        musicAlbumId: { not: null },
        kind: { in: MUSIC_SCAN_KINDS },
        status: 'READY',
        scanStartedAt: { not: null },
      },
      select: { id: true, musicAlbumId: true, scanOrphanCount: true },
    });
    for (const source of orphaned) {
      const guard = {
        id: source.id,
        status: 'READY' as SourceStatus,
        scanStartedAt: { not: null },
        scanOrphanCount: source.scanOrphanCount,
      };
      if (source.scanOrphanCount >= SCAN_ORPHAN_ALLOWANCE) {
        const failed = await this.prisma.$transaction(async (tx) => {
          const { count } = await tx.mediaSource.updateMany({
            where: guard,
            data: {
              status: 'ERROR',
              errorKey: ERROR_KEYS.MUSIC_SCAN_INTERRUPTED,
              scanStartedAt: null,
              scanOrphanCount: source.scanOrphanCount + 1,
            },
          });
          if (count === 0) return false;
          await tx.musicTrackDownload.updateMany({
            where: {
              mediaSourceId: source.id,
              discardedAt: null,
              status: { in: PRE_SCAN },
            },
            data: {
              status: 'ERROR',
              errorKey: ERROR_KEYS.MUSIC_SCAN_INTERRUPTED,
              retryable: true,
              progress: 0,
            },
          });
          return true;
        });
        if (failed)
          await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId!);
        continue;
      }
      const { count } = await this.prisma.mediaSource.updateMany({
        where: guard,
        data: {
          scanStartedAt: null,
          scanOrphanCount: source.scanOrphanCount + 1,
        },
      });
      if (count > 0 && !(await this.convertQueue.enqueueScan(source.id))) {
        this.logger.warn(
          `music torrent source ${source.id}: orphaned scan not requeued, the next api boot retries it`,
        );
      }
    }
    return orphaned.length;
  }

  // Spec 132, REQ-6 AC-10
  private async contestedFiles(
    tx: Prisma.TransactionClient,
    source: ScanSource,
    shared: { albums: number[]; assignment: (path: string) => number | null },
    scanned: ScannedFile[],
  ): Promise<Set<ScannedFile>> {
    const contested = new Set<ScannedFile>();
    const others = shared.albums.filter((id) => id !== source.musicAlbumId);
    const unassigned = scanned.filter(
      (file) => shared.assignment(file.relativePath) === null,
    );
    if (others.length === 0 || unassigned.length === 0) return contested;
    const rows = await tx.musicTrackDownload.findMany({
      where: {
        discardedAt: null,
        mediaSource: {
          musicTorrentId: source.musicTorrentId,
          musicAlbumId: { in: others },
        },
      },
      select: { trackId: true },
    });
    const live = new Set(rows.map((row) => row.trackId));
    const tracks = await tx.musicTrack.findMany({
      where: { albumId: { in: others } },
      select: {
        id: true,
        albumId: true,
        discNumber: true,
        position: true,
        title: true,
        durationMs: true,
      },
    });
    for (const albumId of others) {
      const own = tracks.filter((track) => track.albumId === albumId);
      const candidates = own.filter((track) => live.has(track.id));
      if (candidates.length === 0) continue;
      const discCount = new Set(own.map((track) => track.discNumber)).size;
      for (const file of unassigned) {
        if (contested.has(file)) continue;
        if (matchFiles([file], candidates, { discCount }).matches.length > 0)
          contested.add(file);
      }
    }
    return contested;
  }

  private alreadyScanned(source: ScanSource): boolean {
    return (
      source.status === 'SCANNED' ||
      (source.status === 'ERROR' &&
        source.errorKey !== null &&
        SCAN_VERDICT_KEYS.includes(source.errorKey))
    );
  }

  private async failScan(source: ScanSource, key: string): Promise<boolean> {
    const failed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.mediaSource.updateMany({
        where: { id: source.id, status: 'READY' },
        data: { status: 'ERROR', errorKey: key, scanStartedAt: null },
      });
      if (count === 0) return false;
      await tx.musicTrackDownload.updateMany({
        where: {
          mediaSourceId: source.id,
          discardedAt: null,
          status: { in: PRE_SCAN },
        },
        data: { status: 'ERROR', errorKey: key, retryable: true, progress: 0 },
      });
      return true;
    });
    if (failed) await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId);
    return failed;
  }

  // Spec 131, REQ-7 NFR-4
  private async scanSource(sourceId: number): Promise<ScanSource> {
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: sourceId },
      select: {
        id: true,
        kind: true,
        status: true,
        errorKey: true,
        musicAlbumId: true,
        downloadPath: true,
        scanStartedAt: true,
        musicTorrentId: true,
        musicDiscNumber: true,
        musicTorrent: { select: { infoHash: true } },
      },
    });
    if (
      !source ||
      source.musicAlbumId === null ||
      !MUSIC_SCAN_KINDS.includes(source.kind)
    )
      throw gone();
    const { musicTorrent, ...rest } = source;
    return {
      ...rest,
      musicAlbumId: source.musicAlbumId,
      infoHash: musicTorrent?.infoHash ?? null,
    };
  }

  // Spec 131, REQ-6 REQ-7; Spec 132, REQ-7 NFR-4
  private async selectedFiles(
    source: ScanSource,
    inputDir: string,
  ): Promise<string[]> {
    const { assignment } = await this.scanAssignment(source);
    const ownOrUnassigned = (name: string) => {
      const albumId = assignment(name);
      return albumId === null || albumId === source.musicAlbumId;
    };
    const wanted = (name: string) =>
      (isAudioPath(name) || isCuePath(name)) && ownOrUnassigned(name);
    if (source.infoHash !== null) {
      try {
        const list = await this.qbittorrent.files(source.infoHash);
        return list
          .filter((file) => file.priority > 0 && wanted(file.name))
          .map((file) => file.name);
      } catch (err) {
        this.logger.warn(
          `music torrent source ${source.id}: file list unavailable, reading the folder instead: ${describeTorrentClientFailure(err)}`,
        );
      }
    }
    try {
      return (await walk(inputDir)).filter(wanted).sort();
    } catch (err) {
      this.logger.error(
        `music torrent source ${source.id}: folder unreadable: ${err instanceof Error ? err.message : String(err)}`,
      );
      await this.failScan(source, ERROR_KEYS.MUSIC_SCAN_FAILED);
      throw gone();
    }
  }

  // Spec 132, REQ-6 REQ-7 NFR-4
  private async scanAssignment(source: ScanSource): Promise<{
    albums: number[];
    assignment: (path: string) => number | null;
  }> {
    if (source.musicTorrentId === null)
      return {
        albums: [source.musicAlbumId],
        assignment: () => source.musicAlbumId,
      };
    const { albums, titles, choices } = await this.sharingAlbums(
      source.musicTorrentId,
    );
    if (albums.length <= 1)
      return { albums, assignment: () => source.musicAlbumId };
    const sharing = albums.map((id) => ({ id, title: titles.get(id) ?? '' }));
    return {
      albums,
      assignment: (path) =>
        assignFiles([path], sharing, choices).get(path) ?? null,
    };
  }

  // Spec 132, REQ-5 REQ-6
  private async sharingAlbums(torrentId: number): Promise<{
    albums: number[];
    titles: Map<number, string>;
    choices: FolderChoice[];
  }> {
    const sharing = await this.prisma.mediaSource.findMany({
      where: { musicTorrentId: torrentId, musicAlbumId: { not: null } },
      select: { musicAlbumId: true },
    });
    const albums = [...new Set(sharing.map((row) => row.musicAlbumId!))];
    const rows = await this.prisma.musicAlbum.findMany({
      where: { id: { in: albums } },
      select: { id: true, title: true },
    });
    const torrent = await this.prisma.musicTorrent.findUnique({
      where: { id: torrentId },
      select: { folderAlbums: true },
    });
    return {
      albums,
      titles: new Map(rows.map((album) => [album.id, album.title])),
      choices: folderChoicesOf(torrent?.folderAlbums ?? null),
    };
  }

  // Spec 131, REQ-2 REQ-3 REQ-10
  async search(
    albumId: number,
    query: string | null,
    userId: string,
  ): Promise<MusicTorrentResult[]> {
    await this.capabilities.assertMusicEnabled();
    const names = await this.ownedAlbumNames(albumId, userId);
    const typed = query?.trim() ?? '';
    const q = typed !== '' ? typed : `${names.artist} ${names.album}`;
    await this.prisma.musicAlbum.updateMany({
      where: { id: albumId, torrentFallbackAt: { not: null } },
      data: { torrentFallbackAt: null },
    });
    return rankMusicResults(
      await this.indexer.search(q, MUSIC_CATEGORIES),
      names,
    );
  }

  // Spec 132, REQ-1 REQ-12
  async searchArtist(
    artistId: number,
    query: string | null,
    userId: string,
  ): Promise<MusicTorrentResult[]> {
    await this.capabilities.assertMusicEnabled();
    const follow = await this.prisma.userMusicArtist.findUnique({
      where: { userId_artistId: { userId, artistId } },
      select: { userId: true },
    });
    const artist = follow
      ? await this.prisma.musicArtist.findUnique({
          where: { id: artistId },
          select: { name: true },
        })
      : null;
    if (!artist) throw notAvailable();
    const typed = query?.trim() ?? '';
    const q = typed !== '' ? typed : artist.name;
    return rankMusicResults(await this.indexer.search(q, MUSIC_CATEGORIES), {
      artist: artist.name,
      album: null,
    });
  }

  // Spec 131, REQ-4
  async addTorrent(
    albumId: number,
    input: {
      infoHash: string | null;
      urls: string[];
      releaseTitle: string | null;
      force: boolean;
    },
    userId: string,
  ): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    await this.ownedAlbumNames(albumId, userId);
    // Spec 147, REQ-6
    const sourceId = await this.attach(
      albumId,
      { ...input, kind: 'TORRENT_SEARCH' },
      userId,
    );
    return this.acquisition.download(sourceId, userId);
  }

  // Spec 131, REQ-4
  async addMagnet(
    albumId: number,
    magnet: string,
    force: boolean,
    userId: string,
  ): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    await this.ownedAlbumNames(albumId, userId);
    const parsed = parseMagnet(magnet);
    const sourceId = await this.attach(
      albumId,
      {
        kind: 'TORRENT_FILE',
        infoHash: parsed.infoHash,
        urls: [magnet],
        releaseTitle: parsed.displayName,
        force,
      },
      userId,
    );
    return this.acquisition.download(sourceId, userId);
  }

  // Spec 132, REQ-2 REQ-12
  async addToAlbums(
    albumIds: number[],
    input: MusicTorrentAddInput,
    userId: string,
  ): Promise<Download[]> {
    await this.capabilities.assertMusicEnabled();
    await this.assertOwnedAlbums(albumIds, userId);
    const sourceIds = await this.attachAll(
      albumIds,
      input,
      ERROR_KEYS.MUSIC_ALBUMS_SOURCE_BUSY,
    );
    const downloads: Download[] = [];
    for (const sourceId of sourceIds)
      downloads.push(await this.acquisition.download(sourceId, userId));
    return downloads;
  }

  // Spec 132, REQ-2 REQ-12
  async addMagnetToAlbums(
    albumIds: number[],
    magnet: string,
    force: boolean,
    userId: string,
  ): Promise<Download[]> {
    await this.capabilities.assertMusicEnabled();
    await this.assertOwnedAlbums(albumIds, userId);
    const parsed = parseMagnet(magnet);
    return this.addToAlbums(
      albumIds,
      {
        kind: 'TORRENT_FILE',
        infoHash: parsed.infoHash,
        urls: [magnet],
        releaseTitle: parsed.displayName,
        force,
      },
      userId,
    );
  }

  // Spec 131, REQ-4 REQ-5 REQ-10; Spec 132, REQ-4
  async attach(
    albumId: number,
    input: MusicTorrentAddInput,
    replaceFor: string | null = null,
  ): Promise<number> {
    const [sourceId] = await this.attachAll(
      [albumId],
      input,
      ERROR_KEYS.MUSIC_ALBUM_SOURCE_BUSY,
      replaceFor,
    );
    return sourceId;
  }

  // Spec 132, REQ-2 REQ-3 REQ-4 AC-8 AC-9 AC-11
  private async attachAll(
    albumIds: number[],
    input: MusicTorrentAddInput,
    busyKey: BusyKey,
    replaceFor: string | null = null,
  ): Promise<number[]> {
    const replacing = replaceFor !== null;
    const infoHash = (
      input.infoHash ?? (await resolveInfoHash(input.urls))
    ).toLowerCase();
    const holder = await this.prisma.mediaSource.findUnique({
      where: { infoHash },
      select: HOLDER_SELECT,
    });
    if (holder) throw await this.alreadyAttached(holder);
    // Spec 144, REQ-12
    for (const albumId of albumIds) {
      await this.acquisition.assertNotRetagging(this.prisma, albumId);
      // Spec 146, REQ-7
      await this.acquisition.assertNotCleaning(this.prisma, albumId);
    }
    // Spec 147, REQ-7 REQ-10
    if (replacing) await this.replacer.assertAccepted(albumIds[0], input.force);

    const known = await this.prisma.musicTorrent.findUnique({
      where: { infoHash },
      select: { id: true },
    });
    const live =
      known !== null && (await this.heldByClient(infoHash)) ? known : null;
    // Spec 132, REQ-11
    if (live && input.autoAdded) throw autoAddedJoin(infoHash);

    const busy: { albumId: number; source: MusicSource }[] = [];
    for (const albumId of replacing ? [] : albumIds) {
      const active = await this.acquisition.activeSource(this.prisma, albumId);
      if (!active) continue;
      if (live && (await this.onTorrent(this.prisma, active.id, live.id)))
        continue;
      busy.push({ albumId, source: active });
    }
    if (busy.length > 0 && !input.force)
      throw await this.busyError(
        busyKey,
        busy.map((entry) => entry.albumId),
      );

    if (known && !live) await this.retire(known.id, infoHash);
    for (const entry of busy) await this.acquisition.unwind([entry.source]);
    // Spec 147, REQ-6
    if (!replacing)
      for (const albumId of albumIds)
        await this.acquisition.adoptHeld(albumId, null);

    const folder = `${albumIds[0]}-${randomBytes(8).toString('hex')}`;
    const config = await this.settings.getMap();
    const fresh = {
      infoHash,
      downloadPath: join(config.path_downloads ?? '.', folder),
      input,
    };

    let written: Written;
    try {
      written = await this.writeSources(
        albumIds,
        busyKey,
        live?.id ?? null,
        known?.id ?? null,
        fresh,
        replacing,
      );
    } catch (err) {
      if (live !== null || !isUniqueViolation(err)) throw err;
      const raced = await this.prisma.musicTorrent.findUnique({
        where: { infoHash },
        select: { id: true },
      });
      if (!raced) throw err;
      if (input.autoAdded) throw autoAddedJoin(infoHash);
      written = await this.writeSources(
        albumIds,
        busyKey,
        raced.id,
        known?.id ?? null,
        fresh,
        replacing,
      );
    }

    if (!written.joined) {
      try {
        await this.qbittorrent.add(
          input.urls,
          albumIds.map((albumId) => `music-album-${albumId}`),
          'music',
          { folder, stopCondition: 'MetadataReceived' },
        );
      } catch (err) {
        await this.rollBack(written, albumIds);
        throw torrentClientFailure(err);
      }
    }

    if (written.superseded.length > 0) {
      await this.prisma.musicTrackDownload.updateMany({
        where: { id: { in: written.superseded }, discardedAt: null },
        data: { discardedAt: new Date() },
      });
    }
    if (written.replaced.length > 0)
      await this.acquisition.unwind(written.replaced);
    // Spec 147, REQ-6 REQ-11
    if (replacing) {
      try {
        await this.replacer.replace({
          albumId: albumIds[0],
          newSourceId: written.sourceIds[0],
          userId: replaceFor,
          rowStatus: 'QUEUED',
        });
      } catch (err) {
        await this.undoUnreplaced(written, albumIds[0], infoHash);
        throw err;
      }
    }
    for (const albumId of albumIds)
      await this.titleStatus.recomputeMusicAlbum(albumId);
    // Spec 157, REQ-3
    for (const albumId of albumIds)
      this.acquisition.prioritizeEnrichment(albumId);
    return written.sourceIds;
  }

  // Spec 132, REQ-2 REQ-3 REQ-4 REQ-5
  private writeSources(
    albumIds: number[],
    busyKey: BusyKey,
    joinId: number | null,
    previousId: number | null,
    fresh: {
      infoHash: string;
      downloadPath: string;
      input: MusicTorrentAddInput;
    },
    replacing = false,
  ): Promise<Written> {
    const { input } = fresh;
    return this.prisma.$transaction(async (tx) => {
      for (const albumId of [...albumIds].sort((a, b) => a - b)) {
        await this.acquisition.lockAlbum(tx, albumId);
        await this.acquisition.assertNotRetagging(tx, albumId);
        await this.acquisition.assertNotCleaning(tx, albumId);
      }

      let torrent: { id: number; downloadPath: string } | null = null;
      if (joinId !== null) {
        await tx.$queryRaw`SELECT id FROM music_torrents WHERE id = ${joinId} FOR UPDATE`;
        const row = await tx.musicTorrent.findUnique({
          where: { id: joinId },
          select: { id: true, infoHash: true, downloadPath: true },
        });
        if (row && row.infoHash === fresh.infoHash) torrent = row;
      }
      const joined = torrent !== null;

      const sourceIds: number[] = [];
      const kept = new Set<number>();
      const busy: number[] = [];
      for (const albumId of albumIds) {
        const active = await this.acquisition.activeSource(tx, albumId);
        if (!active) continue;
        if (torrent && (await this.onTorrent(tx, active.id, torrent.id))) {
          kept.add(albumId);
          continue;
        }
        if (!replacing) busy.push(albumId);
      }
      if (busy.length > 0) throw await this.busyError(busyKey, busy);

      const replaced =
        previousId === null
          ? []
          : ((await tx.mediaSource.findMany({
              where: {
                musicTorrentId: previousId,
                musicAlbumId: { in: albumIds.filter((id) => !kept.has(id)) },
              },
              select: { id: true, musicAlbumId: true, downloadPath: true },
              orderBy: { id: 'asc' },
            })) as MusicSource[]);

      torrent ??= await tx.musicTorrent.create({
        data: {
          infoHash: fresh.infoHash,
          downloadUrl: input.urls[0] ?? null,
          releaseTitle: input.releaseTitle,
          downloadPath: fresh.downloadPath,
        },
        select: { id: true, downloadPath: true },
      });

      const createdIds: number[] = [];
      const superseded: number[] = [];
      for (const albumId of albumIds) {
        if (kept.has(albumId)) {
          const active = await this.acquisition.activeSource(tx, albumId);
          sourceIds.push(active!.id);
          continue;
        }
        const covered = replacing
          ? await this.allTracks(tx, albumId)
          : await this.coveredTracks(tx, albumId);
        const source = await tx.mediaSource.create({
          data: {
            kind: input.kind,
            status: 'PENDING',
            musicAlbumId: albumId,
            musicTorrentId: torrent.id,
            downloadUrl: input.urls[0] ?? null,
            releaseTitle: input.releaseTitle,
            downloadPath: torrent.downloadPath,
            autoAdded: input.autoAdded ?? false,
          },
          select: { id: true },
        });
        for (const track of covered.tracks) {
          await tx.musicTrackDownload.create({
            data: {
              mediaSourceId: source.id,
              trackId: track,
              status: 'QUEUED',
            },
            select: { id: true },
          });
        }
        superseded.push(...covered.superseded);
        sourceIds.push(source.id);
        createdIds.push(source.id);
      }

      return {
        sourceIds,
        createdIds,
        torrentId: torrent.id,
        joined,
        superseded,
        replaced,
      };
    });
  }

  // Spec 147, REQ-6
  private async allTracks(
    tx: Prisma.TransactionClient,
    albumId: number,
  ): Promise<{ tracks: number[]; superseded: number[] }> {
    const tracks = await tx.musicTrack.findMany({
      where: { albumId },
      select: { id: true },
      orderBy: [{ discNumber: 'asc' }, { position: 'asc' }],
    });
    return { tracks: tracks.map((track) => track.id), superseded: [] };
  }

  // Spec 131, REQ-4
  private async coveredTracks(
    tx: Prisma.TransactionClient,
    albumId: number,
  ): Promise<{ tracks: number[]; superseded: number[] }> {
    const tracks = await tx.musicTrack.findMany({
      where: { albumId },
      select: { id: true, filePath: true },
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
    const covered = tracks
      .filter(
        (track) =>
          deriveMusicTrackStatus({
            filePath: track.filePath,
            downloads: rows.filter((row) => row.trackId === track.id),
          }) !== 'COMPLETED',
      )
      .map((track) => track.id);
    const coveredIds = new Set(covered);
    return {
      tracks: covered,
      superseded: rows
        .filter(
          (row) => row.discardedAt === null && coveredIds.has(row.trackId),
        )
        .map((row) => row.id),
    };
  }

  // Spec 147, REQ-11
  private async undoUnreplaced(
    written: Written,
    albumId: number,
    infoHash: string,
  ): Promise<void> {
    const present = await this.prisma.mediaSource.findMany({
      where: { musicAlbumId: albumId },
      select: { id: true },
    });
    const others = present.filter(
      (source) => !written.sourceIds.includes(source.id),
    ).length;
    if (others === 0 || written.joined) return;
    try {
      await this.qbittorrent.remove(infoHash, true);
    } catch (err) {
      this.logger.warn(
        `music torrent ${infoHash}: new release not removed after a failed replace: ${describeTorrentClientFailure(err)}`,
      );
    }
    await this.rollBack(written, [albumId]);
  }

  // Spec 132, REQ-4; Spec 131, REQ-4
  private async rollBack(written: Written, albumIds: number[]): Promise<void> {
    await this.prisma.mediaSource.deleteMany({
      where: { id: { in: written.createdIds } },
    });
    const joined = await this.prisma.mediaSource.count({
      where: { musicTorrentId: written.torrentId },
    });
    if (joined === 0)
      await this.prisma.musicTorrent.deleteMany({
        where: { id: written.torrentId },
      });
    for (const albumId of albumIds)
      await this.titleStatus.recomputeMusicAlbum(albumId);
  }

  // Spec 132, REQ-4
  private async heldByClient(infoHash: string): Promise<boolean> {
    const rows = await viaTorrentClient(() =>
      this.qbittorrent.info(undefined, 'music'),
    );
    return rows.some((row) => row.hash.toLowerCase() === infoHash);
  }

  // Spec 132, REQ-4 AC-11
  private async retire(torrentId: number, infoHash: string): Promise<void> {
    await this.prisma.musicTorrent.updateMany({
      where: { id: torrentId, infoHash },
      data: { infoHash: null, retiredAt: new Date() },
    });
  }

  private async onTorrent(
    client: Prisma.TransactionClient | PrismaService,
    sourceId: number,
    torrentId: number,
  ): Promise<boolean> {
    const source = await client.mediaSource.findUnique({
      where: { id: sourceId },
      select: { musicTorrentId: true },
    });
    return source?.musicTorrentId === torrentId;
  }

  // Spec 131, REQ-5; Spec 132, REQ-2 AC-8
  private async busyError(key: BusyKey, albumIds: number[]) {
    if (key === ERROR_KEYS.MUSIC_ALBUM_SOURCE_BUSY)
      return i18nError.conflict(key);
    const albums = await this.prisma.musicAlbum.findMany({
      where: { id: { in: albumIds } },
      select: { id: true, title: true },
    });
    const titles = new Map(albums.map((album) => [album.id, album.title]));
    return i18nError.conflict(key, {
      albums: albumIds.map((id) => titles.get(id) ?? '').join(', '),
    });
  }

  // Spec 132, REQ-2
  private async assertOwnedAlbums(
    albumIds: number[],
    userId: string,
  ): Promise<void> {
    if (albumIds.length === 0 || new Set(albumIds).size !== albumIds.length)
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_ALBUMS_REQUIRED);
    const owned = await this.prisma.musicAlbum.count({
      where: { id: { in: albumIds }, ...ownedAlbumWhere(userId) },
    });
    if (owned !== albumIds.length) throw notAvailable();
  }

  // Spec 131, REQ-6; Spec 132, REQ-5 REQ-6
  async files(sourceId: number, userId: string): Promise<MusicTorrentFile[]> {
    const { source, torrent } = await this.ownedTorrentSource(sourceId, userId);
    const list = await viaTorrentClient(() =>
      this.qbittorrent.files(torrent.infoHash),
    );
    const view = await this.sharedView(torrent.id, source.downloadPath, list);
    let preselected: Set<string> | null = null;
    if (torrent.awaitingFileSelection) {
      preselected = new Set(
        view.albums.length > 1
          ? preselectShared(
              list,
              view.assignment,
              view.selected,
              view.unscanned,
            ).selected
          : preselect(list, await this.trackCount(source.musicAlbumId))
              .selected,
      );
    }
    return list.map((file) => {
      const albumId = view.assignment.get(file.name) ?? null;
      const ticked =
        preselected !== null ? preselected.has(file.name) : file.priority > 0;
      return {
        path: file.name,
        sizeBytes: file.size,
        audio: isAudioPath(file.name),
        selected: ticked && !view.consumed.has(file.name),
        albumId,
        albumTitle:
          albumId === null ? null : (view.titles.get(albumId) ?? null),
      };
    });
  }

  // Spec 131, REQ-6 REQ-14; Spec 132, REQ-5 T009
  async setFiles(
    sourceId: number,
    paths: string[],
    userId: string,
    folderAlbums: FolderChoice[] = [],
  ): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    const { source, torrent } = await this.ownedTorrentSource(sourceId, userId);
    if (!torrent.awaitingFileSelection) throw selectionClosed();

    const list = await viaTorrentClient(() =>
      this.qbittorrent.files(torrent.infoHash),
    );
    const view = await this.sharedView(torrent.id, source.downloadPath, list);
    const choices = mergeFolderChoices(view, list, folderAlbums);
    const listed = new Set(list.map((file) => file.name));
    if (paths.some((path) => !listed.has(path)))
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_TORRENT_NO_AUDIO_SELECTED);
    const assignment =
      folderAlbums.length === 0
        ? view.assignment
        : assignFiles(
            list.map((file) => file.name),
            view.albums.map((id) => ({ id, title: view.titles.get(id) ?? '' })),
            choices,
          );
    const wanted = new Set(paths.filter((path) => !view.consumed.has(path)));
    const audio = [...wanted].filter(isAudioPath);
    if (audio.length === 0)
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_TORRENT_NO_AUDIO_SELECTED);
    // Spec 132, T025 REQ-5 AC-16
    const starved = [...view.unscanned].filter(
      (albumId) =>
        !audio.some((path) => {
          const assigned = assignment.get(path) ?? null;
          return assigned === null || assigned === albumId;
        }),
    );
    if (starved.length > 0)
      throw i18nError.badRequest(
        ERROR_KEYS.MUSIC_TORRENT_ALBUMS_WITHOUT_AUDIO,
        {
          albums: starved
            .map((albumId) => view.titles.get(albumId) ?? '')
            .sort((a, b) => a.localeCompare(b))
            .join(', '),
        },
      );

    await this.commitSelection(
      torrent,
      list,
      wanted,
      true,
      folderAlbums.length === 0 ? undefined : choices,
    );
    return this.acquisition.download(source.id, userId);
  }

  // Spec 165, REQ-4 REQ-5 REQ-6
  async assignFiles(
    sourceId: number,
    assignments: MusicTorrentFileAssignmentInput[],
    userId: string,
  ): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: sourceId },
      select: {
        kind: true,
        status: true,
        errorKey: true,
        retiredAt: true,
        downloadPath: true,
        musicAlbumId: true,
        musicTorrentId: true,
      },
    });
    if (!source || source.musicAlbumId === null) throw notAvailable();
    const albumId = source.musicAlbumId;
    await this.acquisition.assertOwnedAlbum(albumId, userId);
    if (
      !TORRENT_KINDS.includes(source.kind) ||
      source.musicTorrentId === null ||
      source.downloadPath === null ||
      source.retiredAt !== null ||
      !scannedSharing(source)
    )
      throw manualMatchUnavailable();
    if (
      assignments.length === 0 ||
      new Set(assignments.map((entry) => entry.path)).size !==
        assignments.length ||
      new Set(assignments.map((entry) => entry.trackId)).size !==
        assignments.length
    )
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_MANUAL_MATCH_INVALID);
    const downloadPath = source.downloadPath;
    const torrentId = source.musicTorrentId;

    const assigned = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      await this.acquisition.assertNotRetagging(tx, albumId);
      await this.acquisition.assertNotCleaning(tx, albumId);
      const current = await tx.mediaSource.findUnique({
        where: { id: sourceId },
        select: { status: true, errorKey: true, retiredAt: true },
      });
      if (!current || current.retiredAt !== null || !scannedSharing(current))
        throw manualMatchUnavailable();

      const sharingRows = await tx.mediaSource.findMany({
        where: { musicTorrentId: torrentId, musicAlbumId: { not: null } },
        select: {
          id: true,
          status: true,
          errorKey: true,
          unmatchedFiles: true,
          unmatchedFileFacts: true,
          musicAlbum: {
            select: { id: true, title: true, titleOverride: true },
          },
        },
        orderBy: { id: 'asc' },
      });
      const sharing: SharingSource[] = sharingRows.flatMap((row) =>
        row.musicAlbum === null
          ? []
          : [
              {
                id: row.id,
                albumId: row.musicAlbum.id,
                albumTitle: effectiveAlbumTitle(row.musicAlbum),
                status: row.status,
                errorKey: row.errorKey,
                unmatchedFiles: row.unmatchedFiles,
                unmatchedFileFacts: row.unmatchedFileFacts,
              },
            ],
      );
      const torrent = await tx.musicTorrent.findUnique({
        where: { id: torrentId },
        select: { folderAlbums: true },
      });
      const offered = offerableFiles(
        sharedTorrentFacts(
          sourceId,
          sharing,
          folderChoicesOf(torrent?.folderAlbums ?? null),
        ).unmatchedFiles,
        [
          ...sharing.filter((row) => row.id === sourceId),
          ...sharing.filter((row) => row.id !== sourceId),
        ].map((row) => row.unmatchedFileFacts),
      );
      const held = await tx.musicTrackDownload.findMany({
        where: {
          mediaSourceId: { in: sharingRows.map((row) => row.id) },
          discardedAt: null,
          relativePath: { not: null },
        },
        select: { relativePath: true },
      });
      const consumed = new Set(held.map((row) => row.relativePath));

      const chosen: {
        path: string;
        stored: string;
        durationMs: number | null;
      }[] = [];
      for (const { path } of assignments) {
        const file = offered.find((entry) => entry.path === path);
        if (file === undefined)
          throw i18nError.conflict(
            ERROR_KEYS.MUSIC_MANUAL_MATCH_FILE_UNAVAILABLE,
          );
        const stored = await this.musicFiles.resolveInSource(
          downloadPath,
          path,
        );
        if (consumed.has(stored))
          throw i18nError.conflict(
            ERROR_KEYS.MUSIC_MANUAL_MATCH_FILE_UNAVAILABLE,
          );
        chosen.push({ path, stored, durationMs: file.durationMs });
      }

      const rows = await tx.musicTrackDownload.findMany({
        where: { mediaSourceId: sourceId, discardedAt: null },
        select: { id: true, trackId: true, status: true, errorKey: true },
        orderBy: { id: 'asc' },
      });
      const rowIds = assignments.map((entry) => {
        const row = rows.find(
          (candidate) =>
            candidate.trackId === entry.trackId &&
            candidate.status === 'ERROR' &&
            candidate.errorKey === ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
        );
        if (row === undefined)
          throw i18nError.conflict(
            ERROR_KEYS.MUSIC_MANUAL_MATCH_TRACK_UNAVAILABLE,
          );
        return row.id;
      });
      for (const { path } of chosen)
        if (!(await this.musicFiles.existsInSource(downloadPath, path)))
          throw i18nError.conflict(ERROR_KEYS.MUSIC_TORRENT_FILE_GONE);

      for (const [index, file] of chosen.entries()) {
        const { count } = await tx.musicTrackDownload.updateMany({
          where: {
            id: rowIds[index],
            status: 'ERROR',
            errorKey: ERROR_KEYS.MUSIC_NOT_IN_TORRENT,
            discardedAt: null,
          },
          data: {
            ...readyRowData({
              downloadPath,
              storedPath: file.stored,
              relativePath: file.path,
              codec: null,
              durationMs: file.durationMs,
            }),
            matchedByHand: true,
          },
        });
        if (count !== 1)
          throw i18nError.conflict(
            ERROR_KEYS.MUSIC_MANUAL_MATCH_TRACK_UNAVAILABLE,
          );
      }

      const paths = chosen.map((file) => file.path);
      for (const row of sharingRows) {
        const next = withoutPaths(
          unmatchedFilesOf(row.unmatchedFiles),
          readUnmatchedFacts(row.unmatchedFileFacts),
          paths,
        );
        const reopened =
          row.id === sourceId && current.status === 'ERROR'
            ? { status: 'SCANNED' as const, errorKey: null }
            : {};
        await tx.mediaSource.updateMany({
          where: { id: row.id },
          data: {
            unmatchedFiles: next.unmatchedFiles,
            ...(row.unmatchedFileFacts === null
              ? {}
              : { unmatchedFileFacts: next.unmatchedFileFacts }),
            ...reopened,
          },
        });
      }
      return rowIds;
    });

    for (const rowId of assigned) {
      if (!(await this.convertQueue.enqueue(rowId))) {
        this.logger.warn(
          `music track download ${rowId}: conversion not enqueued, the next api boot retries it`,
        );
      }
    }
    await this.titleStatus.recomputeMusicAlbum(albumId);
    await this.cleanup.finishIfDone(sourceId);
    return this.acquisition.download(sourceId, userId);
  }

  // Spec 132, T025 REQ-5
  async torrentAlbums(
    sourceId: number,
    userId: string,
  ): Promise<MusicTorrentAlbum[]> {
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: sourceId },
      select: { kind: true, musicAlbumId: true, musicTorrentId: true },
    });
    if (
      !source ||
      source.musicAlbumId === null ||
      source.musicTorrentId === null ||
      !TORRENT_KINDS.includes(source.kind)
    )
      throw notAvailable();
    const owner = await this.prisma.userMusicAlbum.findUnique({
      where: {
        userId_albumId: { userId, albumId: source.musicAlbumId },
      },
      select: { userId: true },
    });
    if (!owner) throw notAvailable();
    const sharing = await this.prisma.mediaSource.findMany({
      where: {
        musicTorrentId: source.musicTorrentId,
        musicAlbumId: { not: null },
      },
      select: { musicAlbumId: true, status: true },
    });
    const unscanned = new Set(
      sharing
        .filter((row) => PRE_SCAN.includes(row.status))
        .map((row) => row.musicAlbumId!),
    );
    const { albums, titles } = await this.sharingAlbums(source.musicTorrentId);
    const rows: MusicTorrentAlbum[] = [];
    for (const id of albums)
      rows.push({
        id,
        title: titles.get(id) ?? '',
        trackCount: await this.trackCount(id),
        scanned: !unscanned.has(id),
      });
    return rows.sort((a, b) => a.title.localeCompare(b.title));
  }

  // Spec 131, REQ-6; Spec 132, REQ-5
  private async commitSelection(
    torrent: LiveTorrent,
    list: TorrentClientFile[],
    wanted: Set<string>,
    closingPicker: boolean,
    choices?: FolderChoice[],
  ): Promise<void> {
    const held = await this.isHeld(torrent.id);
    await viaTorrentClient(() =>
      this.applySelection(torrent.infoHash, list, wanted, !held),
    );
    if (closingPicker) {
      const { count } = await this.prisma.musicTorrent.updateMany({
        where: { id: torrent.id, awaitingFileSelection: true },
        data: {
          awaitingFileSelection: false,
          ...(choices === undefined ? {} : { folderAlbums: choices }),
        },
      });
      if (count === 0) return;
    }
    await this.releasePending(torrent.id, held);
  }

  // Spec 132, REQ-5 REQ-6 T009
  private async sharedView(
    torrentId: number,
    downloadPath: string | null,
    list: TorrentClientFile[],
  ): Promise<{
    albums: number[];
    titles: Map<number, string>;
    choices: FolderChoice[];
    assignment: Map<string, number | null>;
    unscanned: Set<number>;
    trackCounts: Map<number, number>;
    selected: Set<string>;
    consumed: Set<string>;
  }> {
    const sharing = await this.prisma.mediaSource.findMany({
      where: { musicTorrentId: torrentId, musicAlbumId: { not: null } },
      select: { musicAlbumId: true, status: true },
    });
    const { albums, titles, choices } = await this.sharingAlbums(torrentId);
    const assignment = assignFiles(
      list.map((file) => file.name),
      albums.map((id) => ({ id, title: titles.get(id) ?? '' })),
      choices,
    );
    const unscanned = new Set(
      sharing
        .filter((row) => PRE_SCAN.includes(row.status))
        .map((row) => row.musicAlbumId!),
    );
    const trackCounts = new Map<number, number>();
    for (const albumId of unscanned)
      trackCounts.set(albumId, await this.trackCount(albumId));
    const committed = sharing.some((row) => row.status !== 'PENDING');
    return {
      albums,
      titles,
      choices,
      assignment,
      unscanned,
      trackCounts,
      selected: new Set(
        committed
          ? list.filter((file) => file.priority > 0).map((file) => file.name)
          : [],
      ),
      consumed: await this.consumedFiles(downloadPath, list),
    };
  }

  // Spec 132, REQ-5 T009
  private async consumedFiles(
    downloadPath: string | null,
    list: TorrentClientFile[],
  ): Promise<Set<string>> {
    const consumed = new Set<string>();
    if (downloadPath === null) return consumed;
    for (const file of list) {
      if (file.progress < 1) continue;
      try {
        if (!(await this.musicFiles.existsInSource(downloadPath, file.name)))
          consumed.add(file.name);
      } catch (err) {
        this.logger.warn(
          `music torrent file ${file.name}: presence unknown, kept: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    return consumed;
  }

  // Spec 131, REQ-6; Spec 132, REQ-5
  private async releasePending(torrentId: number, held: boolean) {
    const pending = await this.prisma.mediaSource.findMany({
      where: { musicTorrentId: torrentId, status: 'PENDING' },
      select: { id: true, musicAlbumId: true },
    });
    if (pending.length === 0) return;
    await this.prisma.mediaSource.updateMany({
      where: {
        id: { in: pending.map((source) => source.id) },
        status: 'PENDING',
      },
      data: { status: held ? 'PAUSED' : 'QUEUED' },
    });
    for (const albumId of new Set(
      pending.map((source) => source.musicAlbumId!),
    ))
      await this.titleStatus.recomputeMusicAlbum(albumId);
  }

  // Spec 131, REQ-6: a magnet waits stopped for its file selection, so the
  // metadata check runs often rather than once a minute.
  @Interval(5000)
  async pollPendingMetadata(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.checkPendingMetadata(new Date());
    } catch (err) {
      this.logger.error(
        `music torrents: metadata poll failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  private async checkPendingMetadata(now: Date): Promise<void> {
    const pending = (await this.prisma.mediaSource.findMany({
      where: {
        musicAlbumId: { not: null },
        kind: { in: TORRENT_KINDS },
        status: 'PENDING',
        musicTorrentId: { not: null },
      },
      select: TORRENT_SOURCE_SELECT,
      orderBy: { id: 'asc' },
    })) as SelectedTorrentSource[];
    const byTorrent = new Map<
      number,
      { torrent: LiveTorrent; sources: TorrentSource[] }
    >();
    for (const source of pending) {
      const torrent = liveTorrent(source);
      if (!torrent || torrent.awaitingFileSelection) continue;
      const group = byTorrent.get(torrent.id) ?? { torrent, sources: [] };
      group.sources.push(toTorrentSource(source));
      byTorrent.set(torrent.id, group);
    }
    for (const { torrent, sources } of byTorrent.values()) {
      try {
        await this.checkMetadata(torrent, sources, now);
      } catch (err) {
        this.logger.error(
          `music torrent ${torrent.id}: metadata check failed: ${describeTorrentClientFailure(err)}`,
        );
      }
    }
  }

  // Spec 131, REQ-4 REQ-6 REQ-11; Spec 132, REQ-3
  @Cron(CronExpression.EVERY_MINUTE)
  async tick(now: Date = new Date()): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.checkPendingMetadata(now);
      await this.syncProgress();
      // Spec 131, REQ-10
      await this.fallback.sweep(now);
    } finally {
      this.ticking = false;
    }
  }

  // Spec 131, REQ-6; Spec 132, REQ-3
  private async checkMetadata(
    torrent: LiveTorrent,
    sources: TorrentSource[],
    now: Date,
  ): Promise<void> {
    let list: TorrentClientFile[] = [];
    try {
      list = await this.qbittorrent.files(torrent.infoHash);
    } catch (err) {
      this.logger.warn(
        `music torrent ${torrent.id}: file list unavailable: ${describeTorrentClientFailure(err)}`,
      );
    }
    const size = list.reduce((sum, file) => sum + file.size, 0);
    if (list.length > 0 && size > 0) {
      await this.onMetadata(torrent, sources, list);
      return;
    }
    if (now.getTime() - torrent.createdAt.getTime() < METADATA_TIMEOUT_MS)
      return;
    // Spec 132, REQ-4 T024
    const metadataSeen = await this.prisma.mediaSource.count({
      where: { musicTorrentId: torrent.id, status: { not: 'PENDING' } },
    });
    if (metadataSeen > 0) return;

    await this.qbittorrent.remove(torrent.infoHash, true);
    const failed = await this.prisma.$transaction(async (tx) => {
      const current = await tx.musicTorrent.findUnique({
        where: { id: torrent.id },
        select: { awaitingFileSelection: true },
      });
      if (!current || current.awaitingFileSelection) return [];
      const doomed = await tx.mediaSource.findMany({
        where: { musicTorrentId: torrent.id, status: 'PENDING' },
        select: { id: true, musicAlbumId: true },
      });
      if (doomed.length === 0) return [];
      const ids = doomed.map((source) => source.id);
      await tx.mediaSource.updateMany({
        where: { id: { in: ids }, status: 'PENDING' },
        data: {
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
        },
      });
      await tx.musicTrackDownload.updateMany({
        where: {
          mediaSourceId: { in: ids },
          discardedAt: null,
          status: { in: ['PENDING', 'QUEUED'] },
        },
        data: {
          status: 'ERROR',
          errorKey: ERROR_KEYS.MUSIC_TORRENT_NO_METADATA,
          retryable: true,
        },
      });
      return doomed.map((source) => source.musicAlbumId!);
    });
    for (const albumId of new Set(failed))
      await this.titleStatus.recomputeMusicAlbum(albumId);
  }

  // Spec 131, REQ-6 REQ-10; Spec 132, REQ-5
  private async onMetadata(
    torrent: LiveTorrent,
    sources: TorrentSource[],
    list: TorrentClientFile[],
  ): Promise<void> {
    const sharing = await this.prisma.mediaSource.count({
      where: { musicTorrentId: torrent.id },
    });
    // Spec 132, REQ-5 REQ-11 T024
    if (sharing > 1 && !sources.some((source) => source.autoAdded)) {
      const view = await this.sharedView(
        torrent.id,
        sources[0].downloadPath,
        list,
      );
      const automatic =
        view.albums.length > 1
          ? autoSelectShared(
              list,
              view.assignment,
              view.trackCounts,
              view.selected,
              view.consumed,
            )
          : null;
      if (automatic !== null) {
        await this.commitSelection(torrent, list, new Set(automatic), false);
        return;
      }
    }
    const { selected, needsPicker } = preselect(
      list,
      await this.trackCount(sources[0].musicAlbumId),
    );

    if (!needsPicker && sharing === 1) {
      const held = await this.isHeld(torrent.id);
      await this.applySelection(
        torrent.infoHash,
        list,
        new Set(selected),
        !held,
      );
      await this.prisma.mediaSource.updateMany({
        where: {
          id: { in: sources.map((source) => source.id) },
          status: 'PENDING',
        },
        data: { status: held ? 'PAUSED' : 'QUEUED' },
      });
      return;
    }
    // Spec 132, REQ-11
    for (const source of sources.filter((source) => source.autoAdded)) {
      await this.acquisition.unwind([source]);
      this.logger.log(
        `album ${source.musicAlbumId}: automatic torrent needs the file picker, falling back to YouTube`,
      );
      await this.fallback.fallBackToYoutube(source.musicAlbumId);
    }
    const remaining = await this.prisma.mediaSource.count({
      where: { musicTorrentId: torrent.id },
    });
    if (remaining === 0) return;
    await this.prisma.musicTorrent.updateMany({
      where: { id: torrent.id, awaitingFileSelection: false },
      data: { awaitingFileSelection: true },
    });
  }

  // Spec 131, REQ-4 REQ-11; Spec 132, REQ-3 REQ-7
  private async syncProgress(): Promise<void> {
    const started = await this.prisma.mediaSource.findMany({
      where: {
        musicAlbumId: { not: null },
        kind: { in: TORRENT_KINDS },
        status: { in: STARTED },
        musicTorrentId: { not: null },
      },
      select: {
        id: true,
        musicAlbumId: true,
        musicTorrentId: true,
        musicTorrent: { select: { infoHash: true } },
      },
    });
    if (started.length === 0) return;

    let live: Map<string, { state: SourceStatus; progress: number }>;
    try {
      const rows = await this.qbittorrent.info(undefined, 'music');
      live = new Map(
        rows.map((row) => [
          row.hash.toLowerCase(),
          { state: row.state, progress: row.progress },
        ]),
      );
    } catch (err) {
      this.logger.warn(
        `music torrents: live state unavailable: ${describeTorrentClientFailure(err)}`,
      );
      return;
    }

    const finished = new Set<number>();
    const resumed = new Set<string>();
    for (const source of started) {
      const hash = source.musicTorrent?.infoHash;
      if (!hash) continue;
      const torrent = live.get(hash.toLowerCase());
      if (!torrent) continue;
      if (
        torrent.state === 'PAUSED' &&
        torrent.progress < 1 &&
        !resumed.has(hash)
      ) {
        resumed.add(hash);
        try {
          await this.qbittorrent.start(hash);
        } catch (err) {
          this.logger.warn(
            `music torrent ${source.musicTorrentId}: resume failed: ${describeTorrentClientFailure(err)}`,
          );
        }
        continue;
      }
      if (torrent.progress >= 1 && torrent.state !== 'ERROR') {
        finished.add(source.musicTorrentId!);
        continue;
      }
      if (torrent.state !== 'DOWNLOADING') continue;
      const moved = await this.prisma.$transaction(async (tx) => {
        await tx.mediaSource.updateMany({
          where: { id: source.id, status: 'QUEUED' },
          data: { status: 'DOWNLOADING' },
        });
        const { count } = await tx.musicTrackDownload.updateMany({
          where: {
            mediaSourceId: source.id,
            discardedAt: null,
            status: 'QUEUED',
          },
          data: { status: 'DOWNLOADING' },
        });
        await tx.musicTrackDownload.updateMany({
          where: {
            mediaSourceId: source.id,
            discardedAt: null,
            status: 'DOWNLOADING',
          },
          data: { progress: torrent.progress },
        });
        return count;
      });
      if (moved > 0)
        await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId!);
    }
    for (const torrentId of finished) {
      try {
        this.logger.log(await this.completedTorrent(torrentId));
      } catch (err) {
        this.logger.error(
          `music torrent ${torrentId}: completion from the progress sync failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  // Spec 131, REQ-6
  private async applySelection(
    hash: string,
    list: TorrentClientFile[],
    selected: Set<string>,
    start: boolean,
  ): Promise<void> {
    const off = list
      .filter((file) => !selected.has(file.name))
      .map((file) => file.index);
    const on = list
      .filter((file) => selected.has(file.name) && file.priority === 0)
      .map((file) => file.index);
    await this.qbittorrent.setFilePriority(hash, off, 0);
    await this.qbittorrent.setFilePriority(hash, on, 1);
    if (start) await this.qbittorrent.start(hash);
  }

  // Spec 131, REQ-12; Spec 132, REQ-9
  private async isHeld(torrentId: number): Promise<boolean> {
    const paused = await this.prisma.musicTrackDownload.count({
      where: {
        discardedAt: null,
        status: 'PAUSED',
        // Spec 143, REQ-7
        relativePath: null,
        mediaSource: { musicTorrentId: torrentId },
      },
    });
    return paused > 0;
  }

  private async alreadyAttached(holder: {
    musicAlbumId: number | null;
    movieId: number | null;
    episodeId: number | null;
    seasonId: number | null;
  }) {
    if (holder.musicAlbumId !== null) {
      const album = await this.prisma.musicAlbum.findUnique({
        where: { id: holder.musicAlbumId },
        select: { title: true },
      });
      return i18nError.conflict(ERROR_KEYS.MAGNET_ALREADY_ATTACHED, {
        title: album?.title ?? '',
      });
    }
    if (holder.movieId !== null) {
      const movie = await this.prisma.movie.findUnique({
        where: { id: holder.movieId },
        select: { title: true },
      });
      return i18nError.conflict(ERROR_KEYS.MAGNET_ALREADY_ATTACHED, {
        title: movie?.title ?? '',
      });
    }
    if (holder.episodeId !== null) {
      const episode = await this.prisma.episode.findUnique({
        where: { id: holder.episodeId },
        select: {
          episodeNumber: true,
          season: {
            select: { seasonNumber: true, show: { select: { title: true } } },
          },
        },
      });
      return i18nError.conflict(ERROR_KEYS.MAGNET_ALREADY_ATTACHED, {
        title: episode ? episodeDisplayTitle(episode) : '',
      });
    }
    const season = await this.prisma.season.findUnique({
      where: { id: holder.seasonId ?? 0 },
      select: { seasonNumber: true, show: { select: { title: true } } },
    });
    return i18nError.conflict(ERROR_KEYS.MAGNET_ALREADY_ATTACHED_SEASON, {
      show: season?.show.title ?? '',
      number: season?.seasonNumber ?? 0,
    });
  }

  private async ownedAlbumNames(
    albumId: number,
    userId: string,
  ): Promise<{ artist: string; album: string }> {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { title: true, artistId: true },
    });
    if (!album) throw notAvailable();
    const artist = await this.prisma.musicArtist.findUnique({
      where: { id: album.artistId },
      select: { name: true },
    });
    return { artist: artist?.name ?? '', album: album.title };
  }

  // Spec 131, REQ-6; Spec 132, REQ-5
  private async ownedTorrentSource(
    sourceId: number,
    userId: string,
  ): Promise<{ source: TorrentSource; torrent: LiveTorrent }> {
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: sourceId },
      select: TORRENT_SOURCE_SELECT,
    });
    if (!source) throw notAvailable();
    if (source.musicAlbumId === null) throw selectionClosed();
    const owner = await this.prisma.userMusicAlbum.findUnique({
      where: { userId_albumId: { userId, albumId: source.musicAlbumId } },
      select: { userId: true },
    });
    if (!owner) throw notAvailable();
    const torrent = liveTorrent(source);
    if (!TORRENT_KINDS.includes(source.kind) || torrent === null)
      throw selectionClosed();
    return { source: toTorrentSource(source), torrent };
  }

  private trackCount(albumId: number): Promise<number> {
    return this.prisma.musicTrack.count({ where: { albumId } });
  }
}
