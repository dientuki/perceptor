import { Module } from '@nestjs/common';
import { QueueModule } from '@/queue/queue.module';
import { RedisModule } from '@/redis/redis.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { TitleStatusModule } from '@/title-status/title-status.module';
import { MusicModule } from '@/music/music.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { MusicPlaylistsResolver } from './music-playlists.resolver';
import { MusicPlaylistsService } from './music-playlists.service';
import { PlaylistRunService } from './playlist-run.service';
import { SpotifyLinkService } from './spotify-link.service';
import { PlaylistTrackResolver } from './playlist-track-resolver';
import { SpotifyAlbumRegistrar } from './spotify-album-registrar';
import { SPOTIFY_ALBUM_TRACKS } from '@/music/spotify-album-tracks';
import { AppleTrackStep } from './apple-track-step';
import { YoutubeAlbumRegistrar } from './youtube-album-registrar';
import { YoutubeAlbumImportResolver } from './youtube-album-import.resolver';
import { YoutubeLinkService } from './youtube-link.service';
import { YoutubePlaylistReadService } from './youtube-playlist-read.service';
import { MusicAlbumDiscPlaylistService } from './music-album-disc-playlist.service';
import { MusicAlbumDiscPlaylistResolver } from './music-album-disc-playlist.resolver';
import { YoutubePlaylistServiceResolver } from './youtube-playlist-service.resolver';

// Spec 129, T007
@Module({
  imports: [
    RedisModule,
    QueueModule,
    MediaCapabilitiesModule,
    MusicModule,
    MusicAcquisitionModule,
    TitleStatusModule,
  ],
  providers: [
    SpotifyEmbedClient,
    SpotifyAlbumRegistrar,
    { provide: SPOTIFY_ALBUM_TRACKS, useExisting: SpotifyAlbumRegistrar },
    AppleTrackStep,
    PlaylistTrackResolver,
    PlaylistRunService,
    SpotifyLinkService,
    MusicPlaylistsService,
    MusicPlaylistsResolver,
    // Spec 161, T003
    YoutubePlaylistReadService,
    YoutubePlaylistServiceResolver,
    YoutubeLinkService,
    YoutubeAlbumRegistrar,
    YoutubeAlbumImportResolver,
    // Spec 161, T009
    MusicAlbumDiscPlaylistService,
    MusicAlbumDiscPlaylistResolver,
  ],
  // Spec 156, T007
  exports: [
    MusicPlaylistsService,
    YoutubePlaylistReadService,
    MusicAlbumDiscPlaylistService,
  ],
})
export class MusicPlaylistsModule {}
