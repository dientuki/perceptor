import { Module } from '@nestjs/common';
import { ProcessJobsResolver } from './process-jobs.resolver';
import { ProcessJobsService } from './process-jobs.service';
import { SettingsModule } from '@/settings/settings.module';
import { MediaRootsModule } from '@/media-roots/media-roots.module';
import { MediaServerModule } from '@/media-server/media-server.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { QueueModule } from '@/queue/queue.module';
import { TitleStatusModule } from '@/title-status/title-status.module';
import { DownloadsModule } from '@/downloads/downloads.module';
import { LanguagesModule } from '@/languages/languages.module';
import { SubtitleSearchRequestModule } from '@/subtitle-search/subtitle-search-request.module';
import { LibraryTagsModule } from '@/library-tags/library-tags.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';
import { MusicCleanModule } from '@/music-clean/music-clean.module';
import { MusicDevicesModule } from '@/music-devices/music-devices.module';
import { SubtitleTranslationModule } from '@/subtitle-translation/subtitle-translation.module';

@Module({
  imports: [
    SettingsModule,
    MediaRootsModule,
    MediaServerModule,
    MediaCapabilitiesModule,
    QueueModule,
    TitleStatusModule,
    DownloadsModule,
    SubtitleSearchRequestModule,
    LanguagesModule,
    LibraryTagsModule,
    MusicAcquisitionModule,
    // Spec 146, T006
    MusicCleanModule,
    // Spec 156, T006
    MusicDevicesModule,
    // Spec 105, NFR-2
    SubtitleTranslationModule,
  ],
  providers: [ProcessJobsResolver, ProcessJobsService],
})
export class ProcessJobsModule {}
