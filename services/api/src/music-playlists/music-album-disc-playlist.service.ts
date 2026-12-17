import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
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
import {
  YoutubePlaylistReadInput,
  YoutubeVideoReadInput,
} from './entities/youtube-playlist-read.entity';
import { MusicAlbumDiscYoutubePlaylist } from './entities/music-album-disc-youtube-playlist.entity';
import { effectiveTrackTitle } from '@/music/readable-names';
import { extractDiscVideoSegments } from './disc-video-segments';
import {
  catalogCutForDisc,
  discRunOffset,
  playlistDiscOffset,
  outOfWindowCount,
  pairEntriesByTitle,
  pairSegmentsByTitle,
  pairSegmentsWithTracks,
  segmentWindowMs,
  validateReviewedSegments,
} from './disc-video-pairing';
import { YoutubeDiscSegmentReviewRow } from './entities/youtube-disc-segment-review-row.entity';
import { YoutubeDiscSegmentInput } from './dto/youtube-disc-segment.input';
import { requireYoutubePlaylistReference } from './youtube-playlist-reference';

type Segment = { startMs: number; endMs: number };

type DiscTrackRow = {
  id: number;
  title: string;
  titleOverride: string | null;
  durationMs: number | null;
  discNumber: number;
  position: number;
};

const WAITING_STATES = ['AWAITING_CONFIRMATION', 'AWAITING_REVIEW'] as const;

type Pair = { trackId: number; videoId: string; segment: Segment | null };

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
      typeof pair?.trackId === 'number' &&
      typeof pair?.videoId === 'string' &&
      (pair.segment === undefined ||
        pair.segment === null ||
        (typeof pair.segment.startMs === 'number' &&
          typeof pair.segment.endMs === 'number')),
  );
  return valid
    ? pairs.map((pair) => ({ ...pair, segment: pair.segment ?? null }))
    : null;
}

function toJson(segments: Segment[]): Prisma.InputJsonValue {
  return segments.map(({ startMs, endMs }) => ({ startMs, endMs }));
}

function parseSegments(value: unknown): Segment[] | null {
  if (!Array.isArray(value)) return null;
  const valid = value.every(
    (item) =>
      typeof (item as Segment)?.startMs === 'number' &&
      typeof (item as Segment)?.endMs === 'number',
  );
  return valid ? (value as Segment[]) : null;
}

function youtubeUrlOf(reference: string, kind: string): string {
  if (kind === 'DISC_VIDEO')
    return `https://www.youtube.com/watch?v=${reference}`;
  return reference.startsWith('MPREb_')
    ? `https://music.youtube.com/browse/${reference}`
    : `https://www.youtube.com/playlist?list=${reference}`;
}

