import { Field, InputType } from '@nestjs/graphql';
import { IsOptional, IsString } from 'class-validator';

// Spec 105, REQ-2
@InputType()
export class LlmModelInput {
  @Field()
  @IsString()
  model: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  label?: string | null;
}
