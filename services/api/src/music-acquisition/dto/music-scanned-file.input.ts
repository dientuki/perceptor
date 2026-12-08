import { InputType, Field, Int } from '@nestjs/graphql';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { MusicCueTrackInput } from './music-cue-track.input';

// Spec 131, REQ-7 REQ-8 REQ-9
@InputType()
export class MusicScannedFileInput {
  @Field({ description: 'Relative to `inputDir`.' })
  @IsString()
  relativePath: string;

  @Field()
  @IsBoolean()
  readable: boolean;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  durationMs?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  codec?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  discTag?: number | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  trackTag?: number | null;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  titleTag?: string | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'The number of tracks a .cue beside this file describes in it; null when no .cue refers to it.',
  })
  @IsOptional()
  @IsInt()
  cueTrackCount?: number | null;

  @Field(() => [MusicCueTrackInput], {
    nullable: true,
    description:
      'The cuttable tracks of a FLAC image; null for every other file, and for an image whose cue cannot be cut: `cueTrackCount` > 1 with null here.',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => MusicCueTrackInput)
  cueTracks?: MusicCueTrackInput[] | null;
}
