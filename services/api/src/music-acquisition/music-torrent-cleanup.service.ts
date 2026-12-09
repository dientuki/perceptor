import { Injectable, Logger } from '@nestjs/common';
import { SourceKind, SourceStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { QbittorrentClient } from '@/clients/torrent/client';
import { describeTorrentClientFailure } from '@/downloads/torrent-client-failure';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { ACTIVE_ROW_WHERE } from './music-source-activity';
import { MusicFilesService } from './music-files.service';
import {
  AssignableAlbum,
  assignFiles,
  FolderChoice,
  folderChoicesOf,
} from './torrent-assign';

export const MUSIC_TORRENT_KINDS: SourceKind[] = [
  'TORRENT_SEARCH',
  'TORRENT_FILE',
];

// Spec 131, REQ-8 REQ-9
export const SCAN_VERDICT_KEYS: string[] = [
  ERROR_KEYS.MUSIC_CUE_IMAGE_UNSUPPORTED,
  ERROR_KEYS.MUSIC_CUE_INVALID,
  ERROR_KEYS.MUSIC_TORRENT_NO_MATCH,
];

export function unmatchedList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : [];
}

// Spec 131, REQ-8; Spec 132, REQ-10
function isSettled(source: {
  status: SourceStatus;
  errorKey: string | null;
}): boolean {
  return (
    source.status === 'SCANNED' ||
    (source.status === 'ERROR' &&
      source.errorKey !== null &&
      SCAN_VERDICT_KEYS.includes(source.errorKey))
  );
}

// Spec 132, REQ-6 REQ-8 REQ-10
export function unclaimedFiles(
  sources: readonly { albumId: number; unmatched: readonly string[] }[],
  albums: readonly AssignableAlbum[],
  choices: readonly FolderChoice[] = [],
): string[] {
  const listed = [...new Set(sources.flatMap((source) => source.unmatched))];
  const assignment = assignFiles(listed, albums, choices);
  return listed.filter((path) => {
    const owner = assignment.get(path) ?? null;
    const holders = sources.filter((source) =>
      owner === null ? true : source.albumId === owner,
    );
    return (
      holders.length > 0 &&
      holders.every((source) => source.unmatched.includes(path))
    );
  });
}

export type FinishOutcome = { removedTorrent: boolean; deletedFolder: boolean };

const NOTHING: FinishOutcome = { removedTorrent: false, deletedFolder: false };

// Spec 131, REQ-8 REQ-12 NFR-2; Spec 095, REQ-15 REQ-16
@Injectable()
export class MusicTorrentCleanupService {
  private readonly logger = new Logger(MusicTorrentCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly qbittorrent: QbittorrentClient,
    private readonly files: MusicFilesService,
  ) {}

  // Spec 131, REQ-8 NFR-2
  async finishIfDone(mediaSourceId: number): Promise<FinishOutcome> {
    try {
      return await this.finish(mediaSourceId);
    } catch (err) {
      this.logger.error(
        `music torrent source ${mediaSourceId}: cleanup failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return NOTHING;
    }
  }

  private async finish(mediaSourceId: number): Promise<FinishOutcome> {
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: mediaSourceId },
      select: {
        id: true,
        kind: true,
        musicAlbumId: true,
        musicTorrent: {
          select: {
            id: true,
            infoHash: true,
            downloadPath: true,
            retiredAt: true,
            folderAlbums: true,
          },
        },
      },
    });
    // Spec 132, REQ-3 REQ-10
    const torrent = source?.musicTorrent ?? null;
    // Spec 147, REQ-5
    if (source && source.kind === 'LOCAL_FOLDER' && torrent === null)
      return this.finishUpload(source.id);
    if (!source || source.musicAlbumId === null || torrent === null)
      return NOTHING;
    if (!MUSIC_TORRENT_KINDS.includes(source.kind)) return NOTHING;
    const sharing = await this.prisma.mediaSource.findMany({
      where: { musicTorrentId: torrent.id, musicAlbumId: { not: null } },
      select: {
        id: true,
        status: true,
        errorKey: true,
        musicAlbumId: true,
        unmatchedFiles: true,
      },
    });
    if (!sharing.every(isSettled)) return NOTHING;
    const sourceIds = sharing.map((entry) => entry.id);

    const active = await this.prisma.musicTrackDownload.count({
      where: { mediaSourceId: { in: sourceIds }, ...ACTIVE_ROW_WHERE },
    });
    if (active > 0) return NOTHING;

    const live = torrent.infoHash !== null && torrent.retiredAt === null;
    if (live) {
      try {
        await this.qbittorrent.remove(torrent.infoHash!, false);
      } catch (err) {
        this.logger.warn(
          `music torrent ${torrent.id}: torrent not removed, folder kept: ${describeTorrentClientFailure(err)}`,
        );
        return NOTHING;
      }
      await this.prisma.musicTorrent.updateMany({
        where: { id: torrent.id, infoHash: torrent.infoHash },
        data: { infoHash: null, retiredAt: new Date() },
      });
    } else if (torrent.retiredAt === null) {
      return NOTHING;
    }

    const holdingFile = await this.prisma.musicTrackDownload.count({
      where: {
        mediaSourceId: { in: sourceIds },
        discardedAt: null,
        status: 'ERROR',
        relativePath: { not: null },
      },
    });
    const albums = await this.prisma.musicAlbum.findMany({
      where: { id: { in: sharing.map((entry) => entry.musicAlbumId!) } },
      select: { id: true, title: true },
    });
    const unclaimed = unclaimedFiles(
      sharing.map((entry) => ({
        albumId: entry.musicAlbumId!,
        unmatched: unmatchedList(entry.unmatchedFiles),
      })),
      albums,
      folderChoicesOf(torrent.folderAlbums),
    );
    const keep =
      sharing.some((entry) => entry.status !== 'SCANNED') ||
      holdingFile > 0 ||
      unclaimed.length > 0;
    if (keep) return { removedTorrent: live, deletedFolder: false };

    const deleted = await this.files.deleteFolder(torrent.downloadPath);
    if (!deleted)
      this.logger.error(
        `music torrent ${torrent.id}: folder ${torrent.downloadPath} left on disk`,
      );
    return { removedTorrent: live, deletedFolder: deleted };
  }

  // Spec 147, REQ-5
  private async finishUpload(mediaSourceId: number): Promise<FinishOutcome> {
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: mediaSourceId },
      select: {
        id: true,
        status: true,
        errorKey: true,
        downloadPath: true,
        unmatchedFiles: true,
      },
    });
    if (!source || source.downloadPath === null || !isSettled(source))
      return NOTHING;
    const active = await this.prisma.musicTrackDownload.count({
      where: { mediaSourceId, ...ACTIVE_ROW_WHERE },
    });
    if (active > 0) return NOTHING;
    const holdingFile = await this.prisma.musicTrackDownload.count({
      where: {
        mediaSourceId,
        discardedAt: null,
        status: 'ERROR',
        relativePath: { not: null },
      },
    });
    if (
      source.status !== 'SCANNED' ||
      holdingFile > 0 ||
      unmatchedList(source.unmatchedFiles).length > 0
    )
      return NOTHING;
    const deleted = await this.files.deleteFolder(source.downloadPath);
    if (!deleted)
      this.logger.error(
        `music upload source ${source.id}: folder ${source.downloadPath} left on disk`,
      );
    return { removedTorrent: false, deletedFolder: deleted };
  }
}
