import { ObjectType, Field, ID, Int } from '@nestjs/graphql';
import { Season } from './season.entity';
import { Language } from '@/languages/entities/language.entity';
import { ContentKind } from '@/media/entities/content-kind.enum';
import { GrainMode } from '@/media/entities/grain-mode.enum';

// Field-for-field twin of Movie (movies/entities/movies.entity.ts), minus the
// film-only file/source fields and plus seasonsSyncedAt — with one exception:
// `seasons`, which Movie has no equivalent of. `status` is a plain `string`
// on purpose even though the Prisma column is the MediaStatus enum:
// Movie.status already crosses the boundary as String! and web hand-retypes
// both listings, so a GraphQL enum here alone would make the two structurally
// different (see 007-library-listing/plan.md § Contract Freeze).
@ObjectType()
export class Show {
  @Field(() => ID)
  id: number;

  @Field(() => Int)
  tmdbId: number;

  @Field()
  title: string;

  @Field({ nullable: true })
  overview?: string;

  @Field({ nullable: true })
  posterUrl?: string;

  @Field({ nullable: true })
  releaseDate?: Date;

  @Field()
  originalLanguage: string;

  @Field(() => ContentKind)
  contentKind: ContentKind;

  // Spec 092, REQ-3
  @Field(() => GrainMode)
  grainMode: GrainMode;

  @Field({
    description:
      "True when this series' episodes are filed without re-encoding (177 REQ-11).",
  })
  skipEncode: boolean;

  @Field()
  status: string;

  @Field({ nullable: true })
  seasonsSyncedAt?: Date;

  @Field()
  createdAt: Date;

  @Field()
  updatedAt: Date;

  @Field(() => [Season])
  seasons: Season[];

  // The calling user's own per-title preference, split by kind
  // (039-per-title-language-split) — never the merged set of every owner
  // (011-av1-transcode). Resolved by ShowsResolver, not included by
  // ShowsService.findOneFromDb, so listing this show does not trigger the
  // resolve unless the client actually selects the field.
  @Field(() => [Language])
  audioLanguages: Language[];

  @Field(() => [Language])
  subtitleLanguages: Language[];

  // Spec 039, REQ-9; Spec 039, REQ-11
  @Field()
  audioMandatory: boolean;

  // Spec 109, REQ-15
  @Field()
  autoAcquire: boolean;

  // Spec 137, REQ-5
  @Field({ description: "The caller's own switch (137 REQ-5)." })
  allowMissingOriginalAudio: boolean;

  // How many *other* users have this series in their library (067).
  // Populated by the resolver only when selected; never by listings.
  @Field(() => Int, {
    description:
      'How many *other* users have this series in their library. 0 when the caller is the last owner.',
  })
  otherOwners: number;
}
