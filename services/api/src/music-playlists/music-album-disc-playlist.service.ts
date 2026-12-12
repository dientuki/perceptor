import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Prisma, YoutubePlaylistRead } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicConvertQueueService } from '@/queue/music-convert-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { MusicReplaceService } from '@/music-acquisition/music-replace.service';
import { createCleanRun } from '@/music-acquisition/clean-run';
import { ownedAlbumWhere } from '@/music/ownership';
import { MESSAGES_EN } from '@/i18n/messages.en';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  YoutubePlaylistReadService,
  YoutubeReadHandler,
} from './youtube-playlist-read.service';
import { YoutubePlaylistReadInput } from './entities/youtube-playlist-read.entity';
import { MusicAlbumDiscYoutubePlaylist } from './entities/music-album-disc-youtube-playlist.entity';
import { requireYoutubePlaylistReference } from './youtube-playlist-reference';

type Pair = { trackId: number; videoId: string };

type DiscReplaceTarget = {
  discReplace: { discNumber: number; pairs: Pair[] };
};

function errorKeyOf(error: unknown): string | null {
  const key = (error as { response?: { i18n?: { key?: string } } }).response
    ?.i18n?.key;
  return typeof key === 'string' ? key : null;
}

function parseTarget(value: unknown): Pair[] | null {
  const pairs = (value as DiscReplaceTarget | null)?.discReplace?.pairs;
  if (!Array.isArray(pairs)) return null;
  const valid = pairs.every(
    (pair) =>
      typeof pair?.trackId === 'number' && typeof pair?.videoId === 'string',
  );
  return valid ? pairs : null;
}

function youtubeUrlOf(reference: string): string {
  return reference.startsWith('MPREb_')
    ? `https://music.youtube.com/browse/${reference}`
    : `https://www.youtube.com/playlist?list=${reference}`;
}

function render(key: string, params: Record<string, unknown> | null): string {
  const template = MESSAGES_EN[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    params && params[name] !== undefined ? String(params[name]) : match,
  );
}

