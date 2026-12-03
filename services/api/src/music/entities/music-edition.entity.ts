import { ObjectType, Field, Int } from '@nestjs/graphql';

// Spec 125, REQ-8
@ObjectType()
export class MusicEdition {
  @Field({ description: 'MusicBrainz release id.' })
  mbid: string;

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
