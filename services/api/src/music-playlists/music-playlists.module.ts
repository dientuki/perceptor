import { Module } from '@nestjs/common';
import { RedisModule } from '@/redis/redis.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { MusicModule } from '@/music/music.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';
import { SpotifyEmbedClient } from '@/clients/spotify-embed/client';
import { MusicPlaylistsResolver } from './music-playlists.resolver';
import { MusicPlaylistsService } from './music-playlists.service';
import { PlaylistRunService } from './playlist-run.service';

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
    PlaylistRunService,
    MusicPlaylistsService,
    MusicPlaylistsResolver,
  ],
})
export class MusicPlaylistsModule {}
