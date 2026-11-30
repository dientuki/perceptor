import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { MediaStatus, Prisma, SourceStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { SettingsService } from '@/settings/settings.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { deriveMusicTrackStatus } from '@/pipeline-status/music-status';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { Download } from '@/downloads/entities/download.entity';
import { heldArtistWhere, ownedAlbumWhere } from '@/music/ownership';
import { toMusicTrack } from '@/music/rows';
import { MusicTrack } from '@/music/entities/music-track.entity';
import { MusicTrackCandidate } from './entities/music-track-candidate.entity';
import { parseYoutubeVideoId, youtubeWatchUrl } from './youtube-link';
import { toMusicDownload } from './music-download.projection';
import { MusicFilesService, musicSourceFolder } from './music-files.service';
import { MusicLibraryPathsService } from './music-library-paths.service';

type Tx = Prisma.TransactionClient;

export const MUSIC_SOURCE_KIND = 'YOUTUBE_MUSIC' as const;
export const HOLD_KEYS: string[] = [
  ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
  ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES,
];
export const WAITING_STATUSES: SourceStatus[] = ['PENDING', 'QUEUED'];

const ACQUIRABLE: MediaStatus[] = ['MISSING', 'ERROR'];
const STOPPABLE: SourceStatus[] = ['PENDING', 'QUEUED', 'DOWNLOADING'];
const UNFINISHED: SourceStatus[] = ['PENDING', 'QUEUED', 'DOWNLOADING', 'PAUSED'];
const MATCHED_STATUSES: MediaStatus[] = ['DOWNLOADING', 'ENCODING', 'DOWNLOADED', 'ERROR'];
const CONVERT_IN_PLACE: string[] = [ERROR_KEYS.MUSIC_CONVERT_FAILED, ERROR_KEYS.MUSIC_CONVERT_INTERRUPTED];
const FILE_IN_PLACE: string[] = [ERROR_KEYS.MUSIC_FILE_FAILED, ERROR_KEYS.MUSIC_FILE_INTERRUPTED];

type ConversionRow = {
  id: number;
  status: SourceStatus;
  relativePath: string | null;
  convertedAt: Date | null;
  convertStartedAt: Date | null;
  fileStartedAt: Date | null;
  filedAt: Date | null;
};

const CONVERSION_SELECT = {
  id: true,
  status: true,
  relativePath: true,
  convertedAt: true,
  convertStartedAt: true,
  fileStartedAt: true,
  filedAt: true,
} as const;

const pendingConversion = (row: ConversionRow) =>
  row.status === 'READY' && row.convertedAt === null && row.relativePath !== null;

const pendingFiling = (row: ConversionRow) =>
  row.status === 'READY' && row.convertedAt !== null && row.filedAt === null;

function notAvailable() {
  return i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
}

function sourceNotFound(id: number) {
  return i18nError.notFound(ERROR_KEYS.SOURCE_NOT_FOUND, { id });
}

type MusicSource = { id: number; musicAlbumId: number; downloadPath: string | null };

type Acquisition = { sourceId: number | null; created: number[] };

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
  ) {}

  async acquireAlbum(albumId: number, userId: string): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    await this.assertOwnedAlbum(albumId, userId);
    await this.adoptHeld(albumId, null);
    const { sourceId } = await this.acquire(albumId, null, true);
    return this.download(sourceId!, userId);
  }

  async acquireTrack(trackId: number, userId: string): Promise<Download> {
    await this.capabilities.assertMusicEnabled();
    const track = await this.ownedTrack(trackId, userId);
    await this.adoptHeld(track.albumId, [trackId]);
    const { sourceId } = await this.acquire(track.albumId, [trackId], true);
    return this.download(sourceId!, userId);
  }

  async acquireArtist(artistId: number, userId: string): Promise<Download[]> {
    await this.capabilities.assertMusicEnabled();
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
      await this.adoptHeld(album.id, null);
      const { sourceId, created } = await this.acquire(album.id, null, false);
      if (sourceId !== null && created.length > 0) {
        downloads.push(await this.download(sourceId, userId));
      }
    }
    return downloads;
  }

  async candidates(trackId: number, userId: string): Promise<MusicTrackCandidate[]> {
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

  // Spec 126, REQ-6
  async setYoutube(trackId: number, youtube: string, userId: string): Promise<MusicTrack> {
    await this.capabilities.assertMusicEnabled();
    const track = await this.ownedTrack(trackId, userId);
    const videoId = parseYoutubeVideoId(youtube);
    if (videoId === null) throw i18nError.badRequest(ERROR_KEYS.MUSIC_INVALID_YOUTUBE_LINK);

    const candidateCount = await this.prisma.musicTrackCandidate.count({ where: { trackId } });
    const matched =
      track.youtubeVideoId !== null || candidateCount > 0 || MATCHED_STATUSES.includes(track.status);
    if (!matched) throw i18nError.badRequest(ERROR_KEYS.MUSIC_NOT_MATCHED_YET);

    const { superseded, rowId } = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, track.albumId);
      const sourceId = await this.findOrCreateSource(tx, track.albumId);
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
      await tx.musicTrack.update({
        where: { id: trackId },
        data: { youtubeVideoId: videoId, youtubeChosenByUser: true },
      });
      const row = await tx.musicTrackDownload.create({
        data: { mediaSourceId: sourceId, trackId, status: 'QUEUED', videoId },
        select: { id: true },
      });
      return { superseded: live, rowId: row.id };
    });

    for (const old of superseded) {
      await this.stopRow(old.id, old.status);
      await this.stopConversion(old);
      await this.stopFiling(old);
    }
    await this.queue.enqueue(rowId);
    await this.titleStatus.recomputeMusicTrack(trackId);

    return toMusicTrack(await this.prisma.musicTrack.findUniqueOrThrow({ where: { id: trackId } }));
  }

  // Spec 126, REQ-13
  async releaseHold(): Promise<number> {
    const held = await this.prisma.musicTrackDownload.findMany({
      where: { status: 'PAUSED', discardedAt: null, errorKey: { in: HOLD_KEYS } },
      select: { id: true, trackId: true, mediaSourceId: true },
    });
    if (held.length === 0) return 0;

    await this.prisma.$transaction(async (tx) => {
      await tx.musicTrackDownload.updateMany({
        where: { id: { in: held.map((row) => row.id) }, status: 'PAUSED', errorKey: { in: HOLD_KEYS } },
        data: { status: 'QUEUED', errorKey: null },
      });
      await tx.mediaSource.updateMany({
        where: { id: { in: [...new Set(held.map((row) => row.mediaSourceId))] } },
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

  // Spec 126, REQ-7
  async downloadsForMusic(userId: string): Promise<Download[]> {
    const sources = await this.prisma.mediaSource.findMany({
      where: { kind: MUSIC_SOURCE_KIND, musicAlbumId: { not: null } },
      select: { id: true },
      orderBy: { id: 'desc' },
    });
    return this.project(
      sources.map((source) => source.id),
      userId,
    );
  }

  // Spec 126, REQ-8
  async isMusicSource(sourceId: number): Promise<boolean> {
    const source = await this.prisma.mediaSource.findFirst({
      where: { id: sourceId, kind: MUSIC_SOURCE_KIND },
      select: { id: true },
    });
    return source !== null;
  }

  // Spec 126, REQ-8
  async stop(sourceId: number, userId: string): Promise<Download> {
    const source = await this.ownedSource(sourceId, userId);
    const stopped = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      const rows = await tx.musicTrackDownload.findMany({
        where: { mediaSourceId: source.id, discardedAt: null, status: { in: STOPPABLE } },
        select: { id: true, status: true },
      });
      if (rows.length > 0) {
        await tx.musicTrackDownload.updateMany({
          where: { id: { in: rows.map((row) => row.id) }, status: { in: STOPPABLE }, discardedAt: null },
          data: { status: 'PAUSED', progress: 0 },
        });
      }
      return rows;
    });
    for (const row of stopped) {
      await this.stopRow(row.id, row.status);
    }
    await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId);
    return this.download(source.id, userId);
  }

  // Spec 126, REQ-8 REQ-11 REQ-13
  async start(sourceId: number, userId: string): Promise<Download> {
    const source = await this.ownedSource(sourceId, userId);
    const { musicEnabled } = await this.capabilities.read();
    if (!musicEnabled) return this.download(source.id, userId);

    await this.releaseHold();
    const resumed = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      const rows = await tx.musicTrackDownload.findMany({
        where: { mediaSourceId: source.id, discardedAt: null, status: 'PAUSED' },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      if (rows.length > 0) {
        await tx.musicTrackDownload.updateMany({
          where: { id: { in: rows.map((row) => row.id) }, status: 'PAUSED', discardedAt: null },
          data: { status: 'QUEUED', errorKey: null, progress: 0 },
        });
      }
      await tx.mediaSource.updateMany({ where: { id: source.id }, data: { errorKey: null } });
      return rows;
    });
    for (const row of resumed) {
      await this.queue.enqueue(row.id);
    }
    await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId);
    return this.download(source.id, userId);
  }

  // Spec 126, REQ-8 REQ-11
  async delete(sourceId: number, userId: string): Promise<boolean> {
    const source = await this.ownedSource(sourceId, userId);
    await this.unwind([source]);
    return true;
  }

  // Spec 126, REQ-10
  async unwindForAlbums(albumIds: number[]): Promise<void> {
    if (albumIds.length === 0) return;
    const sources = await this.prisma.mediaSource.findMany({
      where: { kind: MUSIC_SOURCE_KIND, musicAlbumId: { in: albumIds } },
      select: { id: true, musicAlbumId: true, downloadPath: true },
    });
    await this.unwind(sources as MusicSource[]);
  }

  // Spec 126, REQ-4 REQ-8; Spec 127, REQ-10 REQ-13; Spec 128, REQ-13 AC-9
  async retry(id: number, userId: string): Promise<Download> {
    const { source } = await this.ownedRow(id, userId);
    if (await this.retryFiling(id, source)) return this.download(source.id, userId);
    if (await this.retryConversion(id, source)) return this.download(source.id, userId);
    await this.capabilities.assertMusicEnabled();

    const created = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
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
        await tx.musicTrack.update({ where: { id: track.id }, data: { youtubeVideoId: null } });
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

    await this.stopRow(discarded.id, discarded.status);
    await this.stopConversion(discarded);
    await this.stopFiling(discarded);
    await this.deleteTrackFiles(discarded.trackId);
    await this.titleStatus.recomputeMusicTrack(discarded.trackId);
    return this.download(source.id, userId);
  }

  // Spec 126, REQ-9
  async assertEditionUnlocked(albumId: number): Promise<void> {
    if (await this.hasSource(this.prisma, albumId)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_EDITION_LOCKED);
    }
  }

  // Spec 126, REQ-9
  async lockEdition(tx: Tx, albumId: number): Promise<void> {
    await this.lockAlbum(tx, albumId);
    if (await this.hasSource(tx, albumId)) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_EDITION_LOCKED);
    }
  }

  private async hasSource(client: Tx | PrismaService, albumId: number): Promise<boolean> {
    const source = await client.mediaSource.findFirst({
      where: { musicAlbumId: albumId, kind: MUSIC_SOURCE_KIND },
      select: { id: true },
    });
    return source !== null;
  }

  // Spec 126, REQ-8 REQ-10 NFR-6; Spec 127, REQ-11 AC-7; Spec 128, REQ-14 AC-14
  private async unwind(sources: MusicSource[]): Promise<void> {
    if (sources.length === 0) return;
    const rows = await this.prisma.musicTrackDownload.findMany({
      where: {
        mediaSourceId: { in: sources.map((source) => source.id) },
        OR: [
          { status: { in: UNFINISHED } },
          { status: 'READY', convertedAt: null },
          { status: 'READY', convertedAt: { not: null }, filedAt: null },
        ],
      },
      select: CONVERSION_SELECT,
    });
    for (const row of rows) {
      if (pendingFiling(row)) await this.cancelFiling(row);
      else if (row.status === 'READY') await this.cancelConversion(row);
      else if (row.status === 'DOWNLOADING') await this.queue.publishCancel(row.id);
      else await this.queue.withdraw(row.id);
    }

    for (const source of sources) {
      if (source.downloadPath && !(await this.files.deleteFolder(source.downloadPath))) {
        this.logger.error(`music source ${source.id}: folder ${source.downloadPath} left on disk`);
      }
      await this.prisma.mediaSource.delete({ where: { id: source.id } });
      await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId);
    }
  }

  // Spec 126, REQ-6 REQ-8 NFR-6
  private async deleteTrackFiles(trackId: number): Promise<void> {
    const rows = await this.prisma.musicTrackDownload.findMany({
      where: { trackId, discardedAt: { not: null }, relativePath: { not: null } },
      select: { id: true, relativePath: true },
    });
    const cleared: number[] = [];
    for (const row of rows) {
      try {
        if (await this.files.deleteFile(row.relativePath!)) cleared.push(row.id);
      } catch (err) {
        this.logger.error(
          `could not delete music file of download ${row.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    if (cleared.length > 0) {
      await this.prisma.musicTrackDownload.updateMany({
        where: { id: { in: cleared } },
        data: { relativePath: null, audioContainer: null, audioCodec: null, audioBitrateKbps: null, durationMs: null },
      });
    }
  }

  private async project(sourceIds: number[], userId: string): Promise<Download[]> {
    if (sourceIds.length === 0) return [];
    const sources = await this.prisma.mediaSource.findMany({
      where: { id: { in: sourceIds }, kind: MUSIC_SOURCE_KIND, musicAlbumId: { not: null } },
      select: { id: true, errorKey: true, musicAlbumId: true },
    });
    const albumIds = [...new Set(sources.map((source) => source.musicAlbumId!))];
    const [albums, tracks, rows, owners, settings] = await Promise.all([
      this.prisma.musicAlbum.findMany({
        where: { id: { in: albumIds } },
        select: { id: true, title: true, status: true, artistId: true },
      }),
      this.prisma.musicTrack.findMany({
        where: { albumId: { in: albumIds } },
        select: { id: true, albumId: true, discNumber: true, position: true, title: true },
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
        },
      }),
      this.prisma.userMusicAlbum.findMany({
        where: { userId, albumId: { in: albumIds } },
        select: { albumId: true },
      }),
      this.settings.getMap(),
    ]);
    const artists = await this.prisma.musicArtist.findMany({
      where: { id: { in: [...new Set(albums.map((album) => album.artistId))] } },
      select: { id: true, name: true },
    });

    const albumById = new Map(albums.map((album) => [album.id, album]));
    const artistName = new Map(artists.map((artist) => [artist.id, artist.name]));
    const owned = new Set(owners.map((owner) => owner.albumId));
    const order = new Map(sourceIds.map((id, index) => [id, index]));

    return sources
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      .flatMap((source) => {
        const album = albumById.get(source.musicAlbumId!);
        if (!album) return [];
        return [
          toMusicDownload({
            source,
            album,
            artistName: artistName.get(album.artistId) ?? '',
            tracks: tracks.filter((track) => track.albumId === album.id),
            rows: rows.filter((row) => row.mediaSourceId === source.id),
            owned: owned.has(album.id),
            compressionEnabled: settings['compression_enabled'] !== 'false',
          }),
        ];
      });
  }

  // Spec 126, REQ-2
  private async acquire(albumId: number, trackIds: number[] | null, always: boolean): Promise<Acquisition> {
    const outcome = await this.prisma.$transaction(async (tx): Promise<Acquisition> => {
      await this.lockAlbum(tx, albumId);
      const tracks = await tx.musicTrack.findMany({
        where: trackIds === null ? { albumId } : { albumId, id: { in: trackIds } },
        select: { id: true, youtubeChosenByUser: true, youtubeVideoId: true, filePath: true },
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
        if (existing || !always) return { sourceId: existing?.id ?? null, created: [] };
        return { sourceId: await this.createSource(tx, albumId), created: [] };
      }
      const sourceId = existing?.id ?? (await this.createSource(tx, albumId));

      const wantedIds = new Set(wanted.map((track) => track.id));
      const failed = rows.filter((row) => row.discardedAt === null && wantedIds.has(row.trackId));
      if (failed.length > 0) {
        await tx.musicTrackDownload.updateMany({
          where: { id: { in: failed.map((row) => row.id) } },
          data: { discardedAt: new Date() },
        });
      }
      const autoMatched = wanted.filter((track) => !track.youtubeChosenByUser).map((track) => track.id);
      if (autoMatched.length > 0) {
        await tx.musicTrack.updateMany({
          where: { id: { in: autoMatched } },
          data: { youtubeVideoId: null },
        });
      }

      const created: number[] = [];
      for (const track of wanted) {
        const row = await tx.musicTrackDownload.create({
          data: {
            mediaSourceId: sourceId,
            trackId: track.id,
            status: 'QUEUED',
            videoId: track.youtubeChosenByUser ? track.youtubeVideoId : null,
          },
          select: { id: true },
        });
        created.push(row.id);
      }
      return { sourceId, created };
    });

    await this.releaseHold();
    for (const id of outcome.created) {
      await this.queue.enqueue(id);
    }
    if (outcome.sourceId !== null) {
      await this.titleStatus.recomputeMusicAlbum(albumId);
    }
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

  // Spec 126, REQ-2 REQ-9
  private async lockAlbum(tx: Tx, albumId: number): Promise<void> {
    await tx.$queryRaw`SELECT id FROM music_albums WHERE id = ${albumId} FOR UPDATE`;
  }

  private async stopRow(id: number, status: SourceStatus): Promise<void> {
    try {
      if (status === 'DOWNLOADING') await this.queue.publishCancel(id);
      else if (WAITING_STATUSES.includes(status)) await this.queue.withdraw(id);
    } catch (err) {
      this.logger.warn(
        `could not stop music track download ${id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Spec 127, REQ-11
  private async cancelConversion(row: ConversionRow): Promise<void> {
    if (row.convertStartedAt !== null) await this.convertQueue.publishCancel(row.id);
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
    await this.files.deleteConvertScratch(row.relativePath!);
  }

  // Spec 128, REQ-14
  private async cancelFiling(row: ConversionRow): Promise<void> {
    if (row.fileStartedAt !== null) await this.convertQueue.publishCancel(row.id);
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
        data: { status: 'READY', errorKey: null, retryable: false, fileStartedAt: null, fileOrphanCount: 0 },
      });
      return row.trackId;
    });
    if (trackId === null) return false;

    if (!(await this.convertQueue.enqueueFiling(id))) {
      this.logger.warn(`music track download ${id}: filing not enqueued, the next api boot retries it`);
    }
    await this.titleStatus.recomputeMusicTrack(trackId);
    return true;
  }

  // Spec 128, REQ-10 AC-8
  private async adoptHeld(albumId: number, trackIds: number[] | null): Promise<void> {
    const candidates = await this.prisma.musicTrack.findMany({
      where: {
        albumId,
        filePath: null,
        status: { in: ACQUIRABLE },
        ...(trackIds === null ? {} : { id: { in: trackIds } }),
      },
      select: { id: true, albumId: true, discNumber: true, position: true, title: true },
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
        const { count } = await tx.musicTrack.updateMany({ where: { id: trackId, filePath: null }, data: { filePath } });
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
    if (adopted.length > 0) this.logger.log(`album ${albumId}: adopted ${adopted.length} track(s) already in the library`);
  }

  // Spec 127, REQ-10 REQ-13
  private async retryConversion(id: number, source: MusicSource): Promise<boolean> {
    const trackId = await this.prisma.$transaction(async (tx) => {
      await this.lockAlbum(tx, source.musicAlbumId);
      const row = await tx.musicTrackDownload.findUnique({ where: { id } });
      if (!row || row.discardedAt !== null) throw sourceNotFound(id);
      const inPlace =
        row.status === 'ERROR' &&
        row.retryable &&
        row.relativePath !== null &&
        row.errorKey !== null &&
        CONVERT_IN_PLACE.includes(row.errorKey);
      if (!inPlace) return null;

      await tx.musicTrackDownload.updateMany({
        where: { id, status: 'ERROR', discardedAt: null },
        data: {
          status: 'READY',
          errorKey: null,
          retryable: false,
          convertedAt: null,
          convertStartedAt: null,
          convertOrphanCount: 0,
        },
      });
      return row.trackId;
    });
    if (trackId === null) return false;

    if (!(await this.convertQueue.enqueue(id))) {
      this.logger.warn(`music track download ${id}: conversion not enqueued, the next api boot retries it`);
    }
    await this.titleStatus.recomputeMusicTrack(trackId);
    return true;
  }

  // Spec 126, REQ-8
  private async ownedSource(sourceId: number, userId: string, errorId = sourceId): Promise<MusicSource> {
    const source = await this.prisma.mediaSource.findFirst({
      where: { id: sourceId, kind: MUSIC_SOURCE_KIND },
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
  private async ownedRow(id: number, userId: string): Promise<{ source: MusicSource }> {
    const row = await this.prisma.musicTrackDownload.findUnique({
      where: { id },
      select: { mediaSourceId: true, discardedAt: true },
    });
    if (!row || row.discardedAt !== null) throw sourceNotFound(id);
    return { source: await this.ownedSource(row.mediaSourceId, userId, id) };
  }

  private async assertOwnedAlbum(albumId: number, userId: string): Promise<void> {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!album) throw notAvailable();
  }

  private async ownedTrack(trackId: number, userId: string) {
    const track = await this.prisma.musicTrack.findUnique({ where: { id: trackId } });
    if (!track) throw notAvailable();
    await this.assertOwnedAlbum(track.albumId, userId);
    return track;
  }
}
