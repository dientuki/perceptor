import { Injectable } from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { MediaCapabilitiesService } from '@/media/media-capabilities.service';
import { MusicAcquisitionService } from '@/music-acquisition/music-acquisition.service';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { requireSpotifyReference } from '@/clients/spotify-embed/playlist-reference';
import {
  ALBUM_GENRE_INCLUDE,
  TRACK_ARTISTS_INCLUDE,
  toMusicAlbum,
  toMusicTrack,
} from '@/music/rows';
import { loadCreditDirectory } from '@/music/credit-names';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { errorKeyOf } from './playlist-run.service';
import { MusicPlaylistsService } from './music-playlists.service';
import { spotifyKey } from './playlist-entry-key';
import { PlaylistTrackResolver } from './playlist-track-resolver';
import { SpotifyAlbumRegistrar } from './spotify-album-registrar';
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
    private readonly albums: SpotifyAlbumRegistrar,
    private readonly playlists: MusicPlaylistsService,
    private readonly resolver: PlaylistTrackResolver,
    private readonly acquisition: MusicAcquisitionService,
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

  // Spec 129, REQ-15; Spec 142, REQ-11 AC-7 AC-8; Spec 152, REQ-1 REQ-3 REQ-6
  private async importAlbum(
    spotifyId: string,
    userId: string,
  ): Promise<SpotifyLinkImport> {
    const albumId = await this.albums.register(spotifyId, userId);
    const album = await this.prisma.musicAlbum.findUniqueOrThrow({
      where: { id: albumId },
      include: ALBUM_GENRE_INCLUDE,
    });
    return {
      kind: SpotifyLinkKind.ALBUM,
      playlist: null,
      album: toMusicAlbum(album),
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
      resolved = await this.resolver.resolve(userId, {
        ...page,
        key: spotifyKey(page.spotifyTrackId),
      });
    } catch (error) {
      if (errorKeyOf(error) === ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH)
        throw i18nError.notFound(ERROR_KEYS.MUSIC_PLAYLIST_NO_MATCH, {
          artist: page.artistLine,
          name: page.title,
        });
      throw error;
    }
    await this.acquisition.acquireTrack(resolved.trackId, userId);
    await this.prisma.userMusicPlaylistRemoval.deleteMany({
      where: { userId, spotifyTrackId: page.spotifyTrackId },
    });
    const [album, track] = await Promise.all([
      this.prisma.musicAlbum.findUniqueOrThrow({
        where: { id: resolved.albumId },
        include: ALBUM_GENRE_INCLUDE,
      }),
      this.prisma.musicTrack.findUniqueOrThrow({
        where: { id: resolved.trackId },
        include: TRACK_ARTISTS_INCLUDE,
      }),
    ]);
    return {
      kind: SpotifyLinkKind.TRACK,
      playlist: null,
      album: toMusicAlbum(album),
      track: toMusicTrack(track, await loadCreditDirectory(this.prisma)),
    };
  }
}
