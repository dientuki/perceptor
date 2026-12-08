import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { isUniqueViolation } from '@/music/rows';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { i18nError } from '@/i18n/i18n-error';
import {
  baseTitle,
  chooseReleaseGroup,
  matchInEdition,
  PlaylistEntryQuery,
  primaryArtist,
  qualifies,
} from './recording-match';
import { AppleTrackStep } from './apple-track-step';

export type SpotifyTrackQuery = PlaylistEntryQuery & {
  spotifyTrackId: string;
};

export type SharedMatch = {
  trackId: number;
  albumId: number;
};

// Spec 129, REQ-4 REQ-5 REQ-6 REQ-8 REQ-16
@Injectable()
export class SpotifyTrackResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
    private readonly acquisition: MusicAcquisitionService,
    @Optional() private readonly apple?: AppleTrackStep,
  ) {}

  async resolve(
    userId: string,
    track: SpotifyTrackQuery,
  ): Promise<{ trackId: number; albumId: number }> {
    const shared = await this.sharedMatch(track.spotifyTrackId);

    let trackId: number;
    let albumId: number;
    if (shared !== null) {
      // Spec 129, REQ-8
      await this.own(shared, userId);
      trackId = shared.trackId;
      albumId = shared.albumId;
    } else {
      const query: PlaylistEntryQuery = {
        title: track.title,
        artistLine: track.artistLine,
        durationMs: track.durationMs,
      };
      // Spec 142, REQ-12
      const found =
        (await this.apple?.find(query, userId)) ??
        (await this.findOnMusicBrainz(query, userId));
      trackId = await this.recordMatch(track.spotifyTrackId, found.trackId);
      albumId = found.albumId;
      if (trackId !== found.trackId) {
        const winner = await this.sharedMatch(track.spotifyTrackId);
        if (winner) {
          await this.own(winner, userId);
          albumId = winner.albumId;
        }
      }
    }

    await this.acquisition.acquireTrack(trackId, userId);
    return { trackId, albumId };
  }

  private async findOnMusicBrainz(
    query: PlaylistEntryQuery,
    userId: string,
  ): Promise<{ trackId: number; albumId: number }> {
    const recordings = await this.musicBrainz.searchRecordings(
      baseTitle(query.title),
      primaryArtist(query.artistLine),
    );
    const choice = chooseReleaseGroup(
      recordings.filter((recording) => qualifies(query, recording)),
    );
    if (choice === null)
      throw i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH);
    const album = await this.registration.addAlbum(choice.releaseGroupMbid, userId);
    const tracks = await this.prisma.musicTrack.findMany({
      where: { albumId: album.id },
    });
    const matched = matchInEdition(query, choice.recordingMbid, tracks);
    if (matched === null)
      throw i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_TRACK_NOT_IN_ALBUM);
    return { trackId: matched.id, albumId: album.id };
  }

  // Spec 140, NFR-3; Spec 142, REQ-12
  private async own(match: SharedMatch, userId: string): Promise<void> {
    await this.registration.linkOwners(match.albumId, [userId]);
  }

  async sharedMatch(spotifyTrackId: string): Promise<SharedMatch | null> {
    const match = await this.prisma.spotifyTrackMatch.findUnique({
      where: { spotifyTrackId },
    });
    if (!match) return null;
    const track = await this.prisma.musicTrack.findUnique({
      where: { id: match.trackId },
      select: { albumId: true },
    });
    if (!track) return null;
    return { trackId: match.trackId, albumId: track.albumId };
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
}
