import { Module } from '@nestjs/common';
import { MoviesResolver } from './movies.resolver';
import { MoviesService } from './movies.service';
import { RedisModule } from '@/redis/redis.module';
import { SettingsModule } from '@/settings/settings.module';
import { LanguagesModule } from '@/languages/languages.module';
import { MediaServerModule } from '@/media-server/media-server.module';
import { MediaCapabilitiesModule } from '@/media/media-capabilities.module';
import { DownloadsModule } from '@/downloads/downloads.module';
import { AcquisitionModule } from '@/acquisition/acquisition.module';
import { CatalogSearchModule } from '@/media/catalog-search.module';
import { ImdbIdsModule } from '@/imdb-ids/imdb-ids.module';
import { TitleStatusModule } from '@/title-status/title-status.module';
import { AutoAcquireQueueModule } from '@/auto-acquire/auto-acquire-queue.module';

@Module({
  imports: [
    RedisModule,
    SettingsModule,
    LanguagesModule,
    MediaServerModule,
    MediaCapabilitiesModule,
    DownloadsModule,
    AcquisitionModule,
    CatalogSearchModule,
    ImdbIdsModule,
    AutoAcquireQueueModule,
    TitleStatusModule,
  ],
  providers: [MoviesResolver, MoviesService],
  exports: [MoviesService],
})
export class MoviesModule {}
