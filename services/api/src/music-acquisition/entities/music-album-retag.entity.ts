import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { MusicAlbumRetagStatus, MusicRetagOutcome } from '@prisma/client';
import { MusicFileTags } from './music-file-tags.entity';

registerEnumType(MusicAlbumRetagStatus, { name: 'MusicAlbumRetagStatus' });
registerEnumType(MusicRetagOutcome, { name: 'MusicRetagOutcome' });

// Spec 144, REQ-9
@ObjectType()
export class MusicAlbumRetagFailure {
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

// Spec 144, REQ-9
@ObjectType()
export class MusicAlbumRetag {
  @Field(() => Int)
  id: number;

  @Field(() => MusicAlbumRetagStatus)
  status: MusicAlbumRetagStatus;

  @Field(() => Int)
  total: number;

  @Field(() => Int)
  processed: number;

  @Field(() => Int)
  retagged: number;

  @Field(() => Int)
  skippedAdopted: number;

  @Field(() => Int)
  missing: number;

  @Field(() => Int)
  failed: number;

  @Field(() => [MusicAlbumRetagFailure])
  failures: MusicAlbumRetagFailure[];

  @Field(() => GraphQLISODateTime)
  startedAt: Date;

  @Field(() => GraphQLISODateTime, { nullable: true })
  finishedAt: Date | null;
}

// Spec 144, REQ-6 REQ-7
@ObjectType({
  description:
    'Worker only (service token). Claims the item, like libraryTagMigrationItem.',
})
export class MusicRetagItemDetails {
  @Field(() => Int)
  id: number;

  @Field()
  outputRoot: string;

  @Field()
  relativePath: string;

  @Field(() => String, { nullable: true })
  coverPath: string | null;

  @Field(() => Int)
  coverSize: number;

  @Field(() => MusicFileTags)
  tags: MusicFileTags;
}