function tracksDurationOf(
  row: YoutubePlaylistRead,
  albumTracks: DiscTrackRow[],
): number | null {
  if (row.state !== 'AWAITING_CONFIRMATION' || !Array.isArray(row.segments))
    return null;
  if (row.discNumber !== null && row.videoDurationMs !== null) {
    // Spec 162, REQ-6 AC-30
    const cut = catalogCutForDisc(
      albumTracks,
      row.discNumber,
      row.videoDurationMs,
    );
    if (cut.ok) return cut.totalMs;
  }
  const last = row.segments[row.segments.length - 1] as
    { endMs?: number } | undefined;
  return typeof last?.endMs === 'number' ? last.endMs : null;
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
    this.reads.registerHandler('DISC_VIDEO', this);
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
      where: { albumId, kind: { in: ['DISC', 'DISC_VIDEO'] } },
      orderBy: { id: 'asc' },
    });
    const latest = new Map<number, YoutubePlaylistRead>();
    for (const row of rows) {
      if (row.discNumber !== null) latest.set(row.discNumber, row);
    }
    const waiting = [...latest.values()].filter((row) =>
      (WAITING_STATES as readonly string[]).includes(row.state),
    );
    const albumTracks =
      waiting.length === 0 ? [] : await this.albumTracksOf(albumId);
    return [...latest.values()]
      .sort((a, b) => (a.discNumber ?? 0) - (b.discNumber ?? 0))
      .map((row) => this.view(row, albumTracks));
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
    const parsed = requireYoutubePlaylistReference(url, { allowVideo: true });
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId, discNumber },
      select: { id: true },
    });
    if (tracks.length === 0) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND);
    }
    await this.acquisition.assertNoActiveTorrent(this.prisma, albumId);
    // Spec 172, REQ-10
    await this.acquisition.assertDiscFree(this.prisma, albumId, discNumber);
    await this.replacer.assertAccepted(
      albumId,
      force,
      tracks.map((track) => track.id),
    );

    const earlier = await this.prisma.youtubePlaylistRead.findMany({
      where: { albumId, discNumber, kind: { in: ['DISC', 'DISC_VIDEO'] } },
      select: { id: true },
    });
    for (const old of earlier) await this.reads.cancel(old.id);
    // Spec 162, REQ-1
    const read = await this.reads.create(
      userId,
      parsed.reference,
      parsed.kind === 'VIDEO' ? 'DISC_VIDEO' : 'DISC',
      { albumId, discNumber, forceAccepted: force },
    );
    return this.view(read, []);
  }

  // Spec 161, REQ-17 NFR-5
  async apply(
    read: YoutubePlaylistRead,
    report: YoutubePlaylistReadInput,
  ): Promise<void> {
    const { albumId, discNumber } = read;
    if (albumId === null || discNumber === null || read.kind !== 'DISC') {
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

    const albumTracks = await this.albumTracksOf(albumId);
    const tracks = albumTracks.filter(
      (track) => track.discNumber === discNumber,
    );
    if (tracks.length === 0) {
      await this.reads.fail(read.id, ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND);
      return;
    }
    const listed = [...report.entries].sort((a, b) => a.position - b.position);
    // Spec 161, REQ-17 AC-22 AC-23
    const offset = playlistDiscOffset(
      albumTracks,
      discNumber,
      listed.map((entry) => entry.durationMs ?? null),
    );
    if (report.truncated || offset === null) {
      await this.reads.fail(
        read.id,
        ERROR_KEYS.MUSIC_YOUTUBE_DISC_TRACK_COUNT_MISMATCH,
        { entries: listed.length, tracks: tracks.length },
      );
      return;
    }
    const entries = listed.slice(offset, offset + tracks.length);
    // An unavailable or hidden video has no id to pair, and a disc playlist skips nothing.
    if (entries.some((entry) => entry.videoId === '')) {
      await this.reads.fail(read.id, ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
      return;
    }
    const byTitle = pairEntriesByTitle(
      entries.map((entry) => ({ title: entry.title })),
      tracks.map((track) => ({
        title: track.title,
        titleOverride: track.titleOverride,
        durationMs: null,
      })),
    );
    const pairs: Pair[] = tracks.map((track, index) => ({
      trackId: track.id,
      videoId: entries[byTitle?.[index] ?? index].videoId,
      segment: null,
    }));
    await this.replaceDisc(read, albumId, discNumber, pairs);
  }

  // Spec 162, REQ-7
  private async replaceDisc(
    read: YoutubePlaylistRead,
    albumId: number,
    discNumber: number,
    pairs: Pair[],
  ): Promise<void> {
    let outcome: {
      superseded: Awaited<
        ReturnType<MusicAcquisitionService['discardLiveRows']>
      >;
      cleanItems: number[];
      written: boolean;
    };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        await this.acquisition.lockAlbum(tx, albumId);
        await this.assertGates(tx, read, albumId);
        const trackIds = pairs.map((pair) => pair.trackId);
        const superseded = await this.acquisition.discardLiveRows(tx, trackIds);
        const target: DiscReplaceTarget = {
          discReplace: { discNumber, pairs },
        };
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
          youtubeSegmentStartMs: pair.segment?.startMs ?? null,
          youtubeSegmentEndMs: pair.segment?.endMs ?? null,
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
    // Spec 172, REQ-10 REQ-16
    const disc = read.discNumber ?? undefined;
    await this.acquisition.assertNotCleaning(client, albumId, disc);
    if (disc !== undefined) {
      await this.acquisition.assertDiscFree(client, albumId, disc);
    }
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

  // Spec 162, REQ-3 REQ-4 REQ-5 REQ-6 REQ-7
  async applyVideo(
    read: YoutubePlaylistRead,
    video: YoutubeVideoReadInput,
  ): Promise<void> {
    const { albumId, discNumber } = read;
    if (albumId === null || discNumber === null || read.kind !== 'DISC_VIDEO') {
      await this.reads.fail(read.id, ERROR_KEYS.MUSIC_PLAYLIST_UNAVAILABLE);
      return;
    }
    const open = await this.prisma.musicAlbumClean.count({
      where: { discReplaceReadId: read.id },
    });
    if (open > 0) return;

    await this.prisma.youtubePlaylistRead.updateMany({
      where: { id: read.id, state: 'READING' },
      data: {
        videoTitle: video.title.slice(0, 500),
        videoDurationMs: video.durationMs,
        description: video.description,
      },
    });
    if (video.isLive) {
      await this.reads.fail(
        read.id,
        ERROR_KEYS.MUSIC_YOUTUBE_DISC_VIDEO_NOT_VOD,
      );
      return;
    }

    const albumTracks = await this.albumTracksOf(albumId);
    const tracks = albumTracks.filter(
      (track) => track.discNumber === discNumber,
    );
    if (tracks.length === 0) {
      await this.reads.fail(read.id, ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND);
      return;
    }
    try {
      await this.assertGates(this.prisma, read, albumId);
      await this.assertAcceptedAtPaste(read, albumId, tracks);
    } catch (error) {
      await this.failWith(read.id, error);
      return;
    }

    const extracted = extractDiscVideoSegments({
      chapters: video.chapters,
      description: video.description,
      durationMs: video.durationMs,
      channelName: video.channelName ?? null,
    });
    if (extracted) {
      // Spec 162, REQ-5 AC-30
      const offset = discRunOffset(
        albumTracks,
        discNumber,
        extracted.segments.length,
      );
      const discSegments =
        offset === null
          ? extracted.segments
          : extracted.segments.slice(offset, offset + tracks.length);
      const pairing = pairSegmentsWithTracks(discSegments, tracks);
      // Spec 162, REQ-21
      const byTitle = pairSegmentsByTitle(discSegments, tracks);
      const titleWins =
        byTitle !== null &&
        outOfWindowCount(byTitle, tracks) <
          outOfWindowCount(discSegments, tracks);
      if (
        !pairing.ok &&
        pairing.key === ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_DURATION_MISMATCH
      ) {
        // Spec 162, REQ-16 REQ-21
        const kept = titleWins ? byTitle : null;
        await this.prisma.youtubePlaylistRead.updateMany({
          where: { id: read.id, state: 'READING' },
          data: {
            state: 'AWAITING_REVIEW',
            segmentSource: extracted.source,
            segments: toJson(kept ?? discSegments),
          },
        });
        return;
      }
      if (!pairing.ok) {
        await this.reads.fail(read.id, pairing.key, pairing.params);
        return;
      }
      const stored = await this.prisma.youtubePlaylistRead.updateMany({
        where: { id: read.id, state: 'READING' },
        data: {
          segmentSource: extracted.source,
          segments: toJson(pairing.segments),
        },
      });
      if (stored.count === 0) return;
      await this.replaceDisc(
        read,
        albumId,
        discNumber,
        this.pairsOf(read, tracks, pairing.segments),
      );
      return;
    }

    // Spec 162, REQ-6 AC-30
    const built = catalogCutForDisc(albumTracks, discNumber, video.durationMs);
    if (!built.ok) {
      await this.reads.fail(read.id, built.key, built.params);
      return;
    }
    await this.prisma.youtubePlaylistRead.updateMany({
      where: { id: read.id, state: 'READING' },
      data: {
        state: 'AWAITING_CONFIRMATION',
        segmentSource: 'TRACK_DURATIONS',
        segments: toJson(built.segments),
      },
    });
  }

  // Spec 162, REQ-6 REQ-7
  async confirmDurations(
    albumId: number,
    discNumber: number,
    userId: string,
  ): Promise<MusicAlbumDiscYoutubePlaylist> {
    await this.capabilities.assertMusicEnabled();
    await this.acquisition.assertOwnedAlbum(albumId, userId);
    const latest = await this.latestRead(albumId, discNumber);
    if (!latest || latest.state !== 'AWAITING_CONFIRMATION') {
      throw i18nError.conflict(
        ERROR_KEYS.MUSIC_YOUTUBE_DISC_NOTHING_TO_CONFIRM,
      );
    }
    return this.confirmWith(latest, albumId, discNumber, {
      states: ['AWAITING_CONFIRMATION'],
      segments: parseSegments(latest.segments),
      reviewed: false,
      source: 'TRACK_DURATIONS',
    });
  }

  // Spec 162, REQ-19 REQ-20
  async confirmSegments(
    albumId: number,
    discNumber: number,
    segments: YoutubeDiscSegmentInput[],
    acceptOutOfWindow: boolean,
    userId: string,
  ): Promise<MusicAlbumDiscYoutubePlaylist> {
    await this.capabilities.assertMusicEnabled();
    await this.acquisition.assertOwnedAlbum(albumId, userId);
    const latest = await this.latestRead(albumId, discNumber);
    if (
      !latest ||
      latest.kind !== 'DISC_VIDEO' ||
      !(WAITING_STATES as readonly string[]).includes(latest.state)
    ) {
      throw i18nError.conflict(
        ERROR_KEYS.MUSIC_YOUTUBE_DISC_NOTHING_TO_CONFIRM,
      );
    }
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId, discNumber },
      select: {
        id: true,
        title: true,
        titleOverride: true,
        durationMs: true,
      },
      orderBy: { position: 'asc' },
    });
    if (tracks.length === 0) {
      throw i18nError.badRequest(ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND);
    }
    const checked = validateReviewedSegments(
      segments.map(({ startMs, endMs }) => ({ startMs, endMs })),
      tracks,
      latest.videoDurationMs ?? 0,
      acceptOutOfWindow,
    );
    if (!checked.ok) {
      throw i18nError.badRequest(checked.key, checked.params);
    }
    return this.confirmWith(latest, albumId, discNumber, {
      states: [...WAITING_STATES],
      segments: checked.segments,
      reviewed: true,
      source: latest.segmentSource ?? 'TRACK_DURATIONS',
    });
  }

  // Spec 162, REQ-6 REQ-7 REQ-19
  private async confirmWith(
    latest: YoutubePlaylistRead,
    albumId: number,
    discNumber: number,
    options: {
      states: ('AWAITING_CONFIRMATION' | 'AWAITING_REVIEW')[];
      segments: Segment[] | null;
      reviewed: boolean;
      source: string;
    },
  ): Promise<MusicAlbumDiscYoutubePlaylist> {
    const claimed = await this.prisma.youtubePlaylistRead.updateMany({
      where: { id: latest.id, state: { in: options.states } },
      data: {
        state: 'READING',
        ...(options.reviewed && options.segments
          ? { segments: toJson(options.segments), segmentsReviewed: true }
          : {}),
      },
    });
    if (claimed.count === 0) {
      throw i18nError.conflict(
        ERROR_KEYS.MUSIC_YOUTUBE_DISC_NOTHING_TO_CONFIRM,
      );
    }
    const read = { ...latest, state: 'READING' as const };

    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId, discNumber },
      select: {
        id: true,
        title: true,
        titleOverride: true,
        durationMs: true,
      },
      orderBy: { position: 'asc' },
    });
    const segments = options.segments;
    try {
      await this.assertGates(this.prisma, read, albumId);
      if (tracks.length === 0) {
        throw i18nError.badRequest(ERROR_KEYS.MUSIC_ALBUM_DISC_NOT_FOUND);
      }
      await this.assertAcceptedAtPaste(read, albumId, tracks);
    } catch (error) {
      await this.failWith(read.id, error);
      return this.viewReloaded(read.id);
    }
    if (segments === null || segments.length !== tracks.length) {
      await this.reads.fail(
        read.id,
        ERROR_KEYS.MUSIC_YOUTUBE_DISC_SEGMENT_COUNT_MISMATCH,
        {
          segments: segments?.length ?? 0,
          tracks: tracks.length,
          source: options.source,
        },
      );
      return this.viewReloaded(read.id);
    }
    await this.replaceDisc(
      read,
      albumId,
      discNumber,
      this.pairsOf(read, tracks, segments),
    );
    return this.viewReloaded(read.id);
  }

  // Spec 162, REQ-6 REQ-13
  async dismiss(
    albumId: number,
    discNumber: number,
    userId: string,
  ): Promise<boolean> {
    await this.capabilities.assertMusicEnabled();
    await this.acquisition.assertOwnedAlbum(albumId, userId);
    const latest = await this.latestRead(albumId, discNumber);
    if (!latest) return false;
    const { count } = await this.prisma.youtubePlaylistRead.deleteMany({
      where: {
        id: latest.id,
        state: { in: ['FAILED', 'AWAITING_CONFIRMATION', 'AWAITING_REVIEW'] },
      },
    });
    return count > 0;
  }

  private async latestRead(
    albumId: number,
    discNumber: number,
  ): Promise<YoutubePlaylistRead | null> {
    return this.prisma.youtubePlaylistRead.findFirst({
      where: { albumId, discNumber, kind: { in: ['DISC', 'DISC_VIDEO'] } },
      orderBy: { id: 'desc' },
    });
  }

  private async viewReloaded(
    id: number,
  ): Promise<MusicAlbumDiscYoutubePlaylist> {
    const row = await this.prisma.youtubePlaylistRead.findUniqueOrThrow({
      where: { id },
    });
    const waiting = (WAITING_STATES as readonly string[]).includes(row.state);
    const albumTracks =
      waiting && row.albumId !== null
        ? await this.albumTracksOf(row.albumId)
        : [];
    return this.view(row, albumTracks);
  }

  private async albumTracksOf(albumId: number): Promise<DiscTrackRow[]> {
    const rows = await this.prisma.musicTrack.findMany({
      where: { albumId },
      select: {
        id: true,
        title: true,
        titleOverride: true,
        durationMs: true,
        discNumber: true,
        position: true,
      },
    });
    return rows.sort(
      (a, b) => a.discNumber - b.discNumber || a.position - b.position,
    );
  }

  private pairsOf(
    read: YoutubePlaylistRead,
    tracks: { id: number }[],
    segments: Segment[],
  ): Pair[] {
    return tracks.map((track, index) => ({
      trackId: track.id,
      videoId: read.youtubeReference,
      segment: {
        startMs: segments[index].startMs,
        endMs: segments[index].endMs,
      },
    }));
  }

  // Spec 162, REQ-2
  private async assertAcceptedAtPaste(
    read: YoutubePlaylistRead,
    albumId: number,
    tracks: { id: number }[],
  ): Promise<void> {
    if (read.forceAccepted) return;
    await this.replacer.assertAccepted(
      albumId,
      false,
      tracks.map((track) => track.id),
    );
  }

  // Spec 162, REQ-17
  private reviewRowsOf(
    row: YoutubePlaylistRead,
    tracks: DiscTrackRow[],
  ): YoutubeDiscSegmentReviewRow[] | null {
    if (!(WAITING_STATES as readonly string[]).includes(row.state)) return null;
    const segments = parseSegments(row.segments);
    if (segments === null) return null;
    return tracks.flatMap((track, index) =>
      index < segments.length
        ? [
            {
              position: index + 1,
              trackTitle: effectiveTrackTitle(track),
              trackDurationMs: track.durationMs,
              toleranceMs:
                track.durationMs === null
                  ? null
                  : Math.round(segmentWindowMs(track.durationMs)),
              startMs: segments[index].startMs,
              endMs: segments[index].endMs,
            },
          ]
        : [],
    );
  }

  private view(
    row: YoutubePlaylistRead,
    albumTracks: DiscTrackRow[],
  ): MusicAlbumDiscYoutubePlaylist {
    const tracks = albumTracks.filter(
      (track) => track.discNumber === row.discNumber,
    );
    const params = (row.errorParams ?? null) as Record<string, unknown> | null;
    return {
      discNumber: row.discNumber ?? 0,
      youtubePlaylistId: row.youtubeReference,
      youtubeUrl: youtubeUrlOf(row.youtubeReference, row.kind),
      kind: row.kind,
      segmentSource: row.segmentSource,
      videoDurationMs: row.videoDurationMs,
      tracksDurationMs: tracksDurationOf(row, albumTracks),
      reviewSegments: this.reviewRowsOf(row, tracks),
      segmentsReviewed: row.segmentsReviewed,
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
