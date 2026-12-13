import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicCatalogSource } from './music-catalog.enum';

// Spec 125, REQ-4
@ObjectType()
export class MusicArtistSearchResult {
  @Field(() => String, { nullable: true })
  mbid: string | null;

  // Spec 140, REQ-5 REQ-15
  @Field(() => MusicCatalogSource, {
    description: "The catalog this row's identity comes from.",
  })
  source: MusicCatalogSource;

  @Field({ description: "The artist's id in `source`." })
  sourceId: string;

  @Field(() => String, {
    nullable: true,
    description: "The artist's page in `source`.",
  })
  sourceUrl: string | null;

  @Field(() => [MusicCatalogSource], {
    description: 'Other catalogs where the same artist was found.',
  })
  alsoIn: MusicCatalogSource[];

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
    description:
      "Perceptor's MusicArtist.id when anyone registered it, else null.",
  })
  artistId: number | null;

  // Spec 130, REQ-14
  @Field(() => String, {
    nullable: true,
    description:
      'Band logo URL, from the registered artist or the catalog cache; null when unknown (spec 130, REQ-14).',
  })
  logoUrl: string | null;

  // Spec 130, REQ-14
  @Field(() => String, {
    nullable: true,
    description:
      'Artist photo URL, from the registered artist or the catalog cache; null when unknown (spec 130, REQ-14).',
  })
  thumbUrl: string | null;

  @Field({
    description:
      'True when the caller holds at least one album of this artist.',
  })
  inLibrary: boolean;
}
