import { Injectable, Logger } from '@nestjs/common';
import { MediaStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  MusicAcquisitionService,
  MusicSource,
} from './music-acquisition.service';
import { createCleanRun } from './clean-run';
import { ACTIVE_ROW_WHERE } from './music-source-activity';

// Spec 147, REQ-7
const BUSY_TRACK: MediaStatus[] = [
  'QUEUED',
  'DOWNLOADING',
  'ENCODING',
  'PAUSED',
  'DOWNLOADED',
];

export type ReplaceCounts = { files: number; inFlight: boolean };

export type ReplaceInput = {
  albumId: number;
  newSourceId: number;
  userId: string;
  rowStatus: 'QUEUED' | 'DOWNLOADING';
};

// Spec 147, REQ-6 REQ-8 REQ-11 REQ-12
@Injectable()
export class MusicReplaceService {
  private readonly logger = new Logger(MusicReplaceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly titleStatus: TitleStatusService,
    private readonly convertQueue: MusicConvertQueueService,
  ) {}

  // Spec 147, REQ-7
  async counts(albumId: number, trackIds?: number[]): Promise<ReplaceCounts> {
    const subset = trackIds === undefined ? {} : { id: { in: trackIds } };
    const files = await this.prisma.musicTrack.count({
      where: { albumId, filePath: { not: null }, ...subset },
    });
    const live = await this.prisma.musicTrackDownload.count({
      where: {
        ...ACTIVE_ROW_WHERE,
        mediaSource: { musicAlbumId: albumId },
        ...(trackIds === undefined ? {} : { trackId: { in: trackIds } }),
      },
    });
    const busy = await this.prisma.musicTrack.count({
      where: { albumId, status: { in: BUSY_TRACK }, ...subset },
    });
    return { files, inFlight: live > 0 || busy > 0 };
  }

  // Spec 147, REQ-7 REQ-10
  async assertAccepted(
    albumId: number,
    force: boolean,
    trackIds?: number[],
  ): Promise<void> {
    await this.acquisition.assertNotRetagging(this.prisma, albumId);
    await this.acquisition.assertNotCleaning(this.prisma, albumId);
    if (force) return;
    const { files, inFlight } = await this.counts(albumId, trackIds);
    if (files > 0 || inFlight) {
      throw i18nError.conflict(ERROR_KEYS.MUSIC_ALBUM_REPLACE_REQUIRED, {
        files,
        inFlight: inFlight ? 1 : 0,
      });
    }
  }

  // Spec 147, REQ-6 REQ-11 REQ-12
  async replace(input: ReplaceInput): Promise<void> {
    const { albumId, newSourceId, userId, rowStatus } = input;
    await this.acquisition.assertNotRetagging(this.prisma, albumId);
    await this.acquisition.assertNotCleaning(this.prisma, albumId);

    const others = await this.prisma.mediaSource.findMany({
      where: { musicAlbumId: albumId, id: { not: newSourceId } },
      select: { id: true, musicAlbumId: true, downloadPath: true },
    });
    await this.acquisition.unwind(others as MusicSource[]);

    const created = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      await this.acquisition.assertNotRetagging(tx, albumId);
      await this.acquisition.assertNotCleaning(tx, albumId);
      const tracks = await tx.musicTrack.findMany({
        where: { albumId },
        select: { id: true },
      });
      const live = await tx.musicTrackDownload.findMany({
        where: { mediaSourceId: newSourceId, discardedAt: null },
        select: { trackId: true },
      });
      const held = new Set(live.map((row) => row.trackId));
      for (const track of tracks) {
        if (held.has(track.id)) continue;
        await tx.musicTrackDownload.create({
          data: {
            mediaSourceId: newSourceId,
            trackId: track.id,
            status: rowStatus,
            progress: rowStatus === 'DOWNLOADING' ? 1 : 0,
          },
          select: { id: true },
        });
      }
      return createCleanRun(tx, {
        albumId,
        userId,
        trackIds: null,
        removeAfter: false,
        replaceSourceId: newSourceId,
        includeAdopted: true,
        switchAfter: false,
        switchTarget: null,
      });
    });

    if (created) {
      for (const id of created.itemIds) {
        if (!(await this.convertQueue.enqueueClean(id))) {
          this.logger.warn(
            `music clean item ${id}: not enqueued, the next worker boot retries it`,
          );
        }
      }
    }
    await this.titleStatus.recomputeMusicAlbum(albumId);
  }
}
