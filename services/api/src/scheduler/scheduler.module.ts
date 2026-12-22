import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { PrismaModule } from '@/prisma/prisma.module';
import { SettingsModule } from '@/settings/settings.module';
import { IndexerModule } from '@/indexer/indexer.module';
import { EpisodesModule } from '@/episodes/episodes.module';
import { ShowsModule } from '@/shows/shows.module';
import { MoviesModule } from '@/movies/movies.module';
import { TmdbListsModule } from '@/tmdb-lists/tmdb-lists.module';
import { MusicModule } from '@/music/music.module';
import { MusicAcquisitionModule } from '@/music-acquisition/music-acquisition.module';
import { AutoAcquireQueueModule } from '@/auto-acquire/auto-acquire-queue.module';
import { AutoAcquireDriver } from './auto-acquire.driver';
import { SchedulerResolver } from './scheduler.resolver';
import { SchedulerService } from './scheduler.service';
import { SchedulerCatchUpService } from './scheduler-catch-up.service';
import { RefreshMoviesTask } from './tasks/refresh-movies.task';
import { RefreshShowsTask } from './tasks/refresh-shows.task';
import { RefreshEpisodesTask } from './tasks/refresh-episodes.task';
import { AcquireEpisodesTask } from './tasks/acquire-episodes.task';
import { AcquireMoviesTask } from './tasks/acquire-movies.task';
import { ImportListsTask } from './tasks/import-lists.task';
import { RefreshArtistImagesTask } from './tasks/refresh-artist-images.task';
import { RefreshArtistsTask } from './tasks/refresh-artists.task';
import { AcquireMusicTask } from './tasks/acquire-music.task';

@Module({
  imports: [
    ScheduleModule.forRoot(),
    PrismaModule,
    SettingsModule,
    IndexerModule,
    EpisodesModule,
    ShowsModule,
    MoviesModule,
    TmdbListsModule,
    MusicModule,
    MusicAcquisitionModule,
    AutoAcquireQueueModule,
  ],
  providers: [
    SchedulerResolver,
    SchedulerService,
    SchedulerCatchUpService,
    AutoAcquireDriver,
    RefreshMoviesTask,
    RefreshShowsTask,
    RefreshEpisodesTask,
    AcquireMoviesTask,
    AcquireEpisodesTask,
    ImportListsTask,
    RefreshArtistImagesTask,
    RefreshArtistsTask,
    AcquireMusicTask,
  ],
  exports: [SchedulerService],
})
export class SchedulerModule {}
