import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import {
  MusicAlbumRenameKind,
  MusicAlbumRenameOutcome,
  MusicAlbumRetagStatus,
  MusicRetagOutcome,
} from '@prisma/client';
import { MusicFileTags } from './music-file-tags.entity';

registerEnumType(MusicAlbumRetagStatus, { name: 'MusicAlbumRetagStatus' });
registerEnumType(MusicRetagOutcome, { name: 'MusicRetagOutcome' });
registerEnumType(MusicAlbumRenameOutcome, { name: 'MusicAlbumRenameOutcome' });
registerEnumType(MusicAlbumRenameKind, { name: 'MusicAlbumRenameKind' });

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

// Spec 144, REQ-21
@ObjectType()
export class MusicAlbumRename {
  @Field()
  fromTitle: string;

  @Field()
  toTitle: string;

  @Field(() => MusicAlbumRenameOutcome, {
    nullable: true,
    description: 'Null while the rename has not run.',
  })
  outcome: MusicAlbumRenameOutcome | null;

  @Field(() => String, { nullable: true })
  reasonKey: string | null;

  // Spec 171, REQ-1
  @Field(() => MusicAlbumRenameKind, {
    description:
      'TITLE for a title change (144), COMPILATION for a compilation switch (REQ-1).',
  })
  kind: MusicAlbumRenameKind;

  // Spec 171, REQ-1
  @Field(() => Boolean, {
    nullable: true,
    description: 'The flag the switch asked for; null for a TITLE rename.',
  })
  toCompilation: boolean | null;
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

  // Spec 153, REQ-8
  @Field({
    description:
      'True for a cover-only retag created by the library cover rework (REQ-8).',
  })
  coverOnly: boolean;

  // Spec 153, REQ-7 REQ-10
  @Field(() => Int, {
    description:
      'Files left untouched because no picture source existed (REQ-7).',
  })
  noCover: number;

  // Spec 144, REQ-21
  @Field(() => MusicAlbumRename, {
    nullable: true,
    description:
      'Set when this retag is a title change (REQ-21); null for a plain retag.',
  })
  rename: MusicAlbumRename | null;
}

// Spec 144, REQ-19 NFR-8
@ObjectType({ description: 'Worker only (service token).' })
export class MusicAlbumRenameDetails {
  @Field(() => Int)
  retagId: number;

  @Field()
  outputRoot: string;

  @Field({ description: 'The current libraryFolder.' })
  fromRelative: string;

  @Field({ description: 'Same parent, recomputed last segment.' })
  toRelative: string;

  // Spec 171, REQ-4
  @Field({
    description: 'The music folder, relative to outputRoot (path_music).',
  })
  musicRelative: string;

  // Spec 171, NFR-2
  @Field({
    description:
      "True when the parent may change (a COMPILATION move, NFR-2); false keeps 144's same-parent check.",
  })
  moveParent: boolean;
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

  // Spec 153, REQ-2
  @Field(() => Int)
  coverQuality: number;

  // Spec 153, REQ-6 REQ-7
  @Field({
    description:
      'True: write only the cover; `tags` is ignored and every existing tag is kept (REQ-6).\nFor a cover-only item `coverPath` is always null; the worker asks for one with\n`stageMusicRetagCover` only when it needs it (REQ-7).',
  })
  coverOnly: boolean;

  // Spec 173, REQ-11
  @Field(() => String, {
    nullable: true,
    description:
      "The track's new path relative to `outputRoot`, same folder and extension, or null to keep the\nname (173 REQ-11). The worker renames after the tags are written.",
  })
  renameTo: string | null;

  // Spec 153, REQ-14
  @Field(() => String, {
    nullable: true,
    description:
      'Cover-only items: path, relative to outputRoot, of a file of the album this same run already\nrewrote. Its embedded picture is written as it is (REQ-14). Null for the first file of the run\nand for any item that is not cover-only.',
  })
  coverCopyFrom: string | null;

  // Spec 153, REQ-14
  @Field(() => [String], {
    description:
      'Cover-only items: paths, relative to outputRoot, of every file of the album Perceptor filed, this\none included, by disc and position. The worker takes the largest embedded picture among them when\nit has nothing to copy (REQ-14). Empty for an item that is not cover-only.',
  })
  coverCandidates: string[];
}
