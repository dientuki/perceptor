import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Prisma, SourceStatus } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicQueueService } from '@/queue/music-queue.service';
import { TitleStatusService } from '@/title-status/title-status.service';
import { IndexerService, MUSIC_CATEGORIES } from '@/indexer/indexer.service';
import { rankMusicResults } from '@/indexer/music-ranking';
import { MusicTorrentResult } from '@/indexer/entities/music-torrent-result.entity';
import {
  ACTIVE_ROW_WHERE,
  MUSIC_SOURCE_KIND,
  MusicAcquisitionService,
} from './music-acquisition.service';
import type { MusicTorrentService } from './music-torrent.service';

type Tx = Prisma.TransactionClient;

type MatchRow = {
  id: number;
  mediaSourceId: number;
  status: SourceStatus;
  videoId: string | null;
};

// Spec 131, REQ-10
export const MUSIC_TORRENT_ATTACHER = 'MUSIC_TORRENT_ATTACHER';

// Spec 131, REQ-10 NFR-6
export const STALE_DECISION_MS = 15 * 60 * 1000;

const RESUMABLE: SourceStatus[] = ['QUEUED', 'DOWNLOADING'];

const matchOnlyRows = (albumId: number) => ({
  matchOnly: true,
  discardedAt: null,
  mediaSource: { musicAlbumId: albumId, kind: MUSIC_SOURCE_KIND },
});

const isWaiting = (row: MatchRow) =>
  row.videoId === null && row.status !== 'ERROR';

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// Spec 131, REQ-10 REQ-14 NFR-6
@Injectable()
export class MusicFallbackService {
  private readonly logger = new Logger(MusicFallbackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly indexer: IndexerService,
    private readonly queue: MusicQueueService,
    private readonly titleStatus: TitleStatusService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly moduleRef: ModuleRef,
  ) {}

