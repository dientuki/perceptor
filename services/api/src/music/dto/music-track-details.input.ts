import { Field, InputType, Int } from '@nestjs/graphql';

// Spec 173, REQ-5
@InputType()
export class MusicTrackArtistInput {
  @Field(() => Int, {
    nullable: true,
    description: 'An artist row. Exactly one of artistId and name is set.',
  })
  artistId?: number | null;

  @Field(() => String, {
    nullable: true,
    description:
      'A plain name kept from the catalog credit (REQ-2), 1 to 512 characters.',
  })
  name?: string | null;
}
