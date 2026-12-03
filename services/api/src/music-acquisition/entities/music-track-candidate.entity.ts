import { ObjectType, Field, Int, Float } from '@nestjs/graphql';
import { MusicCandidateKind } from './music-candidate-kind.enum';

// Spec 126, REQ-3 REQ-6
@ObjectType()
export class MusicTrackCandidate {
  @Field()
  videoId: string;

  @Field()
  title: string;

  @Field(() => String, { nullable: true })
  channel: string | null;

  @Field(() => Int, { nullable: true })
  durationMs: number | null;

  @Field(() => MusicCandidateKind)
  kind: MusicCandidateKind;

  @Field(() => Float, { description: '0..1, as scored by the music service.' })
  score: number;

  @Field()
  passed: boolean;

  @Field(() => String, { nullable: true })
  thumbnailUrl: string | null;

  @Field()
  watchUrl: string;

  @Field()
  selected: boolean;
}
