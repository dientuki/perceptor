import { Module } from '@nestjs/common';
import { RedisModule } from '@/redis/redis.module';
import { QueueModule } from '@/queue/queue.module';
import { TitleStatusModule } from '@/title-status/title-status.module';
import { SettingsModule } from '@/settings/settings.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';
import { APPLE_COVER_RESOLVER } from '@/music-acquisition/music-cover.service';
import { MUSIC_ENRICHMENT_PRIORITY } from '@/music-acquisition/enrichment-priority';
import { MusicBrainzClient } from '@/clients/musicbrainz/client';
import { FanartClient } from '@/clients/fanart/client';
import { TheAudioDbClient } from '@/clients/theaudiodb/client';
import { DiscogsClient } from '@/clients/discogs/client';
import { ItunesClient } from '@/clients/itunes/client';
import { AppleCoverService } from './catalog/apple-cover.service';
import { CatalogSourcesService } from './catalog/catalog-sources.service';
import { MusicResolver } from './music.resolver';
import { MusicArtistResolver } from './music-artist.resolver';
import { MusicAlbumResolver } from './music-album.resolver';
import { MusicEditionLabelService } from './music-edition-label.service';
import { MusicTrackResolver } from './music-track.resolver';
import { MusicSearchService } from './music-search.service';
import { MusicRegistrationService } from './music-registration.service';
import { MusicLibraryService } from './music-library.service';
import { MusicAlbumGenresService } from './music-album-genres.service';
import { MusicAlbumGenresResolver } from './music-album-genres.resolver';
import { MusicAlbumCoverService } from './music-album-cover.service';
import { MusicAlbumCoverResolver } from './music-album-cover.resolver';
import { MusicMetadataBackfillService } from './music-metadata-backfill.service';
import { MusicDisambiguationBackfillService } from './music-disambiguation-backfill.service';
import { ArtistImagesService } from './artist-images.service';
import { MusicCatalogLinkService } from './music-catalog-link.service';
import { MusicEnrichmentService } from './music-enrichment.service';
import { TrackArtistLinksService } from './track-artist-links.service';
import { MusicCompilationService } from './music-compilation.service';
import { MusicCompilationResolver } from './music-compilation.resolver';
import { MusicTrackArtistsBackfillService } from './music-track-artists-backfill.service';
import { MusicCreditRepairService } from './music-credit-repair.service';
import { MusicCatalogBackfillService } from './music-catalog-backfill.service';
import { MusicNewReleasesService } from './music-new-releases.service';
import { MusicArtistMergeService } from './music-artist-merge.service';
import { MusicAlbumFoldService } from './music-album-fold.service';
import { MusicAppleDedupService } from './music-apple-dedup.service';
import { MusicArtistCountryBackfillService } from './music-artist-country-backfill.service';
import { MusicReadableNamesService } from './music-readable-names.service';
import { MusicReadableNamesResolver } from './music-readable-names.resolver';
import { MusicTrackDetailsService } from './music-track-details.service';
import { MusicTrackDetailsResolver } from './music-track-details.resolver';

// Spec 125, T006; Spec 126, T010; Spec 128, T010; Spec 129, T007; Spec 130, T007; Spec 139, T004; Spec 140, T008 T011 T012 T014
@Module({
  imports: [
    RedisModule,
    QueueModule,
    TitleStatusModule,
    SettingsModule,
    MediaCapabilitiesModule,
    MusicAcquisitionModule,
  ],
  providers: [
    MusicBrainzClient,
    MusicResolver,
    MusicArtistResolver,
    MusicAlbumResolver,
    // Spec 148, REQ-11
    MusicEditionLabelService,
    // Spec 169, T006
    MusicReadableNamesService,
    MusicReadableNamesResolver,
    // Spec 173, T004
    MusicTrackDetailsService,
    MusicTrackDetailsResolver,
    MusicTrackResolver,
    MusicSearchService,
    MusicRegistrationService,
    MusicLibraryService,
    // Spec 144, T007
    MusicAlbumGenresService,
    MusicAlbumGenresResolver,
    MusicAlbumCoverService,
    MusicAlbumCoverResolver,
    MusicMetadataBackfillService,
    MusicDisambiguationBackfillService,
    FanartClient,
    TheAudioDbClient,
    ArtistImagesService,
    DiscogsClient,
    ItunesClient,
    CatalogSourcesService,
    // Spec 174, T005
    AppleCoverService,
    // Spec 174, REQ-2
    { provide: APPLE_COVER_RESOLVER, useExisting: AppleCoverService },
    MusicCatalogLinkService,
    MusicEnrichmentService,
    // Spec 157, T006
    { provide: MUSIC_ENRICHMENT_PRIORITY, useExisting: MusicEnrichmentService },
    // Spec 154, T006
    TrackArtistLinksService,
    // Spec 154, T010
    MusicCompilationService,
    MusicCompilationResolver,
    // Spec 154, T012
    MusicTrackArtistsBackfillService,
    // Spec 154, REQ-17
    MusicCreditRepairService,
    MusicCatalogBackfillService,
    // Spec 155, REQ-1 REQ-3
    MusicNewReleasesService,
    // Spec 168, REQ-1
    MusicArtistMergeService,
    // Spec 150, T016
    MusicAlbumFoldService,
    // Spec 150, REQ-17 REQ-18
    MusicAppleDedupService,
    // Spec 142, REQ-3 REQ-16
    MusicArtistCountryBackfillService,
  ],
  exports: [
    MusicBrainzClient,
    MusicRegistrationService,
    ArtistImagesService,
    CatalogSourcesService,
    AppleCoverService,
    // Spec 145, REQ-11
    MusicLibraryService,
  ],
})
export class MusicModule {}
