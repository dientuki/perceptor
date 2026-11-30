import { Module } from '@nestjs/common';
import { QueueModule } from '@/queue/queue.module';
import { TitleStatusModule } from '@/title-status/title-status.module';
import { MediaRootsModule } from '@/media-roots/media-roots.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { SettingsModule } from '@/settings/settings.module';
import { MediaServerModule } from '@/media-server/media-server.module';
import { MusicAcquisitionResolver } from './music-acquisition.resolver';
import { MusicServiceResolver } from './music-service.resolver';
import { YoutubeCookiesResolver } from './youtube-cookies.resolver';
import { MusicAcquisitionService } from './music-acquisition.service';
import { MusicReportsService } from './music-reports.service';
import { MusicConversionService } from './music-conversion.service';
import { MusicFilesService } from './music-files.service';
import { MusicCoverService } from './music-cover.service';
import { MusicLibraryPathsService } from './music-library-paths.service';
import { MusicFilingService } from './music-filing.service';
import { YoutubeCookiesService } from './youtube-cookies.service';

// Spec 126, T005 T006 T007 T009; Spec 127, T005; Spec 128, T005 T007 T008
@Module({
  imports: [QueueModule, TitleStatusModule, MediaRootsModule, MediaCapabilitiesModule, SettingsModule, MediaServerModule],
  providers: [
    MusicAcquisitionResolver,
    MusicServiceResolver,
    YoutubeCookiesResolver,
    MusicAcquisitionService,
    MusicReportsService,
    MusicConversionService,
    MusicFilesService,
    MusicCoverService,
    MusicLibraryPathsService,
    MusicFilingService,
    YoutubeCookiesService,
  ],
  exports: [MusicAcquisitionService, MusicFilesService, MusicConversionService, MusicLibraryPathsService, MusicFilingService],
})
export class MusicAcquisitionModule {}
