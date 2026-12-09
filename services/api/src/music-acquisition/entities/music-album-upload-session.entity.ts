import { Field, Int, ObjectType } from '@nestjs/graphql';

// Spec 147, REQ-4
@ObjectType()
export class MusicAlbumUploadSession {
  @Field(() => Int)
  mediaSourceId: number;

  @Field(() => Int)
  albumId: number;
}
