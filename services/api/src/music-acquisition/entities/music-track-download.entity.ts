import {
  ObjectType,
  Field,
  Int,
  Float,
  GraphQLISODateTime,
} from '@nestjs/graphql';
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

  // Spec 157, REQ-4
  @Field(() => GraphQLISODateTime, {
    nullable: true,
    description:
      "While this track is converted but its filing waits for the album's MusicBrainz enrichment (157), the moment the wait ends at the latest. Null otherwise.",
  })
  filingHeldUntil: Date | null;

  // Spec 165, REQ-3
  @Field(() => Int, {
    nullable: true,
    description:
      "The track's own catalog duration, for the manual match (165 REQ-3).",
  })
  trackDurationMs: number | null;

  // Spec 165, REQ-5
  @Field({
    description:
      "True when an owner assigned this row's file by hand (165 REQ-5).",
  })
  matchedByHand: boolean;
}
