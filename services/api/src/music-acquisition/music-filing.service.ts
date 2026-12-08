import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { posix } from 'node:path';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaRootsService } from '@/media-roots/media-roots.service';
import { MediaServerService } from '@/media-server/media-server.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { SettingsService } from '@/settings/settings.service';
import {
  DEFAULT_MUSIC_COVER_SIZE,
  DEFAULT_MUSIC_GENRES_MAX,
  SETTINGS_CATALOG,
} from '@/settings/settings.catalog';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicFileDetails } from './entities/music-file-details.entity';
import { MusicFileTags } from './entities/music-file-tags.entity';
import { MusicFilesService } from './music-files.service';
import { MusicTorrentCleanupService } from './music-torrent-cleanup.service';
import { MusicCoverService } from './music-cover.service';
import { MusicLibraryPathsService } from './music-library-paths.service';
import { isVariousArtists } from './library-path';
import { musicProvenance } from './provenance';

const LIBRARY = 'library';
const PENDING_FILING = {
  status: 'READY',
  convertedAt: { not: null },
  filedAt: null,
  discardedAt: null,
} as const;
const ORPHAN_ALLOWANCE = 1;
const IN_FLIGHT = ['QUEUED', 'DOWNLOADING', 'ENCODING', 'DOWNLOADED'];

type Row = {
  id: number;
  mediaSourceId: number;
  trackId: number;
  cueTrackNumber?: number | null;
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

type Track = {
  id: number;
  albumId: number;
  recordingMbid: string | null;
  discNumber: number;
  position: number;
  title: string;
  isrcs: unknown;
  artistCredit: string | null;
  artistMbids: unknown;
  filePath: string | null;
};

type Album = {
  id: number;
  artistId: number;
  mbid: string | null;
  editionMbid: string | null;
  title: string;
  firstReleaseDate: string | null;
};

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}

const awaitingFiling = (row: Row) =>
  row.status === 'READY' &&
  row.convertedAt !== null &&
  row.filedAt === null &&
  row.relativePath !== null;

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === 'string' && item !== '',
      )
    : [];
}

function yearOf(date: string | null): number | null {
  const match = date ? /^(\d{4})/.exec(date) : null;
  return match ? Number(match[1]) : null;
}

// Spec 138, REQ-1 REQ-6 REQ-10
function intSetting(
  map: Record<string, string>,
  key: 'music_cover_size' | 'music_genres_max',
  fallback: number,
): number {
  const raw = map[key];
  if (raw === undefined || !/^\d+$/.test(raw.trim())) return fallback;
  const value = Number(raw.trim());
  const { min, max } = SETTINGS_CATALOG[key];
  if (
    (min !== undefined && value < min) ||
    (max !== undefined && value > max)
  )
    return fallback;
  return value;
}

