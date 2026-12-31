import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 182, REQ-4 REQ-6
@ObjectType()
export class MusicAlbumCoverMismatchTrack {
  @Field(() => Int)
  trackId: number;

  @Field(() => Int)
  discNumber: number;

  @Field(() => Int)
  position: number;

  @Field({ description: 'The effective title (169).' })
  title: string;

  @Field({
    description:
      'True when Perceptor adopted the file and will never write it (REQ-6).',
  })
  adopted: boolean;
}

// Spec 182, REQ-4 REQ-5
@ObjectType()
export class MusicAlbumCoverMismatch {
  @Field(() => [MusicAlbumCoverMismatchTrack], {
    description:
      'Tracks whose picture is not the album picture, by disc and position. Never empty.',
  })
  tracks: MusicAlbumCoverMismatchTrack[];

  @Field({
    description:
      'True when filed, non-adopted tracks differ among themselves, so a retag can help (REQ-5).',
  })
  fixable: boolean;
}
