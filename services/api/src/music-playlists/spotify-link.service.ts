import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { requireSpotifyReference } from '@/clients/spotify-embed/playlist-reference';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { MusicRegistrationService } from '@/music/music-registration.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { GENRE_INCLUDE, toMusicAlbum, toMusicTrack } from '@/music/rows';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { errorKeyOf } from './playlist-run.service';
import { MusicPlaylistsService } from './music-playlists.service';
import { SpotifyTrackResolver } from './spotify-track-resolver';
import { baseTitle, chooseAlbumReleaseGroup, primaryArtist } from './recording-match';
import {
  SpotifyLinkImport,
  SpotifyLinkKind,
} from './entities/spotify-link-import.entity';

// Spec 129, REQ-1 REQ-15 REQ-16 REQ-17 NFR-2
@Injectable()
export class SpotifyLinkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly capabilities: MediaCapabilitiesService,
    private readonly embed: SpotifyEmbedClient,
    private readonly musicBrainz: MusicBrainzClient,
    private readonly registration: MusicRegistrationService,
    private readonly acquisition: MusicAcquisitionService,
    private readonly playlists: MusicPlaylistsService,
    private readonly resolver: SpotifyTrackResolver,
  ) {}

  async import(url: string, userId: string): Promise<SpotifyLinkImport> {
    await this.capabilities.assertMusicEnabled();
    const reference = requireSpotifyReference(url);
    switch (reference.kind) {
      case 'playlist':
        return {
          kind: SpotifyLinkKind.PLAYLIST,
          playlist: await this.playlists.import(url, userId),
          album: null,
          track: null,
        };
      case 'album':
        return this.importAlbum(reference.id, userId);
      case 'track':
        return this.importTrack(reference.id, userId);
    }
  }

  // Spec 129, REQ-15 AC-19 AC-20 AC-22
  private async importAlbum(
    spotifyId: string,
    userId: string,
  ): Promise<SpotifyLinkImport> {
    const [page, year] = await Promise.all([
      this.embed.album(spotifyId),
      this.embed.albumReleaseYear(spotifyId),
    ]);
    const groups = await this.musicBrainz.searchAlbumReleaseGroups(
      baseTitle(page.name),
      primaryArtist(page.artistLine),
    );
    const chosen = chooseAlbumReleaseGroup(
      { name: page.name, artistLine: page.artistLine },
      groups,
    );
    if (chosen === null)
      throw i18nError.notFound(ERROR_KEYS.MUSIC_SPOTIFY_ALBUM_NO_MATCH, {
        artist: page.artistLine,
        name: page.name,
      });
    const album = await this.registration.addAlbum(chosen.mbid, userId, {
      year,
      trackCount: page.entries.length,
    });
    await this.acquisition.acquireAlbum(album.id, userId);
    return {
      kind: SpotifyLinkKind.ALBUM,
      playlist: null,
      album,
      track: null,
    };
  }

  // Spec 129, REQ-16 AC-21 AC-23
  private async importTrack(
    spotifyId: string,
    userId: string,
  ): Promise<SpotifyLinkImport> {
    const page = await this.embed.track(spotifyId);
    let resolved: { trackId: number; albumId: number };
    try {
      resolved = await this.resolver.resolve(userId, page);
    } catch (error) {
      if (errorKeyOf(error) === ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH)
        throw i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH, {
          artist: page.artistLine,
          name: page.title,
        });
      throw error;
    }
    await this.prisma.userMusicPlaylistRemoval.deleteMany({
      where: { userId, spotifyTrackId: page.spotifyTrackId },
    });
    const [album, track] = await Promise.all([
      this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: resolved.albumId },
        include: GENRE_INCLUDE,
      }),
      this.prisma.musicTrack.findUniqueOrThrow({
        where: { id: resolved.trackId },
      }),
    ]);
    return {
      kind: SpotifyLinkKind.TRACK,
      playlist: null,
      album: toMusicAlbum(album),
      track: toMusicTrack(track),
    };
  }
}
