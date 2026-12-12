import { Module } from '@nestjs/common';
import { QueueModule } from '@/queue/queue.module';
import { TitleStatusModule } from '@/title-status/title-status.module';
import { MediaRootsModule } from '@/media-roots/media-roots.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';
import { MusicModule } from '@/music/music.module';
import { MusicPlaylistsModule } from '@/music-playlists/music-playlists.module';
import { MusicCleanService } from './music-clean.service';
import { MusicCleanResolver } from './music-clean.resolver';

// Spec 146, T004
@Module({
  imports: [
    QueueModule,
    TitleStatusModule,
    MediaRootsModule,
    MediaCapabilitiesModule,
    MusicAcquisitionModule,
    MusicModule,
    MusicPlaylistsModule,
  ],
  providers: [MusicCleanService, MusicCleanResolver],
  exports: [MusicCleanService],
})
export class MusicCleanModule {}
