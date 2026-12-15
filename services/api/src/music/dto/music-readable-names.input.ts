import { Field, InputType, Int } from '@nestjs/graphql';

// Spec 169, REQ-4
@InputType()
export class MusicReadableTrackInput {
  @Field(() => Int)
  trackId: number;

  @Field(() => String, {
    nullable: true,
    description:
      'Null, empty or equal to the catalog title removes the readable title.',
  })
  title?: string | null;
}

// Spec 169, REQ-4
@InputType()
export class MusicReadableArtistInput {
  @Field(() => Int)
  artistId: number;

  @Field(() => String, {
    nullable: true,
    description:
      'Null, empty or equal to the catalog name removes the readable name.',
  })
  name?: string | null;
}
