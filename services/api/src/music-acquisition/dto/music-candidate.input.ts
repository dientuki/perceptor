import { InputType, Field, Int, Float } from '@nestjs/graphql';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';
import { MusicCandidateKind } from '../entities/music-candidate-kind.enum';

// Spec 126, REQ-3
@InputType()
export class MusicCandidateInput {
  @Field()
  @IsString()
  videoId: string;

  @Field()
  @IsString()
  title: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  channel?: string | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  durationMs?: number | null;

  @Field(() => MusicCandidateKind)
  @IsEnum(MusicCandidateKind)
  kind: MusicCandidateKind;

  @Field(() => Float)
  @IsNumber()
  score: number;

  @Field()
  @IsBoolean()
  passed: boolean;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  thumbnailUrl?: string | null;
}
