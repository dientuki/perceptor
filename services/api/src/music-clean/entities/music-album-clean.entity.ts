import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { MusicAlbumCleanStatus, MusicCleanOutcome } from '@prisma/client';

registerEnumType(MusicAlbumCleanStatus, { name: 'MusicAlbumCleanStatus' });
registerEnumType(MusicCleanOutcome, { name: 'MusicCleanOutcome' });

// Spec 146, REQ-9
@ObjectType()
export class MusicAlbumCleanFailure {
  @Field(() => Int)
  trackId: number;

  @Field(() => Int)
  discNumber: number;

  @Field(() => Int)
  position: number;

  @Field()
  title: string;

  @Field()
  reasonKey: string;
}

// Spec 146, REQ-9 REQ-11
@ObjectType()
export class MusicAlbumClean {
  @Field(() => Int)
  id: number;

  @Field(() => MusicAlbumCleanStatus)
  status: MusicAlbumCleanStatus;

  @Field(() => Int)
  total: number;

  @Field(() => Int)
  processed: number;

  @Field(() => Int)
  deleted: number;

  @Field(() => Int)
  skippedAdopted: number;

  @Field(() => Int)
  missing: number;

  @Field(() => Int)
  failed: number;

  @Field(() => [MusicAlbumCleanFailure])
  failures: MusicAlbumCleanFailure[];

  @Field({
    description:
      'True when the album is to be removed once the clean succeeds (REQ-11).',
  })
  removeAfter: boolean;

  @Field({
    description:
      'True once that removal ran. False while pending, or when it was abandoned.',
  })
  removed: boolean;

  @Field(() => GraphQLISODateTime)
  startedAt: Date;

  @Field(() => GraphQLISODateTime, { nullable: true })
  finishedAt: Date | null;

  @Field({
    description:
      'True when the album switches edition once the clean succeeds (151 REQ-3).',
  })
  switchAfter: boolean;

  @Field({
    description:
      'True once that switch ran. False while pending, or when it was abandoned (REQ-3, NFR-3).',
  })
  switched: boolean;
}

// Spec 146, REQ-3 NFR-1
@ObjectType({
  description:
    'Worker only (service token). Claims the item, like musicRetagItem.',
})
export class MusicCleanItemDetails {
  @Field(() => Int)
  id: number;

  @Field()
  outputRoot: string;

  @Field()
  relativePath: string;

  @Field()
  albumFolder: string;
}
