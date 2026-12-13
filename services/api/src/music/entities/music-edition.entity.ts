import { ObjectType, Field, Int } from '@nestjs/graphql';
import { MusicCatalogSource } from './music-catalog.enum';

// Spec 125, REQ-8
@ObjectType()
export class MusicEdition {
  // Spec 142, REQ-13
  @Field(() => String, {
    nullable: true,
    description: 'MusicBrainz release id; null for an Apple Music edition.',
  })
  mbid: string | null;

  @Field(() => MusicCatalogSource, {
    description: 'The catalog this edition comes from.',
  })
  source: MusicCatalogSource;

  @Field({
    description:
      "The edition's id in `source` (the release MBID for MUSICBRAINZ, the collection id for ITUNES).",
  })
  sourceId: string;

  @Field(() => String, {
    nullable: true,
    description:
      'ISO 3166-1 alpha-2 storefront the edition was read from (ITUNES only).',
  })
  storefront: string | null;

  @Field()
  title: string;

  @Field(() => String, { nullable: true })
  date: string | null;

  @Field(() => String, { nullable: true })
  country: string | null;

  @Field(() => String, { nullable: true })
  format: string | null;

  @Field(() => Int)
  trackCount: number;

  @Field(() => String, { nullable: true })
  disambiguation: string | null;

  @Field()
  selected: boolean;
}
