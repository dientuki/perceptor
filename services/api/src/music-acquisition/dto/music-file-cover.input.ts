import { Field, InputType } from '@nestjs/graphql';
import { IsOptional, IsString } from 'class-validator';

// Spec 182, REQ-3 NFR-3
@InputType({
  description:
    "Since 182. Sent by the worker after it read a file's embedded front cover.",
})
export class MusicFileCoverInput {
  @Field(() => String, {
    nullable: true,
    description:
      "Lower-case hex SHA-256 of the picture's bytes; null when the file has no picture.",
  })
  @IsOptional()
  @IsString()
  sha256?: string | null;
}
