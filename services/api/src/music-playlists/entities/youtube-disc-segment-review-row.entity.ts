import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 162, REQ-17
@ObjectType({ description: '0.4.0, REQ-17.' })
export class YoutubeDiscSegmentReviewRow {
  @Field(() => Int)
  position: number;

  @Field(() => String)
  trackTitle: string;

  @Field(() => Int, {
    nullable: true,
    description:
      'null when the track has no catalog duration; its row is never marked.',
  })
  trackDurationMs: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      "REQ-5's window for this track, max(8 s, 8 %); null when trackDurationMs is null.",
  })
  toleranceMs: number | null;

  @Field(() => Int)
  startMs: number;

  @Field(() => Int)
  endMs: number;
}
