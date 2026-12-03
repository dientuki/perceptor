import { ObjectType, Field, Int, Float } from '@nestjs/graphql';
import { DownloadError } from '@/downloads/entities/download-error.entity';

// Spec 126, REQ-7 REQ-8
@ObjectType()
export class MusicTrackDownload {
  @Field(() => Int)
  id: number;

  @Field(() => Int)
  trackId: number;

  @Field(() => Int)
  discNumber: number;

  @Field(() => Int)
  position: number;

  @Field()
  title: string;

  @Field(() => String)
  status: string;

  @Field(() => Float, { description: '0..1.' })
  progress: number;

  @Field(() => DownloadError, { nullable: true })
  lastError: DownloadError | null;

  @Field()
  retryable: boolean;
}
