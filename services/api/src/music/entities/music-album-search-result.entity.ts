import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 125, REQ-4
@ObjectType()
export class MusicAlbumSearchResult {
  @Field({ description: 'MusicBrainz release-group id.' })
  mbid: string;

  @Field()
  title: string;

  @Field()
  artistName: string;

  @Field()
  artistMbid: string;

  @Field(() => String, { nullable: true })
  primaryType: string | null;

  @Field(() => [String])
  secondaryTypes: string[];

  @Field(() => Int, { nullable: true })
  year: number | null;

  @Field(() => String, { nullable: true })
  coverUrl: string | null;

  @Field(() => Int, {
    nullable: true,
    description: "Perceptor's MusicAlbum.id when anyone registered it, else null.",
  })
  albumId: number | null;

  @Field()
  inLibrary: boolean;
}
