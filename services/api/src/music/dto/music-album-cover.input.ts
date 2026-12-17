import { Field, InputType } from '@nestjs/graphql';

// Spec 174, REQ-8
@InputType()
export class MusicAlbumCoverInput {
  @Field(() => String, {
    description:
      "The picture's bytes, base64-encoded, as picked. At most 15 MiB decoded (REQ-8).",
  })
  contentBase64: string;
}
