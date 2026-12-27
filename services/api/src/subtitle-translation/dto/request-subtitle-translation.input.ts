import { Field, InputType, Int } from '@nestjs/graphql';
import { IsInt, IsOptional, IsString } from 'class-validator';

// Spec 105, REQ-7
@InputType()
export class RequestSubtitleTranslationInput {
  @Field(() => Int, {
    nullable: true,
    description: 'Exactly one of movieId / episodeId.',
  })
  @IsOptional()
  @IsInt()
  movieId?: number | null;

  @Field(() => Int, { nullable: true })
  @IsOptional()
  @IsInt()
  episodeId?: number | null;

  @Field()
  @IsString()
  sourceId: string;

  @Field()
  @IsString()
  targetTag: string;
}
