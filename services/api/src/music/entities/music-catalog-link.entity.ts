import { Field, ObjectType } from '@nestjs/graphql';
import {
  MusicCatalogLinkReason,
  MusicCatalogSource,
} from './music-catalog.enum';

// Spec 140, REQ-9
@ObjectType()
export class MusicCatalogLink {
  @Field(() => MusicCatalogSource)
  source: MusicCatalogSource;

  @Field()
  sourceId: string;

  @Field(() => String, {
    nullable: true,
    description: "The artist's page in that catalog.",
  })
  sourceUrl: string | null;

  @Field(() => MusicCatalogLinkReason)
  linkedBy: MusicCatalogLinkReason;
}
