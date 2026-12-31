import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { MusicCoverCheckOutcome, MusicCoverCheckStatus } from '@prisma/client';

registerEnumType(MusicCoverCheckStatus, { name: 'MusicCoverCheckStatus' });
registerEnumType(MusicCoverCheckOutcome, { name: 'MusicCoverCheckOutcome' });

// Spec 182, REQ-7
@ObjectType()
export class MusicCoverCheck {
  @Field(() => Int)
  id: number;

  @Field(() => MusicCoverCheckStatus)
  status: MusicCoverCheckStatus;

  @Field(() => Int)
  total: number;

  @Field(() => Int, {
    description: 'Items with an outcome: read, missing and failed.',
  })
  processed: number;

  @Field(() => Int)
  missing: number;

  @Field(() => Int)
  failed: number;

  @Field(() => GraphQLISODateTime)
  startedAt: Date;

  @Field(() => GraphQLISODateTime, { nullable: true })
  finishedAt: Date | null;
}

// Spec 182, REQ-7
@ObjectType({ description: 'Worker only (service token).' })
export class MusicCoverCheckItemDetails {
  @Field(() => Int)
  id: number;

  @Field()
  outputRoot: string;

  @Field()
  relativePath: string;
}
