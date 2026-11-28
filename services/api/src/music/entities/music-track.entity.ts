import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 125, REQ-9
@ObjectType()
export class MusicTrack {
  @Field(() => Int)
  id: number;

  @Field()
  recordingMbid: string;

  @Field(() => Int)
  discNumber: number;

  @Field(() => Int)
  position: number;

  @Field()
  title: string;

  @Field(() => Int, { nullable: true, description: 'Milliseconds.' })
  durationMs: number | null;

  @Field(() => [String])
  isrcs: string[];
}
