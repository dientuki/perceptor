import { Module } from '@nestjs/common';
import { RedisModule } from '@/redis/redis.module';
import { SettingsModule } from '@/settings/settings.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { FanartClient } from '@/clients/fanart/client';
import { TheAudioDbClient } from '@/clients/theaudiodb/client';
import { MusicResolver } from './music.resolver';
import { MusicArtistResolver } from './music-artist.resolver';
import { MusicAlbumResolver } from './music-album.resolver';
import { MusicTrackResolver } from './music-track.resolver';
import { MusicSearchService } from './music-search.service';
import { MusicRegistrationService } from './music-registration.service';
import { MusicLibraryService } from './music-library.service';
import { MusicMetadataBackfillService } from './music-metadata-backfill.service';
import { MusicDisambiguationBackfillService } from './music-disambiguation-backfill.service';
import { ArtistImagesService } from './artist-images.service';

// Spec 125, T006; Spec 126, T010; Spec 128, T010; Spec 129, T007; Spec 130, T007; Spec 139, T004
@Module({
  imports: [RedisModule, SettingsModule, MediaCapabilitiesModule, MusicAcquisitionModule],
  providers: [
    MusicBrainzClient,
    MusicResolver,
    MusicArtistResolver,
    MusicAlbumResolver,
    MusicTrackResolver,
    MusicSearchService,
    MusicRegistrationService,
    MusicLibraryService,
    MusicMetadataBackfillService,
    MusicDisambiguationBackfillService,
    FanartClient,
    TheAudioDbClient,
    ArtistImagesService,
  ],
  exports: [MusicBrainzClient, MusicRegistrationService, ArtistImagesService],
})
export class MusicModule {}
