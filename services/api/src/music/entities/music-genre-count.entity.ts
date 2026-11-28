import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 125, REQ-12
@ObjectType()
export class MusicGenreCount {
  @Field()
  name: string;

  @Field(() => Int)
  albumCount: number;
}
