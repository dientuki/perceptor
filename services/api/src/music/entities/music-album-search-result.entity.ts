import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicCatalogSource } from './music-catalog.enum';

// Spec 125, REQ-4
@ObjectType()
export class MusicAlbumSearchResult {
  @Field(() => String, {
    nullable: true,
    description: 'MusicBrainz release-group id.',
  })
  mbid: string | null;

  // Spec 140, REQ-5 REQ-15
  @Field(() => MusicCatalogSource, {
    description: "The catalog this row's identity comes from.",
  })
  source: MusicCatalogSource;

  @Field({ description: "The album's id in `source`." })
  sourceId: string;

  @Field(() => String, {
    nullable: true,
    description: "The album's artist id in `source`.",
  })
  artistSourceId: string | null;

  @Field(() => String, {
    nullable: true,
    description: "The album's page in `source`.",
  })
  sourceUrl: string | null;

  @Field(() => [MusicCatalogSource], {
    description: 'Other catalogs where the same album was found.',
  })
  alsoIn: MusicCatalogSource[];

  @Field()
  title: string;

  @Field()
  artistName: string;

  @Field(() => String, { nullable: true })
  artistMbid: string | null;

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
    description:
      "Perceptor's MusicAlbum.id when anyone registered it, else null.",
  })
  albumId: number | null;

  @Field()
  inLibrary: boolean;
}
