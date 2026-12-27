import { Field, InputType, Int } from '@nestjs/graphql';
import { IsBoolean, IsInt, IsOptional, IsString } from 'class-validator';

// Spec 105, REQ-17
@InputType()
export class LibrarySubtitleSourceInput {
  @Field(() => Int, {
    description: 'Subtitle-relative stream ordinal (0:s:N).',
  })
  @IsInt()
  ordinal: number;

  @Field({ description: 'Stream codec as ffprobe names it.' })
  @IsString()
  codec: string;

  @Field(() => String, {
    nullable: true,
    description: 'Normalized ISO 639-2, null when untagged or und.',
  })
  @IsOptional()
  @IsString()
  languageIso3?: string | null;

  @Field(() => String, {
    nullable: true,
    description: "The track's title tag.",
  })
  @IsOptional()
  @IsString()
  title?: string | null;

  @Field()
  @IsBoolean()
  forced: boolean;
}