// Spec 138, REQ-8
function topGenres(
  rows: { name: string; votes: number }[],
  max: number,
): string[] {
  return [...rows]
    .sort(
      (a, b) =>
        b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    )
    .slice(0, max)
    .map((row) => row.name);
}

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
  ) {}

  // Spec 128, NFR-9
  onApplicationBootstrap() {
    void this.backfill().catch((err) =>
      this.logger.warn(`music filing backfill failed: ${reason(err)}`),
    );
  }

  // Spec 128, NFR-9
  async backfill(): Promise<number> {
    const rows = await this.prisma.musicTrackDownload.findMany({
      where: {
        ...PENDING_FILING,
        fileStartedAt: null,
        relativePath: { not: null },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    let enqueued = 0;
    for (const row of rows) {
      if (await this.convertQueue.enqueueFiling(row.id)) enqueued += 1;
    }
    if (rows.length > 0)
      this.logger.log(
        `music filing backfill: ${enqueued}/${rows.length} enqueued`,
      );
    return enqueued;
  }

  // Spec 128, NFR-4 AC-11
  async reconcileOrphans(): Promise<number> {
    const orphaned = await this.prisma.musicTrackDownload.findMany({
      where: { ...PENDING_FILING, fileStartedAt: { not: null } },
      select: {
        id: true,
        mediaSourceId: true,
        trackId: true,
        fileOrphanCount: true,
      },
    });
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
    const album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: track.albumId },
    });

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

    const settings = await this.settings.getMap();
    const coverSize = intSetting(
      settings,
      'music_cover_size',
      DEFAULT_MUSIC_COVER_SIZE,
    );
    const genresMax = intSetting(
      settings,
      'music_genres_max',
      DEFAULT_MUSIC_GENRES_MAX,
    );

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
      tags: await this.tags(track, album, row, genresMax),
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

    const recorded = await this.prisma.$transaction(async (tx) => {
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
        data: { filePath },
      });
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
    return true;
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
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId },
      select: { id: true, status: true },
    });
    if (tracks.some((track) => IN_FLIGHT.includes(track.status))) return;

    await this.cover.drop(albumId);
    if (!notify) return;

    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: { libraryFolder: true },
    });
    if (!album?.libraryFolder) return;
    try {
      const folder = await this.roots.resolveFromRoot(
        LIBRARY,
        album.libraryFolder,
      );
      this.logger.log(
        `album ${albumId}: notifying the media server about ${album.libraryFolder}`,
      );
      await this.mediaServer.notifyCreated(folder);
    } catch (err) {
      this.logger.error(
        `album ${albumId}: media server not notified: ${reason(err)}`,
      );
    }
  }

  // Spec 128, REQ-7 REQ-8 REQ-12 NFR-6
  private async tags(
    track: Track,
    album: Album,
    row: Row,
    genresMax: number,
  ): Promise<MusicFileTags> {
    const artist = await this.prisma.musicArtist.findUniqueOrThrow({
      where: { id: album.artistId },
      select: { id: true, mbid: true, name: true },
    });
    const siblings = await this.prisma.musicTrack.findMany({
      where: { albumId: album.id },
      select: { discNumber: true },
    });
    const discTotal = Math.max(
      track.discNumber,
      ...siblings.map((sibling) => sibling.discNumber),
    );
    const trackTotal = Math.max(
      track.position,
      siblings.filter((sibling) => sibling.discNumber === track.discNumber)
        .length,
    );
    const artistMbids = strings(track.artistMbids);
    // Spec 136, REQ-1 REQ-6 NFR-1
    const source = await this.prisma.mediaSource.findUnique({
      where: { id: row.mediaSourceId },
      select: { kind: true, releaseTitle: true },
    });
    const provenance = musicProvenance({
      ...row,
      kind: source?.kind ?? '',
      releaseTitle: source?.releaseTitle ?? null,
    });

    return {
      title: track.title,
      artist: track.artistCredit || artist.name,
      albumArtist: artist.name,
      album: album.title,
      trackNumber: track.position,
      trackTotal,
      discNumber: track.discNumber,
      discTotal,
      year: yearOf(album.firstReleaseDate),
      genres: await this.genres(album.id, artist.id, genresMax),
      isrc: strings(track.isrcs)[0] ?? null,
      compilation: isVariousArtists(artist.mbid),
      recordingMbid: track.recordingMbid,
      releaseMbid: album.editionMbid,
      releaseGroupMbid: album.mbid,
      // Spec 140, REQ-16
      artistMbids:
        artistMbids.length > 0 ? artistMbids : artist.mbid === null ? [] : [artist.mbid],
      albumArtistMbid: artist.mbid,
      ...provenance,
    };
  }

  // Spec 128, REQ-8
  private async genres(
    albumId: number,
    artistId: number,
    max: number,
  ): Promise<string[]> {
    const albumGenres = await this.prisma.musicAlbumGenre.findMany({
      where: { albumId },
      select: { genreId: true, votes: true },
    });
    const votes =
      albumGenres.length > 0
        ? albumGenres
        : await this.prisma.musicArtistGenre.findMany({
            where: { artistId },
            select: { genreId: true, votes: true },
          });
    if (votes.length === 0) return [];
    const names = await this.prisma.musicGenre.findMany({
      where: { id: { in: votes.map((row) => row.genreId) } },
      select: { id: true, name: true },
    });
    const nameOf = new Map(names.map((genre) => [genre.id, genre.name]));
    return topGenres(
      votes.flatMap((row) => {
        const name = nameOf.get(row.genreId);
        return name ? [{ name, votes: row.votes }] : [];
      }),
      max,
    );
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
