import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 172, REQ-3
@ObjectType()
export class MusicAlbumDiscCounts {
  @Field(() => Int)
  discNumber: number;

  @Field(() => Int, {
    description:
      'Tracks of the disc holding a library file, filed or adopted (REQ-3).',
  })
  libraryFileCount: number;

  @Field(() => Boolean, {
    description:
      'True while a track of the disc has an acquisition in flight (REQ-3).',
  })
  acquisitionInFlight: boolean;

  @Field(() => Int, {
    nullable: true,
    description: 'The open disc upload session of this disc, if any (REQ-10).',
  })
  openUploadSessionId?: number | null;
}
