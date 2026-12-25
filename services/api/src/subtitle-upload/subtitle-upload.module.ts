import { Module } from '@nestjs/common';
import { LibraryLocationModule } from '@/library-location/library-location.module';
import { SubtitleEmbedModule } from '@/subtitle-embed/subtitle-embed.module';
import { SubtitleTranslationModule } from '@/subtitle-translation/subtitle-translation.module';
import { SubtitleUploadResolver } from './subtitle-upload.resolver';
import { SubtitleUploadService } from './subtitle-upload.service';

// Spec 124
@Module({
  imports: [
    SubtitleEmbedModule,
    LibraryLocationModule,
    SubtitleTranslationModule,
  ],
  providers: [SubtitleUploadService, SubtitleUploadResolver],
})
export class SubtitleUploadModule {}
