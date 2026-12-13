import { Injectable, Optional } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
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
import {
  EntryKey,
  findSharedMatch,
  recordSharedMatch,
  SharedMatch,
} from './playlist-entry-key';

export type PlaylistTrackQuery = PlaylistEntryQuery & {
  key: EntryKey;
};

// Spec 129, REQ-4 REQ-5 REQ-6 REQ-8 REQ-16; Spec 161, REQ-9
@Injectable()
export class PlaylistTrackResolver {
  constructor(
    private readonly prisma: PrismaService,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
    private readonly acquisition: MusicAcquisitionService,
    @Optional() private readonly apple?: AppleTrackStep,
  ) {}

  async resolve(
    userId: string,
    track: PlaylistTrackQuery,
  ): Promise<{ trackId: number; albumId: number }> {
    const shared = await this.sharedMatch(track.key);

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
      trackId = await recordSharedMatch(this.prisma, track.key, found.trackId);
      albumId = found.albumId;
      if (trackId !== found.trackId) {
        const winner = await this.sharedMatch(track.key);
        if (winner) {
          await this.own(winner, userId);
          albumId = winner.albumId;
        }
      }
    }

    // Spec 161, REQ-11
    if (track.key.kind === 'youtube') {
      await this.acquisition.pinPlaylistVideo(
        trackId,
        track.key.id,
        track.durationMs,
        'playlist',
      );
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
    const album = await this.registration.addAlbum(
      choice.releaseGroupMbid,
      userId,
    );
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

  sharedMatch(key: EntryKey): Promise<SharedMatch | null> {
    return findSharedMatch(this.prisma, key);
  }
}
