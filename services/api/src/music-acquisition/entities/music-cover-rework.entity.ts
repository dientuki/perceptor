import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { MusicCoverReworkStatus } from '@prisma/client';

registerEnumType(MusicCoverReworkStatus, { name: 'MusicCoverReworkStatus' });

// Spec 153, REQ-10
@ObjectType()
export class MusicCoverRework {
  @Field(() => Int)
  id: number;

  @Field(() => MusicCoverReworkStatus)
  status: MusicCoverReworkStatus;

  @Field(() => Int)
  albumsTotal: number;

  @Field(() => Int)
  albumsProcessed: number;

  @Field(() => Int)
  albumsSkippedBusy: number;

  @Field(() => Int)
  reworked: number;

  @Field(() => Int)
  skippedAdopted: number;

  @Field(() => Int)
  missing: number;

  @Field(() => Int)
  noCover: number;

  @Field(() => Int)
  failed: number;

  @Field(() => GraphQLISODateTime)
  startedAt: Date;

  @Field(() => GraphQLISODateTime, { nullable: true })
  finishedAt: Date | null;
}
