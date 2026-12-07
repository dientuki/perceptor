import { InputType, Field, Int } from '@nestjs/graphql';
import {
  IsInt,
  IsOptional,
  IsString,
  Min,
  registerDecorator,
} from 'class-validator';

const AfterStartFrame = () => (target: object, propertyName: string) =>
  registerDecorator({
    target: target.constructor,
    propertyName,
    validator: {
      validate: (value: number, args) =>
        value > (args!.object as MusicCueTrackInput).startFrame,
      defaultMessage: () => 'endFrame must be after startFrame',
    },
  });

// Spec 141, REQ-3 REQ-4
@InputType()
export class MusicCueTrackInput {
  @Field(() => Int, { description: "The cue's TRACK number." })
  @IsInt()
  number: number;

  @Field(() => String, {
    nullable: true,
    description: "The cue's TITLE for this track.",
  })
  @IsOptional()
  @IsString()
  title?: string | null;

  @Field(() => Int, {
    nullable: true,
    description: 'REM DISCNUMBER of the sheet, when present.',
  })
  @IsOptional()
  @IsInt()
  discNumber?: number | null;

  @Field(() => Int, {
    description:
      'INDEX 01 in CD frames (1/75 s) from the start of the file.',
  })
  @IsInt()
  @Min(0)
  startFrame: number;

  @Field(() => Int, {
    nullable: true,
    description:
      "The next track's INDEX 01; null for the last track (to the end of the file).",
  })
  @IsOptional()
  @IsInt()
  @AfterStartFrame()
  endFrame?: number | null;

  @Field(() => Int, { description: 'Length of the cut.' })
  @IsInt()
  durationMs: number;
}
