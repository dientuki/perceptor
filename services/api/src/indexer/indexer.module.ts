import { Module } from '@nestjs/common';
import { IndexerResolver } from './indexer.resolver';
import { IndexerSearchModule } from './indexer-search.module';
import { RankingContextService } from './ranking-context.service';
import { SettingsModule } from '@/settings/settings.module';
import { RedisModule } from '@/redis/redis.module';
import { MoviesModule } from '@/movies/movies.module';
import { ShowsModule } from '@/shows/shows.module';
import { SeasonsModule } from '@/seasons/seasons.module';
import { EpisodesModule } from '@/episodes/episodes.module';
import { PreferencesModule } from '@/preferences/preferences.module';
import { LanguagesModule } from '@/languages/languages.module';

@Module({
  imports: [
    IndexerSearchModule,
    SettingsModule,
    RedisModule,
    MoviesModule,
    ShowsModule,
    SeasonsModule,
    EpisodesModule,
    PreferencesModule,
    LanguagesModule,
  ],
  providers: [IndexerResolver, RankingContextService],
  exports: [IndexerSearchModule, RankingContextService],
})
export class IndexerModule {}
