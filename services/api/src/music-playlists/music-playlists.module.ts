import { Module } from '@nestjs/common';
import { RedisModule } from '@/redis/redis.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { MusicModule } from '@/music/music.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { MusicPlaylistsResolver } from './music-playlists.resolver';
import { MusicPlaylistsService } from './music-playlists.service';
import { PlaylistRunService } from './playlist-run.service';
import { SpotifyLinkService } from './spotify-link.service';
import { SpotifyTrackResolver } from './spotify-track-resolver';
import { SpotifyAlbumRegistrar } from './spotify-album-registrar';
import { SPOTIFY_ALBUM_TRACKS } from '@/music/spotify-album-tracks';
import { AppleTrackStep } from './apple-track-step';

// Spec 129, T007
@Module({
  imports: [
    RedisModule,
    MediaCapabilitiesModule,
    MusicModule,
    MusicAcquisitionModule,
  ],
  providers: [
    SpotifyEmbedClient,
    SpotifyAlbumRegistrar,
    { provide: SPOTIFY_ALBUM_TRACKS, useExisting: SpotifyAlbumRegistrar },
    AppleTrackStep,
    SpotifyTrackResolver,
    PlaylistRunService,
    SpotifyLinkService,
    MusicPlaylistsService,
    MusicPlaylistsResolver,
  ],
  // Spec 156, T007
  exports: [MusicPlaylistsService],
})
export class MusicPlaylistsModule {}
