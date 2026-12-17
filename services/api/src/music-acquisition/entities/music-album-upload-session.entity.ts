import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 147, REQ-4
@ObjectType()
export class MusicAlbumUploadSession {
  @Field(() => Int)
  mediaSourceId: number;

  @Field(() => Int)
  albumId: number;

  // Spec 172, REQ-1
  @Field(() => Int, {
    nullable: true,
    description:
      "Since 172: the disc a disc session covers; null for 147's album session.",
  })
  discNumber?: number | null;
}
