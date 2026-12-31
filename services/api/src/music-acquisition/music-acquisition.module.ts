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
import { MusicHoldReleaseService } from './music-hold-release.service';
import { MusicConversionService } from './music-conversion.service';
import { MusicFilesService } from './music-files.service';
import { MusicCoverService } from './music-cover.service';
import { MusicLibraryPathsService } from './music-library-paths.service';
import { MusicFilingService } from './music-filing.service';
import { MusicFilingHoldService } from './music-filing-hold.service';
import { MusicRetagService } from './music-retag.service';
import { MusicRetagResolver } from './music-retag.resolver';
import { MusicAlbumTitleService } from './music-album-title.service';
import { MusicAlbumTitleResolver } from './music-album-title.resolver';
import { MusicOwedRetagService } from './music-owed-retag.service';
import { MusicAlbumGainService } from './music-album-gain.service';
import { MusicAlbumGainResolver } from './music-album-gain.resolver';
import { MusicCoverReworkService } from './music-cover-rework.service';
import { MusicCoverReworkResolver } from './music-cover-rework.resolver';
import { MusicCoverCheckService } from './music-cover-check.service';
import { MusicCoverCheckResolver } from './music-cover-check.resolver';
import { YoutubeCookiesService } from './youtube-cookies.service';
import { IndexerSearchModule } from '@/indexer/indexer-search.module';
import { MusicTorrentResolver } from './music-torrent.resolver';
import { MusicTorrentService } from './music-torrent.service';
import {
  MUSIC_TORRENT_ATTACHER,
  MusicFallbackService,
} from './music-fallback.service';
import { MusicTorrentCleanupService } from './music-torrent-cleanup.service';
import { MusicReplaceService } from './music-replace.service';
import { MusicUploadService } from './music-upload.service';
import { MusicUploadResolver } from './music-upload.resolver';
import { MusicDiscVideoService } from './music-disc-video.service';
import { MusicTrackUploadService } from './music-track-upload.service';
import { MusicTrackUploadResolver } from './music-track-upload.resolver';
import { UploadTicketsService } from '@/uploads/upload-tickets.service';
import { AuthModule } from '@/auth/auth.module';
import { RedisModule } from '@/redis/redis.module';
import { MusicTorrentServiceResolver } from './music-torrent-service.resolver';

// Spec 126, T005 T006 T007 T009; Spec 127, T005; Spec 128, T005 T007 T008; Spec 131, T007 T008 T010
@Module({
  imports: [
    QueueModule,
    TitleStatusModule,
    MediaRootsModule,
    MediaCapabilitiesModule,
    SettingsModule,
    MediaServerModule,
    IndexerSearchModule,
    // Spec 170, REQ-5
    AuthModule,
    RedisModule,
  ],
  providers: [
    MusicAcquisitionResolver,
    MusicServiceResolver,
    YoutubeCookiesResolver,
    MusicAcquisitionService,
    MusicReportsService,
    // Spec 149, T003
    MusicHoldReleaseService,
    MusicConversionService,
    MusicFilesService,
    MusicCoverService,
    MusicLibraryPathsService,
    MusicFilingService,
    // Spec 157, T004
    MusicFilingHoldService,
    // Spec 144, T008
    MusicRetagService,
    MusicRetagResolver,
    // Spec 144, T024
    MusicAlbumTitleService,
    MusicAlbumTitleResolver,
    // Spec 154, T009
    MusicOwedRetagService,
    // Spec 178, REQ-10
    MusicAlbumGainService,
    MusicAlbumGainResolver,
    // Spec 153, T007
    MusicCoverReworkService,
    MusicCoverReworkResolver,
    // Spec 182, REQ-7
    MusicCoverCheckService,
    MusicCoverCheckResolver,
    YoutubeCookiesService,
    MusicTorrentResolver,
    MusicTorrentService,
    MusicFallbackService,
    { provide: MUSIC_TORRENT_ATTACHER, useExisting: MusicTorrentService },
    MusicTorrentCleanupService,
    MusicTorrentServiceResolver,
    // Spec 147, T006
    MusicReplaceService,
    MusicUploadService,
    MusicUploadResolver,
    // Spec 170, REQ-5 REQ-6
    UploadTicketsService,
    MusicTrackUploadService,
    MusicTrackUploadResolver,
    // Spec 162, T002
    MusicDiscVideoService,
  ],
  exports: [
    MusicReportsService,
    MusicTorrentService,
    MusicAcquisitionService,
    MusicFilesService,
    MusicConversionService,
    MusicLibraryPathsService,
    MusicFilingService,
    MusicFilingHoldService,
    MusicRetagService,
    MusicAlbumGainService,
    MusicCoverCheckService,
    MusicTorrentCleanupService,
    MusicReplaceService,
    MusicTrackUploadService,
    // Spec 174, REQ-9
    MusicCoverService,
  ],
})
export class MusicAcquisitionModule {}
