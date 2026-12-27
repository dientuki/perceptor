import { Field, InputType } from '@nestjs/graphql';
import { IsString } from 'class-validator';

// Spec 105, REQ-20
@InputType()
export class TranslationRulesInput {
  @Field()
  @IsString()
  vocabulary: string;

  @Field()
  @IsString()
  grammar: string;
}
