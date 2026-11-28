import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 125, REQ-4
@ObjectType()
export class MusicArtistSearchResult {
  @Field()
  mbid: string;

  @Field()
  name: string;

  @Field(() => String, { nullable: true })
  disambiguation: string | null;

  @Field(() => String, { nullable: true })
  artistType: string | null;

  @Field(() => String, { nullable: true })
  country: string | null;

  @Field(() => Int, {
    nullable: true,
    description: "Perceptor's MusicArtist.id when anyone registered it, else null.",
  })
  artistId: number | null;

  @Field({ description: 'True when the caller holds at least one album of this artist.' })
  inLibrary: boolean;
}
