import { Module } from '@nestjs/common';
import { DownloadsResolver } from './downloads.resolver';
import { DownloadsService } from './downloads.service';
import { QueueModule } from '@/queue/queue.module';
import { SettingsModule } from '@/settings/settings.module';
import { MediaRootsModule } from '@/media-roots/media-roots.module';
import { TitleStatusModule } from '@/title-status/title-status.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';

// Spec 022, REQ-19; Spec 126, REQ-7 REQ-8
@Module({
  imports: [
    QueueModule,
    SettingsModule,
    MediaRootsModule,
    TitleStatusModule,
    MusicAcquisitionModule,
  ],
  providers: [DownloadsResolver, DownloadsService],
  exports: [DownloadsService],
})
export class DownloadsModule {}