// Spec 161, REQ-16 REQ-17 REQ-18
@Injectable()
export class MusicAlbumDiscPlaylistService
  implements YoutubeReadHandler, OnApplicationBootstrap
{
  private readonly logger = new Logger(MusicAlbumDiscPlaylistService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly reads: YoutubePlaylistReadService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly replacer: MusicReplaceService,
    private readonly convertQueue: MusicConvertQueueService,
    private readonly titleStatus: TitleStatusService,
  ) {
    this.reads.registerHandler('DISC', this);
  }

  // Spec 161, REQ-17
  onApplicationBootstrap(): void {
    void this.recoverPending().catch((err: unknown) => {
      this.logger.error(
        `pending disc replaces not recovered: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  }

  // Spec 161, REQ-18
  async list(albumId: number): Promise<MusicAlbumDiscYoutubePlaylist[]> {
    const rows = await this.prisma.youtubePlaylistRead.findMany({
      where: { albumId, kind: 'DISC' },
      orderBy: { id: 'asc' },
    });
    const latest = new Map<number, YoutubePlaylistRead>();
    for (const row of rows) {
      if (row.discNumber !== null) latest.set(row.discNumber, row);
    }
    return [...latest.values()]
      .sort((a, b) => (a.discNumber ?? 0) - (b.discNumber ?? 0))
      .map((row) => this.view(row));
  }

  // Spec 161, REQ-16 REQ-17
  async set(
    albumId: number,
    discNumber: number,
    url: string,
    force: boolean,
    userId: string,
  ): Promise<MusicAlbumDiscYoutubePlaylist> {
    await this.capabilities.assertMusicEnabled();
    await this.acquisition.assertOwnedAlbum(albumId, userId);
    const parsed = requireYoutubePlaylistReference(url);
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId, discNumber },
      select: { id: true },
    });
    if (tracks.length === 0) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND);
    }
    await this.acquisition.assertNoActiveTorrent(this.prisma, albumId);
    await this.replacer.assertAccepted(
      albumId,
      force,
      tracks.map((track) => track.id),
    );

    const earlier = await this.prisma.youtubePlaylistRead.findMany({
      where: { albumId, discNumber, kind: 'DISC' },
      select: { id: true },
    });
    for (const old of earlier) await this.reads.cancel(old.id);
    const read = await this.reads.create(userId, parsed.reference, 'DISC', {
      albumId,
      discNumber,
    });
    return this.view(read);
  }

  // Spec 161, REQ-17 NFR-5
  async apply(
    read: YoutubePlaylistRead,
    report: YoutubePlaylistReadInput,
  ): Promise<void> {
    const { albumId, discNumber } = read;
    if (albumId === null || discNumber === null) {
      await this.reads.fail(read.id, ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
      return;
    }
    const open = await this.prisma.musicAlbumClean.count({
      where: { discReplaceReadId: read.id },
    });
    if (open > 0) return;

    try {
      await this.assertGates(this.prisma, read, albumId);
    } catch (error) {
      await this.failWith(read.id, error);
      return;
    }

    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId, discNumber },
      select: { id: true },
      orderBy: { position: 'asc' },
    });
    if (tracks.length === 0) {
      await this.reads.fail(read.id, ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND);
      return;
    }
    const entries = [...report.entries].sort((a, b) => a.position - b.position);
    if (report.truncated || entries.length !== tracks.length) {
      await this.reads.fail(
        read.id,
        ERROR_KEYS.MUSIC_YOUTUBE_DISC_TRACK_COUNT_MISMATCH,
        { entries: entries.length, tracks: tracks.length },
      );
      return;
    }
    // An unavailable or hidden video has no id to pair, and a disc playlist skips nothing.
    if (entries.some((entry) => entry.videoId === '')) {
      await this.reads.fail(read.id, ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
      return;
    }
    const pairs: Pair[] = tracks.map((track, index) => ({
      trackId: track.id,
      videoId: entries[index].videoId,
    }));

    let outcome: {
      superseded: Awaited<ReturnType<MusicAcquisitionService['discardLiveRows']>>;
      cleanItems: number[];
      written: boolean;
    };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        await this.acquisition.lockAlbum(tx, albumId);
        await this.assertGates(tx, read, albumId);
        const trackIds = pairs.map((pair) => pair.trackId);
        const superseded = await this.acquisition.discardLiveRows(tx, trackIds);
        const target: DiscReplaceTarget = { discReplace: { discNumber, pairs } };
        const created = await createCleanRun(tx, {
          albumId,
          userId: read.userId,
          trackIds,
          removeAfter: false,
          replaceSourceId: null,
          includeAdopted: true,
          switchAfter: false,
          switchTarget: target,
          discReplaceReadId: read.id,
        });
        if (created) {
          return { superseded, cleanItems: created.itemIds, written: false };
        }
        const written = await this.writePairs(tx, read.id, pairs);
        if (!written) throw new AlreadySettled();
        return { superseded, cleanItems: [], written: true };
      });
    } catch (error) {
      if (error instanceof AlreadySettled) return;
      await this.failWith(read.id, error);
      return;
    }

    await this.acquisition.stopSuperseded(outcome.superseded);
    for (const id of outcome.cleanItems) {
      if (!(await this.convertQueue.enqueueClean(id))) {
        this.logger.warn(
          `music clean item ${id}: not enqueued, the next worker boot retries it`,
        );
      }
    }
    await this.titleStatus.recomputeMusicAlbum(albumId);
    if (outcome.written) await this.acquireDisc(read, pairs);
  }

  // Spec 161, REQ-17 NFR-2
  async applyCompletedClean(cleanId: number): Promise<void> {
    const run = await this.prisma.musicAlbumClean.findUnique({
      where: { id: cleanId },
      select: {
        albumId: true,
        failed: true,
        discReplaceReadId: true,
        switchTarget: true,
      },
    });
    if (!run || run.discReplaceReadId === null || run.switchTarget === null) {
      return;
    }
    const readId = run.discReplaceReadId;
    const pairs = parseTarget(run.switchTarget);
    const claimed = await this.claim(cleanId);
    if (!claimed) return;
    const read = await this.prisma.youtubePlaylistRead.findUnique({
      where: { id: readId },
    });
    if (!read || read.state !== 'READING') return;

    if (run.failed > 0 || pairs === null) {
      await this.reads.fail(
        readId,
        ERROR_KEYS.MUSIC_YOUTUBE_DISC_REPLACE_CLEAN_FAILED,
      );
      return;
    }
    try {
      await this.assertGates(this.prisma, read, run.albumId);
    } catch (error) {
      await this.failWith(readId, error);
      return;
    }
    const written = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, run.albumId);
      return this.writePairs(tx, readId, pairs);
    });
    if (written) await this.acquireDisc(read, pairs);
  }

  // Spec 161, REQ-17 NFR-2
  async recoverPending(): Promise<void> {
    const runs = await this.prisma.musicAlbumClean.findMany({
      where: {
        status: 'COMPLETED',
        discReplaceReadId: { not: null },
        switchTarget: { not: Prisma.DbNull },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    for (const run of runs) await this.applyCompletedClean(run.id);
  }

  private async claim(cleanId: number): Promise<boolean> {
    const { count } = await this.prisma.musicAlbumClean.updateMany({
      where: {
        id: cleanId,
        discReplaceReadId: { not: null },
        switchTarget: { not: Prisma.DbNull },
      },
      data: { switchTarget: Prisma.DbNull },
    });
    return count > 0;
  }

  private async writePairs(
    tx: Prisma.TransactionClient,
    readId: number,
    pairs: Pair[],
  ): Promise<boolean> {
    const { count } = await tx.youtubePlaylistRead.updateMany({
      where: { id: readId, state: 'READING' },
      data: { state: 'DONE', replacedCount: pairs.length },
    });
    if (count === 0) return false;
    for (const pair of pairs) {
      await tx.musicTrack.update({
        where: { id: pair.trackId },
        data: {
          youtubeVideoId: pair.videoId,
          youtubeChosenByUser: true,
          youtubeFromPlaylist: false,
        },
      });
    }
    return true;
  }

  private async acquireDisc(
    read: YoutubePlaylistRead,
    pairs: Pair[],
  ): Promise<void> {
    if (read.albumId === null) return;
    try {
      await this.acquisition.acquireTracks(
        read.albumId,
        pairs.map((pair) => pair.trackId),
        read.userId,
      );
    } catch (error) {
      this.logger.error(
        `album ${read.albumId} disc ${read.discNumber}: videos written, acquisition refused: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  private async assertGates(
    client: Prisma.TransactionClient | PrismaService,
    read: YoutubePlaylistRead,
    albumId: number,
  ): Promise<void> {
    const owned = await client.musicAlbum.findFirst({
      where: { id: albumId, ...ownedAlbumWhere(read.userId) },
      select: { id: true },
    });
    if (!owned) throw i18nError.notFound(ERROR_KEYS.MUSIC_NOT_AVAILABLE);
    await this.acquisition.assertNoActiveTorrent(client, albumId);
    await this.acquisition.assertNotRetagging(client, albumId);
    await this.acquisition.assertNotCleaning(client, albumId);
  }

  private async failWith(readId: number, error: unknown): Promise<void> {
    const key = errorKeyOf(error);
    if (key === null) {
      this.logger.error(
        `disc playlist read ${readId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      await this.reads.fail(readId, ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
      return;
    }
    await this.reads.fail(readId, key);
  }

  private view(row: YoutubePlaylistRead): MusicAlbumDiscYoutubePlaylist {
    const params = (row.errorParams ?? null) as Record<string, unknown> | null;
    return {
      discNumber: row.discNumber ?? 0,
      youtubePlaylistId: row.youtubeReference,
      youtubeUrl: youtubeUrlOf(row.youtubeReference),
      state: row.state,
      replacedCount: row.replacedCount,
      lastError:
        row.errorKey === null
          ? null
          : {
              stage: 'DOWNLOAD',
              key: row.errorKey,
              params: params === null ? null : JSON.stringify(params),
              message: render(row.errorKey, params),
            },
      createdAt: row.createdAt,
    };
  }
}

class AlreadySettled extends Error {}
