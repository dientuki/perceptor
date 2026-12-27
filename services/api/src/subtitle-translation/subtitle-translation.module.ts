import { Module } from '@nestjs/common';
import { LibraryLocationModule } from '@/library-location/library-location.module';
import { LlmModule } from '@/llm/llm.module';
import { MediaRootsModule } from '@/media-roots/media-roots.module';
import { QueueModule } from '@/queue/queue.module';
import { SubtitleEmbedModule } from '@/subtitle-embed/subtitle-embed.module';
import { SubtitleTranslationStaging } from './staging';
import { SubtitleTranslationRequestService } from './subtitle-translation-request.service';
import { SubtitleTranslationRunQueueService } from './subtitle-translation-run-queue.service';
import { SubtitleTranslationDriver } from './subtitle-translation.driver';
import {
  EpisodeSubtitleTranslationFieldsResolver,
  MovieSubtitleTranslationFieldsResolver,
  SubtitleTranslationResolver,
} from './subtitle-translation.resolver';
import { SubtitleTranslationService } from './subtitle-translation.service';

// Spec 105, REQ-10
@Module({
  imports: [
    LibraryLocationModule,
    LlmModule,
    MediaRootsModule,
    QueueModule,
    SubtitleEmbedModule,
  ],
  providers: [
    SubtitleTranslationStaging,
    SubtitleTranslationRunQueueService,
    SubtitleTranslationDriver,
    SubtitleTranslationService,
    SubtitleTranslationRequestService,
    SubtitleTranslationResolver,
    MovieSubtitleTranslationFieldsResolver,
    EpisodeSubtitleTranslationFieldsResolver,
  ],
  exports: [SubtitleTranslationDriver, SubtitleTranslationRequestService],
})
export class SubtitleTranslationModule {}
