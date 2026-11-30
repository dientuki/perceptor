import {
  HttpException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { RedisService } from '@/redis/redis.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { isUniqueViolation } from '@/music/rows';
import { ERROR_KEYS } from '@/i18n/error-keys';
import {
  baseTitle,
  chooseReleaseGroup,
  matchInEdition,
  PlaylistEntryQuery,
  primaryArtist,
  qualifies,
} from './recording-match';

export const PLAYLIST_CLAIM_TTL_SECONDS = 60 * 10;
const PLAYLIST_CLAIM_PREFIX = 'music:playlist:';

export function playlistClaimKey(playlistId: number): string {
  return `${PLAYLIST_CLAIM_PREFIX}${playlistId}`;
}

export type PlaylistEntryRef = {
  playlistId: number;
  position: number;
  spotifyTrackId: string;
  title: string;
  artistLine: string;
  durationMs: number | null;
};

export type EntryOutcome =
  'skipped' | 'matched' | 'unmatched' | 'catalog' | 'failed';

export function errorKeyOf(error: unknown): string | null {
  if (!(error instanceof HttpException)) return null;
  const body = error.getResponse();
  if (typeof body !== 'object' || body === null) return null;
  return (body as { i18n?: { key?: string } }).i18n?.key ?? null;
}

class MusicDisabledError extends Error {}

// Spec 129, REQ-4 REQ-5 REQ-6 REQ-8 REQ-10b REQ-13 NFR-4 NFR-5
@Injectable()
export class PlaylistRunService implements OnApplicationBootstrap {
  private readonly logger = new Logger(PlaylistRunService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
    private readonly acquisition: MusicAcquisitionService,
  ) {}

  // Spec 129, NFR-4 AC-13
  async onApplicationBootstrap(): Promise<void> {
    try {
      const released = await this.releaseClaims();
      if (released > 0)
        this.logger.log(
          `Released ${released} playlist claim(s) left by a previous process`,
        );
    } catch (error) {
      this.logger.warn(
        `Could not release stale playlist claims: ${String(error)}`,
      );
    }
  }

  async releaseClaims(): Promise<number> {
    let released = 0;
    let cursor = '0';
    do {
      const [next, keys] = await this.redis.scan(
        cursor,
        'MATCH',
        `${PLAYLIST_CLAIM_PREFIX}*`,
        'COUNT',
        100,
      );
      if (keys.length) released += await this.redis.del(...keys);
      cursor = next;
    } while (cursor !== '0');
    return released;
  }

  async claim(playlistId: number): Promise<boolean> {
    const claimed = await this.redis.set(
      playlistClaimKey(playlistId),
      '1',
      'EX',
      PLAYLIST_CLAIM_TTL_SECONDS,
      'NX',
    );
    return claimed === 'OK';
  }

  async release(playlistId: number): Promise<void> {
    await this.redis.del(playlistClaimKey(playlistId));
  }

  async isRunning(playlistId: number): Promise<boolean> {
    return (await this.redis.exists(playlistClaimKey(playlistId))) > 0;
  }

  async run(playlistId: number): Promise<boolean> {
    if (!(await this.claim(playlistId))) return false;
    await this.runClaimed(playlistId);
    return true;
  }

  async runClaimed(playlistId: number): Promise<void> {
    try {
      await this.walk(playlistId);
    } catch (error) {
      this.logger.error(`Playlist ${playlistId} run failed`, error as Error);
    } finally {
      await this.release(playlistId).catch((error: unknown) =>
        this.logger.warn(
          `Could not release playlist claim ${playlistId}: ${String(error)}`,
        ),
      );
    }
  }

  private async walk(playlistId: number): Promise<void> {
    const playlist = await this.prisma.userMusicPlaylist.findUnique({
      where: { id: playlistId },
      select: { id: true, userId: true },
    });
    if (!playlist) return;
    const entries = await this.prisma.userMusicPlaylistEntry.findMany({
      where: { playlistId },
      orderBy: { position: 'asc' },
    });

    let attempted = 0;
    let catalogFailures = 0;
    for (const entry of entries) {
      const current = await this.prisma.userMusicPlaylistEntry.findFirst({
        where: {
          playlistId,
          position: entry.position,
          spotifyTrackId: entry.spotifyTrackId,
        },
      });
      if (current) {
        let outcome: EntryOutcome;
        try {
          outcome = await this.processEntry(playlist.userId, current, true);
        } catch (error) {
          if (!(error instanceof MusicDisabledError)) throw error;
          await this.finish(
            playlistId,
            'FAILED',
            ERROR_KEYS.MEDIA_TYPE_DISABLED,
            false,
          );
          return;
        }
        if (outcome !== 'skipped') attempted++;
        if (outcome === 'catalog') catalogFailures++;
      }
      await this.redis.expire(
        playlistClaimKey(playlistId),
        PLAYLIST_CLAIM_TTL_SECONDS,
      );
    }

    if (attempted > 0 && catalogFailures === attempted) {
      await this.finish(
        playlistId,
        'FAILED',
        ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE,
        true,
      );
    } else {
      await this.finish(playlistId, 'READY', null, true);
    }
  }

  private async finish(
    playlistId: number,
    syncState: 'READY' | 'FAILED',
    lastErrorKey: string | null,
    stamp: boolean,
  ): Promise<void> {
    await this.prisma.userMusicPlaylist.updateMany({
      where: { id: playlistId },
      data: {
        syncState,
        lastErrorKey,
        ...(stamp ? { lastSyncedAt: new Date() } : {}),
      },
    });
  }

  // Spec 129, REQ-10b REQ-8b
  async matchEntry(
    userId: string,
    entry: PlaylistEntryRef,
  ): Promise<EntryOutcome> {
    try {
      return await this.processEntry(userId, entry, false);
    } catch (error) {
      if (error instanceof MusicDisabledError) {
        await this.writeEntryKey(entry, ERROR_KEYS.MEDIA_TYPE_DISABLED);
        return 'failed';
      }
      throw error;
    }
  }

  private async processEntry(
    userId: string,
    entry: PlaylistEntryRef,
    honourMark: boolean,
  ): Promise<EntryOutcome> {
    try {
      return await this.processEntryUnguarded(userId, entry, honourMark);
    } catch (error) {
      const key = errorKeyOf(error);
      if (key === ERROR_KEYS.MEDIA_TYPE_DISABLED)
        throw new MusicDisabledError();
      if (key === null) {
        this.logger.warn(
          `Playlist ${entry.playlistId} entry ${entry.position} failed: ${(error as Error).message}`,
        );
        return 'failed';
      }
      await this.writeEntryKey(entry, key);
      return key === ERROR_KEYS.MUSIC_CATALOG_UNAVAILABLE
        ? 'catalog'
        : 'failed';
    }
  }

  private async processEntryUnguarded(
    userId: string,
    entry: PlaylistEntryRef,
    honourMark: boolean,
  ): Promise<EntryOutcome> {
    const shared = await this.sharedMatch(entry.spotifyTrackId);

    // Spec 129, REQ-10b
    if (honourMark) {
      const mark = await this.prisma.userMusicPlaylistRemoval.findUnique({
        where: {
          userId_spotifyTrackId: {
            userId,
            spotifyTrackId: entry.spotifyTrackId,
          },
        },
      });
      if (mark) {
        const ownedAgain =
          shared !== null &&
          (await this.prisma.userMusicAlbum.findFirst({
            where: { userId, albumId: shared.albumId },
          })) !== null;
        if (!ownedAgain) return 'skipped';
        await this.prisma.userMusicPlaylistRemoval.deleteMany({
          where: { userId, spotifyTrackId: entry.spotifyTrackId },
        });
      }
    }

    let trackId: number;
    if (shared !== null) {
      // Spec 129, REQ-8
      await this.registration.addAlbum(shared.albumMbid, userId);
      trackId = shared.trackId;
    } else {
      const query: PlaylistEntryQuery = {
        title: entry.title,
        artistLine: entry.artistLine,
        durationMs: entry.durationMs,
      };
      const recordings = await this.musicBrainz.searchRecordings(
        baseTitle(entry.title),
        primaryArtist(entry.artistLine),
      );
      const choice = chooseReleaseGroup(
        recordings.filter((recording) => qualifies(query, recording)),
      );
      if (choice === null) {
        await this.writeEntryKey(entry, ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH);
        return 'unmatched';
      }
      const album = await this.registration.addAlbum(
        choice.releaseGroupMbid,
        userId,
      );
      const tracks = await this.prisma.musicTrack.findMany({
        where: { albumId: album.id },
      });
      const track = matchInEdition(query, choice.recordingMbid, tracks);
      if (track === null) {
        await this.writeEntryKey(
          entry,
          ERROR_KEYS.MUSIC_PLAYLIST_TRACK_NOT_IN_ALBUM,
        );
        return 'unmatched';
      }
      trackId = await this.recordMatch(entry.spotifyTrackId, track.id);
      if (trackId !== track.id) {
        const winner = await this.sharedMatch(entry.spotifyTrackId);
        if (winner) await this.registration.addAlbum(winner.albumMbid, userId);
      }
    }

    await this.acquisition.acquireTrack(trackId, userId);
    await this.writeEntryKey(entry, null);
    return 'matched';
  }

  private async sharedMatch(
    spotifyTrackId: string,
  ): Promise<{ trackId: number; albumId: number; albumMbid: string } | null> {
    const match = await this.prisma.spotifyTrackMatch.findUnique({
      where: { spotifyTrackId },
    });
    if (!match) return null;
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: match.trackId },
      select: { albumId: true },
    });
    if (!track) return null;
    const album = await this.prisma.musicAlbum.findUnique({
      where: { id: track.albumId },
      select: { mbid: true },
    });
    if (!album) return null;
    return {
      trackId: match.trackId,
      albumId: track.albumId,
      albumMbid: album.mbid,
    };
  }

  // Spec 129, REQ-8 REQ-8b
  private async recordMatch(
    spotifyTrackId: string,
    trackId: number,
  ): Promise<number> {
    try {
      await this.prisma.spotifyTrackMatch.create({
        data: { spotifyTrackId, trackId },
      });
      return trackId;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const winner = await this.prisma.spotifyTrackMatch.findUnique({
        where: { spotifyTrackId },
      });
      if (!winner) throw error;
      return winner.trackId;
    }
  }

  private async writeEntryKey(
    entry: PlaylistEntryRef,
    errorKey: string | null,
  ): Promise<void> {
    await this.prisma.userMusicPlaylistEntry.updateMany({
      where: {
        playlistId: entry.playlistId,
        position: entry.position,
        spotifyTrackId: entry.spotifyTrackId,
      },
      data: { errorKey },
    });
  }
}