  // Spec 131, REQ-10
  async onMatchResolved(albumId: number): Promise<void> {
    const decision = await this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      // Spec 144, REQ-12
      await this.acquisition.assertNotRetagging(tx, albumId);
      await this.acquisition.assertNotCleaning(tx, albumId);
      const rows = (await tx.musicTrackDownload.findMany({
        where: matchOnlyRows(albumId),
        select: { id: true, mediaSourceId: true, status: true, videoId: true },
      })) as MatchRow[];
      if (rows.length === 0 || rows.some(isWaiting)) return null;

      const { count } = await tx.musicAlbum.updateMany({
        where: { id: albumId, torrentFallbackAt: null },
        data: { torrentFallbackAt: new Date() },
      });
      if (count === 0) return null;

      const gaps = rows.some((row) => row.videoId === null);
      if (
        !gaps ||
        (await this.userActed(tx, albumId)) ||
        !(await this.searchAllowed())
      ) {
        return {
          search: false as const,
          enqueue: await this.convertInPlace(tx, albumId),
        };
      }
      return { search: true as const, enqueue: [] };
    });
    if (decision === null) return;
    if (!decision.search) {
      await this.enqueueConverted(albumId, decision.enqueue);
      return;
    }

    const pick = await this.bestRelease(albumId);
    if (pick === null) {
      const enqueue = await this.relock(albumId, (tx) =>
        this.convertInPlace(tx, albumId),
      );
      this.logger.log(
        `album ${albumId}: no torrent qualifies, downloading ${enqueue.length} matched track(s) from YouTube`,
      );
      await this.enqueueConverted(albumId, enqueue);
      return;
    }
    // Spec 132, REQ-11 AC-13
    if (await this.backsLiveTorrent(pick.infoHash)) {
      const enqueue = await this.relock(albumId, (tx) =>
        this.convertInPlace(tx, albumId),
      );
      this.logger.log(
        `album ${albumId}: best torrent "${pick.title ?? pick.id}" already backs another album's download, downloading ${enqueue.length} matched track(s) from YouTube`,
      );
      await this.enqueueConverted(albumId, enqueue);
      return;
    }
    await this.takeTorrent(albumId, pick);
  }

  // Spec 131, REQ-6 REQ-10
  async fallBackToYoutube(albumId: number): Promise<void> {
    const { sourceId, created } =
      await this.acquisition.acquireFromStoredMatches(albumId);
    if (sourceId === null) {
      this.logger.log(
        `album ${albumId}: YouTube fallback skipped, the album already has a source or nothing to acquire`,
      );
      return;
    }
    this.logger.log(
      `album ${albumId}: falling back to YouTube for ${created.length} matched track(s)`,
    );
  }

  // Spec 131, REQ-10
  async sweep(now: Date = new Date()): Promise<void> {
    const rows = await this.prisma.musicTrackDownload.findMany({
      where: {
        matchOnly: true,
        discardedAt: null,
        mediaSource: { kind: MUSIC_SOURCE_KIND },
      },
      select: { mediaSourceId: true },
    });
    if (rows.length === 0) return;
    const sources = await this.prisma.mediaSource.findMany({
      where: { id: { in: [...new Set(rows.map((row) => row.mediaSourceId))] } },
      select: { musicAlbumId: true },
    });
    const albumIds = [
      ...new Set(
        sources.flatMap((source) =>
          source.musicAlbumId === null ? [] : [source.musicAlbumId],
        ),
      ),
    ];
    for (const albumId of albumIds) {
      try {
        const album = await this.prisma.musicAlbum.findUnique({
          where: { id: albumId },
          select: { torrentFallbackAt: true },
        });
        if (!album) continue;
        if (album.torrentFallbackAt === null) {
          await this.onMatchResolved(albumId);
        } else if (
          now.getTime() - album.torrentFallbackAt.getTime() >=
          STALE_DECISION_MS
        ) {
          const enqueue = await this.relock(albumId, (tx) =>
            this.convertInPlace(tx, albumId),
          );
          if (enqueue.length > 0) {
            this.logger.warn(
              `album ${albumId}: torrent fallback decision never finished, downloading from YouTube`,
            );
          }
          await this.enqueueConverted(albumId, enqueue);
        }
      } catch (err) {
        this.logger.error(
          `album ${albumId}: torrent fallback sweep failed: ${message(err)}`,
        );
      }
    }
  }

  private async takeTorrent(
    albumId: number,
    pick: MusicTorrentResult,
  ): Promise<void> {
    const claimed = await this.relock(albumId, async (tx) => {
      const rows = (await tx.musicTrackDownload.findMany({
        where: matchOnlyRows(albumId),
        select: { id: true, mediaSourceId: true, status: true, videoId: true },
      })) as MatchRow[];
      if (rows.length === 0)
        return { outcome: 'gone' as const, enqueue: [], sourceIds: [] };
      if (await this.userActed(tx, albumId)) {
        return {
          outcome: 'user' as const,
          enqueue: await this.convertInPlace(tx, albumId),
          sourceIds: [],
        };
      }
      await tx.musicTrackDownload.updateMany({
        where: { id: { in: rows.map((row) => row.id) }, discardedAt: null },
        data: { discardedAt: new Date() },
      });
      return {
        outcome: 'claimed' as const,
        enqueue: [],
        sourceIds: [...new Set(rows.map((row) => row.mediaSourceId))],
      };
    });

    if (claimed.outcome === 'gone') {
      this.logger.log(
        `album ${albumId}: match phase ended by a user action, torrent fallback dropped`,
      );
      return;
    }
    if (claimed.outcome === 'user') {
      this.logger.log(
        `album ${albumId}: a user acquired from the album during the indexer search, torrent fallback dropped`,
      );
      await this.enqueueConverted(albumId, claimed.enqueue);
      return;
    }

    try {
      await this.withdrawMatchSources(claimed.sourceIds);
      await this.torrents().attach(albumId, {
        kind: 'TORRENT_SEARCH',
        infoHash: pick.infoHash,
        urls: pick.items
          .map((item) => item.downloadUrl)
          .filter(
            (url): url is string => typeof url === 'string' && url.length > 0,
          ),
        releaseTitle: pick.title,
        force: false,
        autoAdded: true,
      });
      this.logger.log(
        `album ${albumId}: YouTube Music lacks part of it, added torrent "${pick.title ?? pick.id}"`,
      );
    } catch (err) {
      this.logger.warn(
        `album ${albumId}: automatic torrent not added (${message(err)}), falling back to YouTube`,
      );
      await this.titleStatus.recomputeMusicAlbum(albumId);
      await this.fallBackToYoutube(albumId);
    }
  }

  private async withdrawMatchSources(sourceIds: number[]): Promise<void> {
    for (const sourceId of sourceIds) {
      const source = await this.prisma.mediaSource.findUnique({
        where: { id: sourceId },
        select: { id: true, musicAlbumId: true, downloadPath: true },
      });
      if (!source || source.musicAlbumId === null) continue;
      const kept = await this.prisma.musicTrackDownload.count({
        where: { mediaSourceId: sourceId, matchOnly: false },
      });
      if (kept === 0) {
        await this.acquisition.unwind([
          {
            id: source.id,
            musicAlbumId: source.musicAlbumId,
            downloadPath: source.downloadPath,
          },
        ]);
      } else {
        await this.titleStatus.recomputeMusicAlbum(source.musicAlbumId);
      }
    }
  }

  private async bestRelease(
    albumId: number,
  ): Promise<MusicTorrentResult | null> {
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: albumId },
      select: { title: true, artistId: true },
    });
    if (!album) return null;
    const artist = await this.prisma.musicArtist.findUnique({
      where: { id: album.artistId },
      select: { name: true },
    });
    const names = { artist: artist?.name ?? '', album: album.title };
    try {
      const ranked = rankMusicResults(
        await this.indexer.search(
          `${names.artist} ${names.album}`,
          MUSIC_CATEGORIES,
        ),
        names,
      );
      return ranked.find((result) => result.candidate && !result.pack) ?? null;
    } catch (err) {
      this.logger.warn(
        `album ${albumId}: indexer search for the torrent fallback failed: ${message(err)}`,
      );
      return null;
    }
  }

  // Spec 132, REQ-11
  private async backsLiveTorrent(infoHash: string | null): Promise<boolean> {
    if (infoHash === null) return false;
    const torrent = await this.prisma.musicTorrent.findUnique({
      where: { infoHash: infoHash.toLowerCase() },
      select: { retiredAt: true },
    });
    return torrent !== null && torrent.retiredAt === null;
  }

  private async userActed(tx: Tx, albumId: number): Promise<boolean> {
    const other = await tx.musicTrackDownload.findFirst({
      where: {
        ...ACTIVE_ROW_WHERE,
        matchOnly: false,
        mediaSource: { musicAlbumId: albumId },
      },
      select: { id: true },
    });
    return other !== null;
  }

  private async searchAllowed(): Promise<boolean> {
    const { musicEnabled } = await this.capabilities.read();
    return musicEnabled && (await this.acquisition.fallbackEnabled());
  }

  private async convertInPlace(tx: Tx, albumId: number): Promise<number[]> {
    const rows = (await tx.musicTrackDownload.findMany({
      where: matchOnlyRows(albumId),
      select: { id: true, mediaSourceId: true, status: true, videoId: true },
    })) as MatchRow[];
    const resumed = rows.filter(
      (row) => row.videoId !== null && RESUMABLE.includes(row.status),
    );
    if (resumed.length > 0) {
      await tx.musicTrackDownload.updateMany({
        where: { id: { in: resumed.map((row) => row.id) }, discardedAt: null },
        data: { matchOnly: false, status: 'QUEUED', progress: 0 },
      });
    }
    const rest = rows.filter((row) => !resumed.includes(row));
    if (rest.length > 0) {
      await tx.musicTrackDownload.updateMany({
        where: { id: { in: rest.map((row) => row.id) } },
        data: { matchOnly: false },
      });
    }
    return resumed.map((row) => row.id);
  }

  private async enqueueConverted(
    albumId: number,
    ids: number[],
  ): Promise<void> {
    for (const id of ids) await this.queue.enqueue(id);
    await this.titleStatus.recomputeMusicAlbum(albumId);
  }

  private relock<T>(albumId: number, body: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await this.acquisition.lockAlbum(tx, albumId);
      // Spec 144, REQ-12
      await this.acquisition.assertNotRetagging(tx, albumId);
      await this.acquisition.assertNotCleaning(tx, albumId);
      return body(tx);
    });
  }

  private torrents(): MusicTorrentService {
    return this.moduleRef.get<MusicTorrentService>(MUSIC_TORRENT_ATTACHER, {
      strict: false,
    });
  }
}
