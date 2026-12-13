import { Injectable, Logger } from '@nestjs/common';
import { Prisma, YoutubePlaylistRead } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { MusicReportsService } from '@/music-acquisition/music-reports.service';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  YoutubePlaylistReadDetails,
  YoutubePlaylistReadInput,
  YoutubeVideoReadInput,
  YoutubePlaylistReadKind,
} from './entities/youtube-playlist-read.entity';

export const MAX_YOUTUBE_PLAYLIST_ENTRIES = 100;

const BLOCKED_KEYS: string[] = [
  ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED,
  ERROR_KEYS.MUSIC_YOUTUBE_BLOCKED_WITH_COOKIES,
];

export interface YoutubeReadHandler {
  apply(
    read: YoutubePlaylistRead,
    report: YoutubePlaylistReadInput,
  ): Promise<void>;
  applyVideo?(
    read: YoutubePlaylistRead,
    video: YoutubeVideoReadInput,
  ): Promise<void>;
  failed?(read: YoutubePlaylistRead, errorKey: string): Promise<void>;
}

export interface YoutubeReadScope {
  playlistId?: number;
  albumId?: number;
  discNumber?: number;
  forceAccepted?: boolean;
}

// Spec 161, REQ-3 REQ-14 REQ-15
@Injectable()
export class YoutubePlaylistReadService {
  private readonly logger = new Logger(YoutubePlaylistReadService.name);
  private readonly handlers = new Map<
    YoutubePlaylistReadKind,
    YoutubeReadHandler
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: MusicQueueService,
    private readonly reports: MusicReportsService,
  ) {}

  registerHandler(
    kind: YoutubePlaylistReadKind,
    handler: YoutubeReadHandler,
  ): void {
    this.handlers.set(kind, handler);
  }

  async create(
    userId: string,
    reference: string,
    kind: YoutubePlaylistReadKind,
    scope: YoutubeReadScope = {},
  ): Promise<YoutubePlaylistRead> {
    const row = await this.prisma.youtubePlaylistRead.create({
      data: {
        userId,
        youtubeReference: reference,
        kind,
        playlistId: scope.playlistId ?? null,
        albumId: scope.albumId ?? null,
        discNumber: scope.discNumber ?? null,
        forceAccepted: scope.forceAccepted ?? false,
      },
    });
    await this.queue.enqueueRead(row.id);
    return row;
  }

  async cancel(id: number): Promise<void> {
    await this.prisma.youtubePlaylistRead.deleteMany({ where: { id } });
    await this.queue.withdrawRead(id);
  }

  async details(id: number): Promise<YoutubePlaylistReadDetails> {
    const row = await this.prisma.youtubePlaylistRead.findUnique({
      where: { id },
    });
    if (!row || row.state !== 'READING') throw gone();
    return {
      id: row.id,
      youtubeReference: row.youtubeReference,
      kind: row.kind,
      maxEntries: MAX_YOUTUBE_PLAYLIST_ENTRIES,
    };
  }

  async report(
    id: number,
    playlist: YoutubePlaylistReadInput,
  ): Promise<boolean> {
    const row = await this.prisma.youtubePlaylistRead.findUnique({
      where: { id },
    });
    if (!row) throw gone();
    if (row.state !== 'READING') return true;
    const handler = this.handlers.get(row.kind);
    if (!handler) {
      this.logger.warn(`read ${id}: no handler for kind ${row.kind}`);
      await this.fail(id, ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
      return true;
    }
    await handler.apply(row, playlist);
    return true;
  }

  // Spec 162, REQ-3
  async reportVideo(
    id: number,
    video: YoutubeVideoReadInput,
  ): Promise<boolean> {
    const row = await this.prisma.youtubePlaylistRead.findUnique({
      where: { id },
    });
    if (!row) throw gone();
    if (row.state !== 'READING') return true;
    const handler = this.handlers.get(row.kind);
    if (!handler?.applyVideo) {
      this.logger.warn(`read ${id}: no video handler for kind ${row.kind}`);
      await this.fail(id, ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
      return true;
    }
    await handler.applyVideo(row, video);
    return true;
  }

  async reportFailed(id: number, errorKey: string): Promise<boolean> {
    const row = await this.prisma.youtubePlaylistRead.findUnique({
      where: { id },
    });
    if (!row) throw gone();
    if (row.state !== 'READING') return true;
    if (BLOCKED_KEYS.includes(errorKey)) {
      await this.reports.blockedRead(errorKey);
      return true;
    }
    const stored =
      errorKey === ERROR_KEYS.MUSIC_PLAYLIST_NOT_FOUND
        ? errorKey
        : ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE;
    if (await this.fail(id, stored)) {
      await this.handlers.get(row.kind)?.failed?.(row, stored);
    }
    return true;
  }

  async fail(
    id: number,
    errorKey: string,
    errorParams?: Prisma.InputJsonValue,
  ): Promise<boolean> {
    const { count } = await this.prisma.youtubePlaylistRead.updateMany({
      where: { id, state: 'READING' },
      data: {
        state: 'FAILED',
        errorKey,
        errorParams: errorParams ?? Prisma.DbNull,
      },
    });
    return count > 0;
  }

  async complete(
    id: number,
    data: { albumId?: number; replacedCount?: number } = {},
  ): Promise<boolean> {
    const { count } = await this.prisma.youtubePlaylistRead.updateMany({
      where: { id, state: 'READING' },
      data: { state: 'DONE', ...data },
    });
    return count > 0;
  }
}

function gone() {
  return i18nError.gone(ERROR_KEYS.MUSIC_DOWNLOAD_GONE);
}
