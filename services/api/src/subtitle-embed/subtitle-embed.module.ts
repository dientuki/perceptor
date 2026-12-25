import { Module } from '@nestjs/common';
import { MediaServerModule } from '@/media-server/media-server.module';
import { MediaRootsModule } from '@/media-roots/media-roots.module';
import { QueueModule } from '@/queue/queue.module';
import { ActiveEmbedGuardModule } from './active-embed-guard.module';
import { SubtitleEmbedService } from './subtitle-embed.service';
import { SubtitleUploadStaging } from './upload-staging';
import { EmbedSettled } from './embed-settled';
import { SubtitleEmbedSyncService } from './subtitle-embed-sync.service';
import {
  EpisodeSubtitleEmbedFieldsResolver,
  MovieSubtitleEmbedFieldsResolver,
  SubtitleEmbedResolver,
} from './subtitle-embed.resolver';

// Spec 101
@Module({
  imports: [
    MediaServerModule,
    MediaRootsModule,
    QueueModule,
    ActiveEmbedGuardModule,
  ],
  providers: [
    SubtitleEmbedService,
    SubtitleEmbedSyncService,
    SubtitleUploadStaging,
    EmbedSettled,
    SubtitleEmbedResolver,
    MovieSubtitleEmbedFieldsResolver,
    EpisodeSubtitleEmbedFieldsResolver,
  ],
  exports: [SubtitleEmbedService, SubtitleUploadStaging, EmbedSettled],
})
export class SubtitleEmbedModule {}
