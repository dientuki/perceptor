import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Dirent } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { SettingsService } from '@/settings/settings.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { ownedAlbumWhere } from '@/music/ownership';
import { toMusicAlbum } from '@/music/rows';
import { ALBUM_GENRE_INCLUDE } from '@/music/rows';
import { MusicAlbum } from '@/music/entities/music-album.entity';
import { MusicAcquisitionService } from './music-acquisition.service';
import { MusicFilesService } from './music-files.service';
import { MusicReplaceService } from './music-replace.service';
import { MusicAlbumDiscCounts } from './entities/music-album-disc-counts.entity';
import { MusicAlbumUploadSession } from './entities/music-album-upload-session.entity';
import { openMusicSessionWhere } from './music-upload-session';
import { isAudioPath, isCuePath } from './torrent-files';

const UPLOAD_FOLDER = 'imports';

// Spec 147, REQ-4 REQ-12 REQ-13
@Injectable()
export class MusicUploadService {
  private readonly logger = new Logger(MusicUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly settings: SettingsService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly files: MusicFilesService,
    private readonly replacer: MusicReplaceService,
    private readonly convertQueue: MusicConvertQueueService,
  ) {}

  // Spec 147, REQ-12 REQ-13
  async start(
    albumId: number,
    // Spec 172, REQ-1
    discNumber: number | null,
    force: boolean,
    userId: string,
  ): Promise<MusicAlbumUploadSession> {
    await this.capabilities.assertMusicEnabled();
    await this.assertOwned(albumId, userId);
    if (discNumber === null) {
      await this.replacer.assertAccepted(albumId, force);
    } else {
      const trackIds = await this.discTrackIds(albumId, discNumber);
      await this.assertDiscGates(albumId);
      await this.replacer.assertAccepted(albumId, force, trackIds);
    }

    const config = await this.settings.getMap();
    const downloadPath = join(
      config.path_downloads ?? '.',
      UPLOAD_FOLDER,
      randomUUID(),
    );
    const opened = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      const open = await tx.mediaSource.findFirst({
        where: {
          musicAlbumId: albumId,
          // Spec 170, REQ-5
          musicTrackId: null,
          // Spec 172, REQ-10
          musicDiscNumber: discNumber,
          kind: 'LOCAL_FOLDER',
          status: 'PENDING',
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      if (open) return { id: open.id, created: false };
      const source = await tx.mediaSource.create({
        data: {
          kind: 'LOCAL_FOLDER',
          status: 'PENDING',
          musicAlbumId: albumId,
          musicDiscNumber: discNumber,
          downloadPath,
        },
        select: { id: true },
      });
      return { id: source.id, created: true };
    });

    if (opened.created) {
      try {
        await mkdir(await this.files.sourceDir(downloadPath), {
          recursive: true,
        });
      } catch (err) {
        await this.prisma.mediaSource.deleteMany({ where: { id: opened.id } });
        throw err;
      }
    }
    // Spec 157, REQ-3
    if (opened.created) this.acquisition.prioritizeEnrichment(albumId);
    return { mediaSourceId: opened.id, albumId, discNumber };
  }

  // Spec 147, REQ-5 REQ-6 REQ-10 REQ-12
  async finish(mediaSourceId: number, userId: string): Promise<MusicAlbum> {
    await this.capabilities.assertMusicEnabled();
    const session = await this.prisma.mediaSource.findFirst({
      where: openMusicSessionWhere(mediaSourceId, userId),
      select: {
        id: true,
        musicAlbumId: true,
        downloadPath: true,
        musicDiscNumber: true,
      },
    });
    if (!session || session.musicAlbumId === null || !session.downloadPath) {
      throw i18nError.conflict(ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN);
    }
    const albumId = session.musicAlbumId;
    // Spec 172, REQ-5 REQ-11 REQ-12
    const discNumber = session.musicDiscNumber;
    const discTrackIds =
      discNumber === null
        ? undefined
        : await this.discTrackIds(albumId, discNumber);
    if (discTrackIds === undefined) {
      await this.acquisition.assertNotRetagging(this.prisma, albumId);
      await this.acquisition.assertNotCleaning(this.prisma, albumId);
    } else {
      await this.assertDiscGates(albumId);
      await this.replacer.assertAccepted(albumId, true, discTrackIds);
    }

    const folder = await this.files.sourceDir(session.downloadPath);
    const entries = await readdir(folder, { withFileTypes: true }).catch(
      (): Dirent[] => [],
    );
    const uploaded = entries.filter(
      (entry) =>
        entry.isFile() && (isAudioPath(entry.name) || isCuePath(entry.name)),
    );
    if (uploaded.length === 0) {
      throw i18nError.badRequest(ERROR_KEYS.UPLOAD_SESSION_EMPTY);
    }

    const { count } = await this.prisma.mediaSource.updateMany({
      where: { id: mediaSourceId, status: 'PENDING' },
      data: { status: 'READY', scanStartedAt: null, scanOrphanCount: 0 },
    });
    if (count === 0)
      throw i18nError.conflict(ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN);

    try {
      await this.replacer.replace({
        albumId,
        newSourceId: mediaSourceId,
        userId,
        rowStatus: 'DOWNLOADING',
        trackIds: discTrackIds,
      });
    } catch (err) {
      await this.prisma.mediaSource.updateMany({
        where: { id: mediaSourceId, status: 'READY' },
        data: { status: 'PENDING' },
      });
      throw err;
    }

    if (!(await this.convertQueue.enqueueScan(mediaSourceId))) {
      this.logger.warn(
        `music upload source ${mediaSourceId}: scan not enqueued, the next api boot retries it`,
      );
    }
    return toMusicAlbum(
      await this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: albumId },
        include: ALBUM_GENRE_INCLUDE,
      }),
    );
  }

  // Spec 172, REQ-3 REQ-10
  async discCounts(
    albumId: number,
    userId: string,
  ): Promise<MusicAlbumDiscCounts[]> {
    const owned = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!owned) return [];
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId },
      select: { id: true, discNumber: true },
    });
    const byDisc = new Map<number, number[]>();
    for (const track of tracks) {
      byDisc.set(track.discNumber, [
        ...(byDisc.get(track.discNumber) ?? []),
        track.id,
      ]);
    }
    const sessions = await this.prisma.mediaSource.findMany({
      where: {
        musicAlbumId: albumId,
        musicDiscNumber: { not: null },
        kind: 'LOCAL_FOLDER',
        status: 'PENDING',
      },
      select: { id: true, musicDiscNumber: true },
      orderBy: { id: 'asc' },
    });
    const result: MusicAlbumDiscCounts[] = [];
    for (const disc of [...byDisc.keys()].sort((a, b) => a - b)) {
      const counts = await this.replacer.counts(albumId, byDisc.get(disc));
      result.push({
        discNumber: disc,
        libraryFileCount: counts.files,
        acquisitionInFlight: counts.inFlight,
        openUploadSessionId:
          sessions.find((session) => session.musicDiscNumber === disc)?.id ??
          null,
      });
    }
    return result;
  }

  // Spec 172, REQ-12
  private async discTrackIds(
    albumId: number,
    discNumber: number,
  ): Promise<number[]> {
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId, discNumber },
      select: { id: true },
    });
    if (tracks.length === 0) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND);
    }
    return tracks.map((track) => track.id);
  }

  // Spec 172, REQ-11
  private async assertDiscGates(albumId: number): Promise<void> {
    await this.acquisition.assertNoActiveTorrent(this.prisma, albumId);
    await this.acquisition.assertNoOpenAlbumUpload(this.prisma, albumId);
  }

  private async assertOwned(albumId: number, userId: string): Promise<void> {
    const album = await this.prisma.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(userId) },
      select: { id: true },
    });
    if (!album) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
  }
}
