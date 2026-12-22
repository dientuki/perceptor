import { UseGuards } from '@nestjs/common';
import { Args, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { CurrentUser } from '@/auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '@/auth/guards/jwt-auth.guard';
import type { AuthPrincipal } from '@/auth/auth.types';
import { i18nError } from '@/i18n/i18n-error';
import { ERROR_KEYS } from '@/i18n/error-keys';
import { MusicPlaylist } from './entities/music-playlist.entity';
import { MusicPlaylistEntry } from './entities/music-playlist-entry.entity';
import { MusicPlaylistsService } from './music-playlists.service';
import { SpotifyLinkService } from './spotify-link.service';
import { SpotifyLinkImport } from './entities/spotify-link-import.entity';
import { YoutubeLinkService } from './youtube-link.service';
import { YoutubeLinkImport } from './entities/youtube-link-import.entity';

// Spec 129, GraphQL Contract Delta
@Resolver(() => MusicPlaylist)
export class MusicPlaylistsResolver {
  constructor(
    private readonly playlists: MusicPlaylistsService,
    private readonly links: SpotifyLinkService,
    private readonly youtubeLinks: YoutubeLinkService,
  ) {}

  @UseGuards(JwtAuthGuard)
  @Query(() => [MusicPlaylist], {
    description:
      "The caller's playlists, newest first. Entries are not resolved by the list view.",
  })
  async musicPlaylists(
    @CurrentUser() principal: AuthPrincipal,
  ): Promise<MusicPlaylist[]> {
    return this.playlists.list(this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Query(() => MusicPlaylist, {
    nullable: true,
    description: 'Null for an id the caller does not hold.',
  })
  async musicPlaylist(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<MusicPlaylist | null> {
    return this.playlists.get(id, this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => MusicPlaylist, {
    description:
      'Reads the playlist and returns at once; matching runs in the background (REQ-2) and nothing is acquired until downloadMusicPlaylist (REQ-18).',
  })
  async importMusicPlaylist(
    @CurrentUser() principal: AuthPrincipal,
    @Args('url') url: string,
  ): Promise<MusicPlaylist> {
    return this.playlists.import(url, this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => SpotifyLinkImport, {
    description:
      'REQ-1, REQ-15, REQ-16. A playlist returns at once (REQ-2); an album or track answers once resolved (REQ-17). Since 152, an album link registers and owns the album without acquiring it.',
  })
  async importSpotifyLink(
    @CurrentUser() principal: AuthPrincipal,
    @Args('url') url: string,
  ): Promise<SpotifyLinkImport> {
    return this.links.import(url, this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => YoutubeLinkImport, {
    description:
      'A YouTube playlist or album link (REQ-1). Spotify links keep importSpotifyLink. asAlbum (161 REQ-20): a playlist link is imported as a record, answering kind ALBUM; ignored for an album link.',
  })
  async importYoutubeLink(
    @CurrentUser() principal: AuthPrincipal,
    @Args('url') url: string,
    @Args('asAlbum', {
      type: () => Boolean,
      nullable: true,
      defaultValue: false,
    })
    asAlbum: boolean | null,
  ): Promise<YoutubeLinkImport> {
    return this.youtubeLinks.import(
      url,
      this.userId(principal),
      asAlbum ?? false,
    );
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => MusicPlaylist)
  async syncMusicPlaylist(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<MusicPlaylist> {
    return this.playlists.sync(id, this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => MusicPlaylist, {
    description:
      "Acquires every matched, not yet held track of one of the caller's playlists (REQ-18), either source. Idempotent.",
  })
  async downloadMusicPlaylist(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<MusicPlaylist> {
    return this.playlists.download(id, this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => Boolean)
  async removeMusicPlaylist(
    @CurrentUser() principal: AuthPrincipal,
    @Args('id', { type: () => Int }) id: number,
  ): Promise<boolean> {
    return this.playlists.remove(id, this.userId(principal));
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => MusicPlaylistEntry, {
    description:
      'REQ-8b. trackId is a MusicTrack of an album the caller holds. Replaces the shared match for every user.',
  })
  async setMusicPlaylistEntryTrack(
    @CurrentUser() principal: AuthPrincipal,
    @Args('playlistId', { type: () => Int }) playlistId: number,
    @Args('position', { type: () => Int }) position: number,
    @Args('spotifyTrackId', { type: () => String, nullable: true })
    spotifyTrackId: string | null,
    @Args('youtubeVideoId', { type: () => String, nullable: true })
    youtubeVideoId: string | null,
    @Args('trackId', { type: () => Int }) trackId: number,
  ): Promise<MusicPlaylistEntry> {
    return this.playlists.setEntryTrack(
      playlistId,
      position,
      { spotifyTrackId, youtubeVideoId },
      trackId,
      this.userId(principal),
    );
  }

  @UseGuards(JwtAuthGuard)
  @Mutation(() => MusicPlaylistEntry, {
    description:
      "REQ-10b. Clears the caller's removal mark for this entry's Spotify track and matches it at once, acquiring nothing.",
  })
  async restoreMusicPlaylistEntry(
    @CurrentUser() principal: AuthPrincipal,
    @Args('playlistId', { type: () => Int }) playlistId: number,
    @Args('position', { type: () => Int }) position: number,
    @Args('spotifyTrackId', { type: () => String, nullable: true })
    spotifyTrackId: string | null,
    @Args('youtubeVideoId', { type: () => String, nullable: true })
    youtubeVideoId: string | null,
  ): Promise<MusicPlaylistEntry> {
    return this.playlists.restoreEntry(
      playlistId,
      position,
      { spotifyTrackId, youtubeVideoId },
      this.userId(principal),
    );
  }

  private userId(principal: AuthPrincipal): string {
    if (principal.type !== 'user') {
      throw i18nError.unauthorized(ERROR_KEYS.AUTH_UNAUTHENTICATED);
    }
    return principal.id;
  }
}
