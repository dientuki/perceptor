import { Field, InputType, Int } from '@nestjs/graphql';

// Spec 162, REQ-19
@InputType({ description: '0.4.0, REQ-19.' })
export class YoutubeDiscSegmentInput {
  @Field(() => Int)
  startMs: number;

  @Field(() => Int)
  endMs: number;
}
