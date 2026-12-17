import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { SettingsService } from '@/settings/settings.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { UploadTicketsService } from '@/uploads/upload-tickets.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicAcquisitionService } from './music-acquisition.service';
import { MusicFilesService } from './music-files.service';
import { MusicTrackUploadSession } from './entities/music-track-upload-session.entity';
import { openMusicTrackSessionWhere } from './music-upload-session';
import { readyRowData } from './ready-row';
import {
  createTrackReplaceRun,
  enqueueTrackReplaceItems,
} from './music-track-replace';

const UPLOAD_FOLDER = 'imports';

// Spec 170, REQ-5 REQ-6 REQ-8 REQ-9 REQ-12
@Injectable()
export class MusicTrackUploadService {
  private readonly logger = new Logger(MusicTrackUploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly settings: SettingsService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly files: MusicFilesService,
    private readonly titleStatus: TitleStatusService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly tickets: UploadTicketsService,
  ) {}

  // Spec 170, REQ-5 REQ-10 REQ-11 REQ-12
  async start(
    trackId: number,
    force: boolean,
    userId: string,
  ): Promise<MusicTrackUploadSession> {
    await this.capabilities.assertMusicEnabled();
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: trackId },
      select: { id: true, albumId: true, discNumber: true },
    });
    if (!track) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    await this.acquisition.assertOwnedAlbum(track.albumId, userId);

    const config = await this.settings.getMap();
    const downloadPath = join(
      config.path_downloads ?? '.',
      UPLOAD_FOLDER,
      randomUUID(),
    );
    const opened = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, track.albumId);
      await this.acquisition.assertNoActiveTorrent(tx, track.albumId);
      await this.acquisition.assertNotRetagging(tx, track.albumId);
      // Spec 172, REQ-10 REQ-16
      await this.acquisition.assertNotCleaning(
        tx,
        track.albumId,
        track.discNumber,
      );
      await this.acquisition.assertDiscFree(
        tx,
        track.albumId,
        track.discNumber,
      );
      await this.acquisition.assertNoOpenAlbumUpload(tx, track.albumId);
      const held = await tx.musicTrack.findUnique({
        where: { id: trackId },
        select: { filePath: true },
      });
      if (held?.filePath != null && !force) {
        throw i18nError.conflict(ERROR_KEYS.MUSIC_TRACK_REPLACE_REQUIRED);
      }
      const stale = await tx.mediaSource.findMany({
        where: {
          musicTrackId: trackId,
          kind: 'LOCAL_FOLDER',
          status: 'PENDING',
        },
        select: { id: true, downloadPath: true },
      });
      if (stale.length > 0) {
        await tx.mediaSource.deleteMany({
          where: { id: { in: stale.map((source) => source.id) } },
        });
      }
      const source = await tx.mediaSource.create({
        data: {
          kind: 'LOCAL_FOLDER',
          status: 'PENDING',
          musicAlbumId: track.albumId,
          musicTrackId: trackId,
          downloadPath,
        },
        select: { id: true },
      });
      return { id: source.id, stale };
    });

    for (const old of opened.stale) {
      if (!old.downloadPath) continue;
      await this.files
        .deleteFolder(old.downloadPath)
        .catch((err) =>
          this.logger.warn(
            `could not remove the folder of superseded upload ${old.id}: ${String(err)}`,
          ),
        );
    }
    try {
      await mkdir(await this.files.sourceDir(downloadPath), {
        recursive: true,
      });
    } catch (err) {
      await this.prisma.mediaSource.deleteMany({ where: { id: opened.id } });
      throw err;
    }
    const ticket = await this.tickets.mint(
      userId,
      { mediaSourceId: opened.id },
      force,
    );
    return {
      mediaSourceId: opened.id,
      trackId,
      token: ticket.token,
      expiresAt: ticket.expiresAt,
    };
  }

  // Spec 170, REQ-6 REQ-8 REQ-9
  async close(
    mediaSourceId: number,
    uploadId: string,
    fileName: string,
    userId: string,
  ): Promise<void> {
    const session = await this.prisma.mediaSource.findFirst({
      where: openMusicTrackSessionWhere(mediaSourceId, userId),
      select: {
        id: true,
        musicAlbumId: true,
        musicTrackId: true,
        downloadPath: true,
      },
    });
    if (
      !session ||
      session.musicAlbumId === null ||
      session.musicTrackId === null ||
      !session.downloadPath
    ) {
      throw i18nError.conflict(ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN);
    }
    const albumId = session.musicAlbumId;
    const trackId = session.musicTrackId;
    const downloadPath = session.downloadPath;

    const { count } = await this.prisma.mediaSource.updateMany({
      where: { id: mediaSourceId, status: 'PENDING' },
      data: { status: 'READY', scanStartedAt: null, scanOrphanCount: 0 },
    });
    if (count === 0)
      throw i18nError.conflict(ERROR_KEYS.UPLOAD_SESSION_NOT_OPEN);

    let closed;
    try {
      const authorised = await this.tickets.isReplaceAuthorised(uploadId);
      const storedPath = await this.files.resolveInSource(
        downloadPath,
        fileName,
      );
      closed = await this.prisma.$transaction(async (tx) => {
        await this.acquisition.lockAlbum(tx, albumId);
        await this.acquisition.assertNoActiveTorrent(tx, albumId);
        await this.acquisition.assertNotRetagging(tx, albumId);
        const held = await tx.musicTrack.findUnique({
          where: { id: trackId },
          select: { filePath: true, discNumber: true },
        });
        // Spec 172, REQ-16
        await this.acquisition.assertNotCleaning(tx, albumId, held?.discNumber);
        if (held) {
          await this.acquisition.assertDiscFree(tx, albumId, held.discNumber);
        }
        const replacing = held?.filePath != null;
        if (replacing && !authorised) {
          throw i18nError.conflict(ERROR_KEYS.MUSIC_TRACK_REPLACE_REQUIRED);
        }
        const superseded = await this.acquisition.supersedeTrackRows(
          tx,
          trackId,
        );
        const row = await tx.musicTrackDownload.create({
          data: {
            mediaSourceId,
            trackId,
            ...readyRowData({
              downloadPath,
              storedPath,
              relativePath: fileName,
              codec: null,
              durationMs: null,
            }),
          },
          select: { id: true },
        });
        const cleanRun = replacing
          ? await createTrackReplaceRun(tx, {
              albumId,
              trackId,
              userId,
              replaceSourceId: mediaSourceId,
            })
          : null;
        return { superseded, rowId: row.id, cleanRun };
      });
    } catch (err) {
      await this.prisma.mediaSource.updateMany({
        where: { id: mediaSourceId, status: 'READY' },
        data: { status: 'PENDING' },
      });
      throw err;
    }

    await this.acquisition.settleSupersededRows(closed.superseded);
    if (closed.cleanRun) {
      // Spec 170, REQ-9
      await enqueueTrackReplaceItems(
        this.convertQueue,
        closed.cleanRun,
        this.logger,
      );
    } else if (!(await this.convertQueue.enqueue(closed.rowId))) {
      this.logger.warn(
        `music track upload row ${closed.rowId}: conversion not enqueued, the next api boot retries it`,
      );
    }
    await this.titleStatus.recomputeMusicTrack(trackId);
  }
}
